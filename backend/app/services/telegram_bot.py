import logging
from datetime import datetime
from typing import Any

import httpx

from app.core.config import settings
from app.core.time_utils import from_utc

logger = logging.getLogger(__name__)
logging.getLogger("httpx").setLevel(logging.WARNING)

TELEGRAM_API_BASE = "https://api.telegram.org"
TELEGRAM_TIMEOUT_SECONDS = 5.0


def _format_price_rub(amount: int) -> str:
    return f"{amount:,}".replace(",", " ") + " ₽"


def _format_local_datetime(starts_at_utc: datetime, tz_name: str) -> tuple[str, str]:
    local_dt = from_utc(starts_at_utc, tz_name)
    return local_dt.strftime("%d.%m.%Y"), local_dt.strftime("%H:%M")


async def send_telegram_message(
    chat_id: int,
    text: str,
    reply_markup: dict[str, Any] | None = None,
) -> bool:
    """Отправляет сообщение через Telegram Bot API. Никогда не пробрасывает исключения."""
    token = settings.TELEGRAM_BOT_TOKEN.strip()
    if not token:
        logger.debug("TELEGRAM_BOT_TOKEN не задан, отправка сообщения пропущена")
        return False

    url = f"{TELEGRAM_API_BASE}/bot{token}/sendMessage"
    payload: dict[str, Any] = {
        "chat_id": chat_id,
        "text": text,
    }
    if reply_markup is not None:
        payload["reply_markup"] = reply_markup

    try:
        async with httpx.AsyncClient(timeout=TELEGRAM_TIMEOUT_SECONDS) as client:
            response = await client.post(url, json=payload)
        if response.status_code >= 400:
            logger.warning(
                "Ошибка Telegram Bot API при отправке chat_id=%s: HTTP %s %s",
                chat_id,
                response.status_code,
                response.text[:300],
            )
            return False
        return True
    except Exception as exc:
        logger.warning(
            "Не удалось отправить сообщение в Telegram chat_id=%s: %s",
            chat_id,
            type(exc).__name__,
        )
        return False


async def notify_client_booking_approved(
    chat_id: int,
    starts_at_utc: datetime,
    tz_name: str,
    service_names: list[str],
    total_price: int,
) -> bool:
    date_str, time_str = _format_local_datetime(starts_at_utc, tz_name)
    services_text = ", ".join(service_names)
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
    services_text = ", ".join(service_names)
    text = (
        "Мастер записал вас на маникюр.\n"
        f"Дата и время: {date_str} в {time_str}\n"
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
