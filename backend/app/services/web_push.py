import asyncio
import json
import logging
from typing import Any

from pywebpush import WebPushException, webpush
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.push_subscription import PushSubscription

logger = logging.getLogger(__name__)

MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10
WEB_PUSH_TIMEOUT_SECONDS = 5


def is_web_push_enabled() -> bool:
    return bool(settings.VAPID_PUBLIC_KEY.strip() and settings.VAPID_PRIVATE_KEY.strip())


def _send_single_webpush(
    subscription_info: dict[str, Any],
    payload: str,
) -> None:
    """Синхронная обёртка над pywebpush.webpush (выносится в thread и удобно мокается)."""
    webpush(
        subscription_info=subscription_info,
        data=payload,
        vapid_private_key=settings.VAPID_PRIVATE_KEY,
        vapid_claims={"sub": settings.VAPID_SUBJECT},
        ttl=3600,
        timeout=WEB_PUSH_TIMEOUT_SECONDS,
    )


async def upsert_push_subscription(
    db: AsyncSession,
    user_id: int,
    endpoint: str,
    p256dh: str,
    auth: str,
    user_agent: str | None = None,
) -> None:
    stmt = (
        pg_insert(PushSubscription)
        .values(
            user_id=user_id,
            endpoint=endpoint,
            p256dh=p256dh,
            auth=auth,
            user_agent=user_agent,
        )
        .on_conflict_do_update(
            index_elements=[PushSubscription.endpoint],
            set_={
                "user_id": user_id,
                "p256dh": p256dh,
                "auth": auth,
                "user_agent": user_agent,
            },
        )
    )
    await db.execute(stmt)
    await db.flush()

    sub_ids_result = await db.execute(
        select(PushSubscription.id)
        .where(PushSubscription.user_id == user_id)
        .order_by(PushSubscription.created_at.desc(), PushSubscription.id.desc())
        .offset(MAX_PUSH_SUBSCRIPTIONS_PER_USER)
    )
    stale_ids = list(sub_ids_result.scalars().all())
    if stale_ids:
        await db.execute(delete(PushSubscription).where(PushSubscription.id.in_(stale_ids)))

    await db.commit()


async def delete_push_subscription(
    db: AsyncSession,
    user_id: int,
    endpoint: str,
) -> bool:
    result = await db.execute(
        delete(PushSubscription).where(
            PushSubscription.user_id == user_id,
            PushSubscription.endpoint == endpoint,
        )
    )
    await db.commit()
    return bool(result.rowcount)


async def send_push_to_masters(
    db: AsyncSession,
    title: str,
    body: str,
    url: str = "/",
) -> int:
    """Рассылает Web Push всем подпискам мастеров. Возвращает число успешных отправок."""
    if not is_web_push_enabled():
        logger.debug("VAPID-ключи не заданы, Web Push пропущен")
        return 0

    result = await db.execute(select(PushSubscription))
    subscriptions = list(result.scalars().all())
    if not subscriptions:
        return 0

    payload = json.dumps(
        {"title": title, "body": body, "url": url},
        ensure_ascii=False,
    )

    sent_count = 0
    stale_ids: list[int] = []

    for sub in subscriptions:
        sub_info = {
            "endpoint": sub.endpoint,
            "keys": {"p256dh": sub.p256dh, "auth": sub.auth},
        }
        try:
            await asyncio.to_thread(_send_single_webpush, sub_info, payload)
            sent_count += 1
        except WebPushException as exc:
            status_code = exc.response.status_code if exc.response is not None else None
            if status_code in (404, 410):
                stale_ids.append(sub.id)
                logger.info(
                    "Удаляю устаревшую push-подписку id=%s (HTTP %s)",
                    sub.id,
                    status_code,
                )
            else:
                logger.warning(
                    "Ошибка Web Push для подписки id=%s (HTTP %s): %s",
                    sub.id,
                    status_code,
                    exc,
                )
        except Exception as exc:
            logger.warning("Не удалось отправить Web Push для подписки id=%s: %s", sub.id, exc)

    if stale_ids:
        await db.execute(delete(PushSubscription).where(PushSubscription.id.in_(stale_ids)))
        await db.commit()

    return sent_count
