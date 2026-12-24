from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.user import User
from app.schemas.push import (
    PushSubscribeRequest,
    PushUnsubscribeRequest,
    VapidPublicKeyResponse,
)
from app.services.web_push import (
    delete_push_subscription,
    is_web_push_enabled,
    upsert_push_subscription,
)

router = APIRouter(dependencies=[Depends(get_current_user)])

DbSession = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]


@router.get("/vapid-public-key", response_model=VapidPublicKeyResponse)
async def get_vapid_public_key():
    enabled = is_web_push_enabled()
    return VapidPublicKeyResponse(
        enabled=enabled,
        public_key=settings.VAPID_PUBLIC_KEY.strip() if enabled else None,
    )


@router.post("/subscribe")
async def subscribe_push(
    payload: PushSubscribeRequest,
    current_user: CurrentUser,
    db: DbSession,
):
    await upsert_push_subscription(
        db,
        user_id=current_user.id,
        endpoint=payload.endpoint,
        p256dh=payload.keys.p256dh,
        auth=payload.keys.auth,
        user_agent=payload.user_agent,
    )
    return {"status": "ok"}


@router.post("/unsubscribe")
async def unsubscribe_push(
    payload: PushUnsubscribeRequest,
    current_user: CurrentUser,
    db: DbSession,
):
    deleted = await delete_push_subscription(
        db,
        user_id=current_user.id,
        endpoint=payload.endpoint,
    )
    return {"status": "ok", "deleted": deleted}
