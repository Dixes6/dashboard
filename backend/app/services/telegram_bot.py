import logging
from datetime import datetime
from typing import Any

import httpx

from app.core.config import settings
from app.core.time_utils import from_utc
from app.services.slots import format_grouped_service_names

logger = logging.getLogger(__name__)
logging.getLogger("httpx").setLevel(logging.WARNING)

TELEGRAM_API_BASE = "https://api.telegram.org"
TELEGRAM_TIMEOUT_SECONDS = 10.0


def _format_price_rub(amount: int) -> str:
    return f"{amount:,}".replace(",", " ") + " ₽"


def _format_local_datetime(starts_at_utc: datetime, tz_name: str) -> tuple[str, str]:
    local_dt = from_utc(starts_at_utc, tz_name)
    return local_dt.strftime("%d.%m.%Y"), local_dt.strftime("%H:%M")


def _is_telegram_ok_response(response: httpx.Response, method: str) -> bool:
    if response.status_code >= 400:
        logger.warning(
            "Ошибка Telegram Bot API (%s): HTTP %s %s",
            method,
            response.status_code,
            response.text[:300],
        )
        return False
    try:
        data = response.json()
    except ValueError:
        logger.warning("Некорректный JSON в ответе Telegram Bot API (%s)", method)
        return False
    if not isinstance(data, dict) or data.get("ok") is not True:
        description = data.get("description") if isinstance(data, dict) else None
        logger.warning(
            "Telegram Bot API (%s) вернул ok != true: %s",
            method,
            str(description or "неизвестная ошибка")[:300],
        )
        return False
    return True


async def _call_telegram_method(method: str, payload: dict[str, Any]) -> bool:
    token = settings.TELEGRAM_BOT_TOKEN.strip()
    if not token:
        logger.warning("TELEGRAM_BOT_TOKEN не задан, вызов %s пропущен", method)
        return False

    url = f"{TELEGRAM_API_BASE}/bot{token}/{method}"
    try:
        async with httpx.AsyncClient(timeout=TELEGRAM_TIMEOUT_SECONDS) as client:
            response = await client.post(url, json=payload)
        return _is_telegram_ok_response(response, method)
    except Exception as exc:
        logger.warning(
            "Не удалось выполнить вызов Telegram Bot API (%s): %s",
            method,
            type(exc).__name__,
        )
        return False


async def send_telegram_message(
    chat_id: int,
    text: str,
    reply_markup: dict[str, Any] | None = None,
) -> bool:
    """Отправляет сообщение через Telegram Bot API. Никогда не пробрасывает исключения."""
    payload: dict[str, Any] = {
        "chat_id": chat_id,
        "text": text,
    }
    if reply_markup is not None:
        payload["reply_markup"] = reply_markup
    return await _call_telegram_method("sendMessage", payload)


async def set_telegram_webhook(
    webhook_url: str,
    secret_token: str | None = None,
) -> bool:
    """Регистрирует webhook бота в Telegram Bot API с проверкой ok: true."""
    clean_url = webhook_url.strip()
    if not clean_url.startswith("https://"):
        logger.warning("webhook_url должен начинаться с https://")
        return False

    secret = (
        secret_token.strip()
        if secret_token is not None
        else settings.TELEGRAM_WEBHOOK_SECRET.strip()
    )
    payload: dict[str, Any] = {"url": clean_url}
    if secret:
        payload["secret_token"] = secret

    return await _call_telegram_method("setWebhook", payload)


async def set_telegram_menu_button(
    text: str = "Открыть",
    mini_app_url: str | None = None,
) -> bool:
    """Устанавливает кнопку меню (web_app) рядом со строкой ввода в чате с ботом."""
    url = (
        mini_app_url.strip()
        if mini_app_url is not None
        else settings.MINI_APP_URL.strip()
    )
    if not url.startswith("https://"):
        logger.warning("MINI_APP_URL не задан или не начинается с https://")
        return False

    payload: dict[str, Any] = {
        "menu_button": {
            "type": "web_app",
            "text": text,
            "web_app": {"url": url},
        }
    }
    return await _call_telegram_method("setChatMenuButton", payload)


async def notify_client_booking_approved(
    chat_id: int,
    starts_at_utc: datetime,
    tz_name: str,
    service_names: list[str],
    total_price: int,
) -> bool:
    date_str, time_str = _format_local_datetime(starts_at_utc, tz_name)
    services_text = format_grouped_service_names(service_names)
    text = (
        "Ваша запись подтверждена.\n"
        f"Дата и время: {date_str} в {time_str}\n"
        f"Услуги: {services_text}\n"
        f"Сумма: {_format_price_rub(total_price)}"
    )
    return await send_telegram_message(chat_id, text)


async def notify_client_booking_rejected(
    chat_id: int,
    starts_at_utc: datetime,
    tz_name: str,
    reason: str | None = None,
) -> bool:
    date_str, time_str = _format_local_datetime(starts_at_utc, tz_name)
    lines = [
        "К сожалению, ваша заявка на запись отклонена.",
        f"Дата и время: {date_str} в {time_str}",
    ]
    if reason:
        lines.append(f"Причина: {reason}")
    return await send_telegram_message(chat_id, "\n".join(lines))


async def notify_client_manual_appointment_created(
    chat_id: int,
    starts_at_utc: datetime,
    tz_name: str,
    service_names: list[str],
    total_price: int,
) -> bool:
    date_str, time_str = _format_local_datetime(starts_at_utc, tz_name)
    services_text = format_grouped_service_names(service_names)
    text = (
        "Мастер записал вас на маникюр.\n"
        f"Дата и время: {date_str} в {time_str}\n"
        f"Услуги: {services_text}\n"
        f"Сумма: {_format_price_rub(total_price)}"
    )
    return await send_telegram_message(chat_id, text)


async def notify_client_appointment_rescheduled(
    chat_id: int,
    old_starts_at_utc: datetime,
    new_starts_at_utc: datetime,
    tz_name: str,
    service_names: list[str],
    total_price: int,
) -> bool:
    old_date_str, old_time_str = _format_local_datetime(old_starts_at_utc, tz_name)
    new_date_str, new_time_str = _format_local_datetime(new_starts_at_utc, tz_name)
    services_text = format_grouped_service_names(service_names)
    text = (
        "Ваша запись перенесена.\n"
        f"Было: {old_date_str} в {old_time_str}\n"
        f"Стало: {new_date_str} в {new_time_str}\n"
        f"Услуги: {services_text}\n"
        f"Сумма: {_format_price_rub(total_price)}"
    )
    return await send_telegram_message(chat_id, text)


async def handle_telegram_update(update: dict[str, Any]) -> None:
    """Обрабатывает входящий update от Telegram Bot API (команда /start)."""
    message = update.get("message")
    if not isinstance(message, dict):
        return

    text = message.get("text")
    if not isinstance(text, str):
        return

    parts = text.strip().split(maxsplit=1)
    if not parts:
        return
    command = parts[0].split("@", maxsplit=1)[0]
    if command != "/start":
        return

    chat = message.get("chat")
    if not isinstance(chat, dict):
        return
    chat_id = chat.get("id")
    if isinstance(chat_id, bool) or not isinstance(chat_id, int):
        return

    greeting = (
        "Здравствуйте! Здесь можно записаться на маникюр, "
        "посмотреть свои записи и получать уведомления о статусе заявок."
    )
    mini_app_url = settings.MINI_APP_URL.strip()
    reply_markup: dict[str, Any] | None = None
    if mini_app_url:
        reply_markup = {
            "inline_keyboard": [
                [
                    {
                        "text": "Открыть запись",
                        "web_app": {"url": mini_app_url},
                    }
                ]
            ]
        }

    await send_telegram_message(chat_id, greeting, reply_markup=reply_markup)
