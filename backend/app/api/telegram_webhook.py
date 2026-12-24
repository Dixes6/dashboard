import hmac
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status

from app.core.config import settings
from app.services.telegram_bot import handle_telegram_update

router = APIRouter()


@router.post("/webhook")
async def telegram_webhook(request: Request):
    expected_secret = settings.TELEGRAM_WEBHOOK_SECRET.strip()
    if not expected_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Webhook не настроен",
        )

    received_secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
    if not hmac.compare_digest(
        received_secret.encode("utf-8"),
        expected_secret.encode("utf-8"),
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Неверный секретный токен webhook",
        )

    try:
        payload: Any = await request.json()
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Некорректный JSON",
        ) from None

    if isinstance(payload, dict):
        await handle_telegram_update(payload)

    return {"ok": True}
