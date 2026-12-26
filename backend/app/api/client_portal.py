from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_client_account
from app.core.config import settings
from app.core.database import get_db
from app.core.security import client_auth_rate_limiter, create_client_access_token
from app.core.telegram_auth import TelegramAuthError, verify_telegram_init_data
from app.models.service import Service
from app.models.telegram_account import TelegramAccount
from app.schemas.client_portal import (
    ClientBookingItemResponse,
    ClientBookingRequestCreate,
    ClientBookingsResponse,
    ClientConfigResponse,
    ClientProfileResponse,
    ClientProfileUpdateRequest,
    ClientServiceResponse,
    ClientSlotsResponse,
    TelegramAuthRequest,
)
from app.services.client_booking import (
    ClientBookingConflictError,
    ClientBookingNotFoundError,
    authenticate_telegram_account,
    cancel_booking_request,
    cancel_client_appointment,
    create_booking_request,
    get_public_client_config,
    list_client_bookings,
    serialize_client_profile,
    update_client_profile,
)
from app.services.slots import get_available_slots

router = APIRouter()

DbSession = Annotated[AsyncSession, Depends(get_db)]
CurrentClientAccount = Annotated[TelegramAccount, Depends(get_current_client_account)]


@router.get("/config", response_model=ClientConfigResponse)
async def get_config(db: DbSession):
    return await get_public_client_config(db)


@router.post("/auth/telegram", response_model=ClientProfileResponse)
async def auth_telegram(
    request: Request,
    payload: TelegramAuthRequest,
    response: Response,
    db: DbSession,
):
    client_ip = request.client.host if request.client else "127.0.0.1"
    if client_auth_rate_limiter.is_blocked(client_ip):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Слишком много попыток входа. Попробуйте позже.",
        )

    try:
        tg_user = verify_telegram_init_data(
            init_data=payload.init_data,
            bot_token=settings.TELEGRAM_BOT_TOKEN,
            max_age_seconds=settings.TELEGRAM_INIT_DATA_MAX_AGE_SECONDS,
        )
    except TelegramAuthError as exc:
        client_auth_rate_limiter.record_failed_attempt(client_ip)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from None

    client_auth_rate_limiter.reset(client_ip)
    account, _ = await authenticate_telegram_account(db, tg_user)
    token = create_client_access_token(account.id)
    client_samesite = settings.CLIENT_COOKIE_SAMESITE
    client_secure = True if client_samesite == "none" else bool(settings.COOKIE_SECURE)
    response.set_cookie(
        key=settings.CLIENT_COOKIE_NAME,
        value=token,
        max_age=settings.CLIENT_JWT_EXPIRE_DAYS * 86400,
        httponly=True,
        secure=client_secure,
        samesite=client_samesite,
        path="/",
    )
    return serialize_client_profile(account)


@router.post("/auth/logout")
async def logout(response: Response):
    client_samesite = settings.CLIENT_COOKIE_SAMESITE
    client_secure = True if client_samesite == "none" else bool(settings.COOKIE_SECURE)
    response.delete_cookie(
        key=settings.CLIENT_COOKIE_NAME,
        httponly=True,
        secure=client_secure,
        samesite=client_samesite,
        path="/",
    )
    return {"status": "ok"}


@router.get("/me", response_model=ClientProfileResponse)
async def get_me(account: CurrentClientAccount):
    return serialize_client_profile(account)


@router.patch("/me", response_model=ClientProfileResponse)
async def patch_me(
    payload: ClientProfileUpdateRequest,
    account: CurrentClientAccount,
    db: DbSession,
):
    try:
        updated, _ = await update_client_profile(
            db,
            account,
            name=payload.name,
            phone=payload.phone,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None
    return serialize_client_profile(updated)


@router.get("/services", response_model=list[ClientServiceResponse])
async def get_services(
    _account: CurrentClientAccount,
    db: DbSession,
):
    result = await db.execute(
        select(Service)
        .where(Service.is_active.is_(True))
        .order_by(Service.sort_order.asc(), Service.id.asc())
    )
    return list(result.scalars().all())


@router.get("/slots", response_model=ClientSlotsResponse)
async def get_slots(
    _account: CurrentClientAccount,
    db: DbSession,
    service_ids: Annotated[list[int], Query(min_length=1, max_length=50)],
    date_from: date,
    date_to: date,
):
    try:
        return await get_available_slots(
            db,
            service_ids=service_ids,
            date_from=date_from,
            date_to=date_to,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None


@router.get("/bookings", response_model=ClientBookingsResponse)
async def get_bookings(
    account: CurrentClientAccount,
    db: DbSession,
):
    return await list_client_bookings(db, account)


@router.post(
    "/booking-requests",
    response_model=ClientBookingItemResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_booking_request_endpoint(
    payload: ClientBookingRequestCreate,
    account: CurrentClientAccount,
    db: DbSession,
):
    try:
        return await create_booking_request(
            db,
            account=account,
            service_ids=payload.service_ids,
            starts_at=payload.starts_at,
            note=payload.note,
        )
    except ClientBookingConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": exc.code, "message": exc.message},
        ) from None
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from None


@router.post(
    "/booking-requests/{request_id}/cancel",
    response_model=ClientBookingItemResponse,
)
async def cancel_booking_request_endpoint(
    request_id: int,
    account: CurrentClientAccount,
    db: DbSession,
):
    try:
        return await cancel_booking_request(db, account, request_id)
    except ClientBookingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except ClientBookingConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": exc.code, "message": exc.message},
        ) from None


@router.post(
    "/appointments/{appointment_id}/cancel",
    response_model=ClientBookingItemResponse,
)
async def cancel_appointment_endpoint(
    appointment_id: int,
    account: CurrentClientAccount,
    db: DbSession,
):
    try:
        return await cancel_client_appointment(db, account, appointment_id)
    except ClientBookingNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from None
    except ClientBookingConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": exc.code, "message": exc.message},
        ) from None
