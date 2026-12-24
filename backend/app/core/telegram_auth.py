import hashlib
import hmac
import json
import time
from typing import Any
from urllib.parse import parse_qsl

MAX_FUTURE_SKEW_SECONDS = 300


class TelegramAuthError(ValueError):
    """Ошибка валидации Telegram Web App initData."""


def verify_telegram_init_data(
    init_data: str,
    bot_token: str,
    max_age_seconds: int,
) -> dict[str, Any]:
    """Проверяет подпись и срок действия Telegram Web App initData.

    Возвращает словарь с telegram_user_id, telegram_username и first_name.
    """
    if not bot_token or not bot_token.strip():
        raise TelegramAuthError("Telegram bot token не настроен")

    if not init_data or not isinstance(init_data, str):
        raise TelegramAuthError("Пустой initData")

    raw_pairs = parse_qsl(init_data, keep_blank_values=True)
    if not raw_pairs:
        raise TelegramAuthError("Некорректный формат initData")

    pairs: dict[str, str] = {}
    for key, value in raw_pairs:
        if key in pairs:
            raise TelegramAuthError("Дублирующийся параметр в initData")
        pairs[key] = value

    received_hash = pairs.pop("hash", None)
    if not received_hash:
        raise TelegramAuthError("Отсутствует подпись hash в initData")

    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(pairs.items()))
    secret_key = hmac.new(
        b"WebAppData",
        bot_token.encode("utf-8"),
        hashlib.sha256,
    ).digest()
    computed_hash = hmac.new(
        secret_key,
        data_check_string.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(computed_hash.encode("utf-8"), received_hash.encode("utf-8")):
        raise TelegramAuthError("Неверная подпись initData")

    raw_auth_date = pairs.get("auth_date")
    if raw_auth_date is None:
        raise TelegramAuthError("Отсутствует auth_date в initData")
    try:
        auth_date = int(raw_auth_date)
    except ValueError:
        raise TelegramAuthError("Некорректный auth_date в initData") from None

    now = int(time.time())
    if auth_date > now + MAX_FUTURE_SKEW_SECONDS:
        raise TelegramAuthError("Некорректный auth_date из будущего")
    if now - auth_date > max_age_seconds:
        raise TelegramAuthError("Срок действия initData истёк")

    raw_user = pairs.get("user")
    if not raw_user:
        raise TelegramAuthError("Отсутствует объект user в initData")

    try:
        user_data = json.loads(raw_user)
    except json.JSONDecodeError:
        raise TelegramAuthError("Некорректный JSON в поле user") from None

    if not isinstance(user_data, dict):
        raise TelegramAuthError("Поле user должно быть JSON-объектом")

    raw_user_id = user_data.get("id")
    if isinstance(raw_user_id, bool) or not isinstance(raw_user_id, int) or raw_user_id <= 0:
        raise TelegramAuthError("Некорректный user.id в initData")

    raw_username = user_data.get("username")
    if raw_username is not None and not isinstance(raw_username, str):
        raise TelegramAuthError("Некорректный user.username в initData")

    raw_first_name = user_data.get("first_name")
    if raw_first_name is not None and not isinstance(raw_first_name, str):
        raise TelegramAuthError("Некорректный user.first_name в initData")

    return {
        "telegram_user_id": raw_user_id,
        "telegram_username": raw_username or None,
        "first_name": raw_first_name or None,
    }
