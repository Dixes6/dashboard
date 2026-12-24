from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.database import get_db
from app.schemas.master_booking import (
    MarkAllNotificationsReadResponse,
    MasterNotificationResponse,
    NotificationsListResponse,
    NotificationsSummaryResponse,
)
from app.services.master_booking import (
    get_notifications_summary,
    list_notifications,
    mark_all_notifications_read,
    mark_notification_read,
)

router = APIRouter(dependencies=[Depends(get_current_user)])

DbSession = Annotated[AsyncSession, Depends(get_db)]


@router.get("", response_model=NotificationsListResponse)
async def get_notifications(
    db: DbSession,
    unread_only: bool = False,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
):
    return await list_notifications(db, unread_only=unread_only, limit=limit)


@router.get("/summary", response_model=NotificationsSummaryResponse)
async def get_summary(db: DbSession):
    return await get_notifications_summary(db)


@router.post("/{notification_id}/read", response_model=MasterNotificationResponse)
async def read_notification(
    notification_id: int,
    db: DbSession,
):
    item = await mark_notification_read(db, notification_id)
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Уведомление не найдено",
        )
    return item


@router.post("/read-all", response_model=MarkAllNotificationsReadResponse)
async def read_all_notifications(db: DbSession):
    return await mark_all_notifications_read(db)
