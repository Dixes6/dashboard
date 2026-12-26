from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.phone import normalize_phone
from app.core.time_utils import (
    appointment_fits_in_windows,
    compute_ends_at,
    from_utc,
    local_date_of,
    local_time_of,
    to_utc,
)
from app.models.appointment import Appointment, AppointmentStatus
from app.models.booking_request import BookingRequest, BookingRequestStatus
from app.models.booking_request_service import BookingRequestService
from app.models.master_notification import MasterNotification, MasterNotificationType
from app.models.setting import Setting
from app.models.telegram_account import TelegramAccount
from app.models.work_window import WorkWindow
from app.services.appointments import APPOINTMENT_LOCK_KEY
from app.services.settings import get_or_create_settings
from app.services.slots import (
    format_grouped_service_names,
    load_active_services_ordered,
    work_windows_to_utc_intervals,
)
from app.services.web_push import send_push_to_masters


class ClientBookingConflictError(Exception):
    """Конфликт при создании или отмене заявки/записи (HTTP 409)."""

    def __init__(self, message: str, code: str = "conflict") -> None:
        self.message = message
        self.code = code
        super().__init__(message)


class ClientBookingNotFoundError(Exception):
    """Сущность не найдена или не принадлежит текущему клиенту (HTTP 404)."""


def _needs_profile(account: TelegramAccount) -> bool:
    return not (account.name and account.phone)


def serialize_client_profile(account: TelegramAccount) -> dict[str, Any]:
    return {
        "id": account.id,
        "telegram_user_id": account.telegram_user_id,
        "telegram_username": account.telegram_username,
        "first_name": account.first_name,
        "name": account.name,
        "phone": account.phone,
        "needs_profile": _needs_profile(account),
    }


def _serialize_request(
    req: BookingRequest,
    tz_name: str,
) -> dict[str, Any]:
    services = sorted(req.services, key=lambda s: s.position)
    total_duration = sum(s.duration_snapshot for s in services)
    return {
        "kind": "request",
        "id": req.id,
        "starts_at": req.starts_at,
        "ends_at": req.ends_at,
        "local_date": local_date_of(req.starts_at, tz_name),
        "local_start_time": local_time_of(req.starts_at, tz_name),
        "local_end_time": local_time_of(req.ends_at, tz_name),
        "status": req.status.value,
        "total_duration_minutes": total_duration,
        "final_price": req.list_price,
        "services": [
            {
                "service_id": s.service_id,
                "name_snapshot": s.name_snapshot,
                "price_snapshot": s.price_snapshot,
                "duration_snapshot": s.duration_snapshot,
                "position": s.position,
            }
            for s in services
        ],
        "client_note": req.note,
        "rejection_reason": req.rejection_reason,
        "can_cancel": req.status == BookingRequestStatus.PENDING,
        "created_at": req.created_at,
    }


def _serialize_appointment(
    appt: Appointment,
    tz_name: str,
    now_utc: datetime,
    client_note: str | None = None,
) -> dict[str, Any]:
    """Сериализует запись для клиента. НИКОГДА не читает и не отдаёт appt.note."""
    services = sorted(appt.appointment_services, key=lambda s: s.position)
    total_duration = sum(s.duration_snapshot for s in services)
    can_cancel = (
        appt.status == AppointmentStatus.SCHEDULED and appt.starts_at > now_utc
    )
    return {
        "kind": "appointment",
        "id": appt.id,
        "starts_at": appt.starts_at,
        "ends_at": appt.ends_at,
        "local_date": local_date_of(appt.starts_at, tz_name),
        "local_start_time": local_time_of(appt.starts_at, tz_name),
        "local_end_time": local_time_of(appt.ends_at, tz_name),
        "status": appt.status.value,
        "total_duration_minutes": total_duration,
        "final_price": appt.final_price,
        "services": [
            {
                "service_id": s.service_id,
                "name_snapshot": s.name_snapshot,
                "price_snapshot": s.price_snapshot,
                "duration_snapshot": s.duration_snapshot,
                "position": s.position,
            }
            for s in services
        ],
        "client_note": client_note,
        "rejection_reason": None,
        "can_cancel": can_cancel,
        "created_at": appt.created_at,
    }


async def get_public_client_config(db: AsyncSession) -> dict[str, str | None]:
    """Возвращает публичную конфигурацию для экрана входа Mini App."""
    result = await db.execute(select(Setting).where(Setting.id == 1))
    setting = result.scalar_one_or_none()
    if setting is None:
        return {
            "business_name": None,
            "master_telegram": None,
            "master_whatsapp": None,
            "master_max": None,
        }
    return {
        "business_name": setting.business_name or None,
        "master_telegram": setting.master_telegram or None,
        "master_whatsapp": setting.master_whatsapp or None,
        "master_max": setting.master_max or None,
    }


async def authenticate_telegram_account(
    db: AsyncSession,
    tg_user: dict[str, Any],
) -> tuple[TelegramAccount, bool]:
    """Находит или создаёт TelegramAccount и обновляет данные профиля Telegram."""
    result = await db.execute(
        select(TelegramAccount).where(
            TelegramAccount.telegram_user_id == tg_user["telegram_user_id"]
        )
    )
    account = result.scalar_one_or_none()
    if account is None:
        account = TelegramAccount(
            telegram_user_id=tg_user["telegram_user_id"],
            telegram_username=tg_user.get("telegram_username"),
            first_name=tg_user.get("first_name"),
        )
        db.add(account)
    else:
        account.telegram_username = tg_user.get("telegram_username")
        account.first_name = tg_user.get("first_name")

    await db.commit()
    await db.refresh(account)
    return account, _needs_profile(account)


async def update_client_profile(
    db: AsyncSession,
    account: TelegramAccount,
    name: str,
    phone: str,
) -> tuple[TelegramAccount, bool]:
    """Обновляет имя и нормализованный номер телефона клиентского аккаунта."""
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("Имя не может быть пустым")
    if len(clean_name) > 128:
        raise ValueError("Имя слишком длинное (максимум 128 символов)")

    normalized_phone = normalize_phone(phone)

    account.name = clean_name
    account.phone = normalized_phone
    await db.commit()
    await db.refresh(account)
    return account, _needs_profile(account)


async def _load_booking_request(
    db: AsyncSession,
    request_id: int,
    account_id: int | None = None,
) -> BookingRequest | None:
    stmt = (
        select(BookingRequest)
        .options(selectinload(BookingRequest.services))
        .where(BookingRequest.id == request_id)
    )
    if account_id is not None:
        stmt = stmt.where(BookingRequest.telegram_account_id == account_id)
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def create_booking_request(
    db: AsyncSession,
    account: TelegramAccount,
    service_ids: list[int],
    starts_at: datetime,
    note: str | None = None,
) -> dict[str, Any]:
    """Создаёт новую заявку на запись и уведомление для мастера в одной транзакции."""
    if _needs_profile(account):
        raise ValueError("Сначала заполните имя и телефон в профиле")

    await db.execute(select(func.pg_advisory_xact_lock(APPOINTMENT_LOCK_KEY)))

    pending_count_result = await db.execute(
        select(func.count(BookingRequest.id)).where(
            BookingRequest.telegram_account_id == account.id,
            BookingRequest.status == BookingRequestStatus.PENDING,
        )
    )
    pending_count = int(pending_count_result.scalar_one())
    if pending_count >= settings.MAX_PENDING_REQUESTS_PER_ACCOUNT:
        raise ClientBookingConflictError(
            "Достигнут лимит активных заявок. Дождитесь подтверждения или отмените одну из них.",
            code="too_many_pending_requests",
        )

    services = await load_active_services_ordered(
        db,
        service_ids,
        enforce_allow_multiple=True,
    )
    settings_obj = await get_or_create_settings(db)
    tz_name = settings_obj.timezone

    starts_at_utc = to_utc(starts_at, tz_name)
    now_utc = datetime.now(timezone.utc)
    if starts_at_utc <= now_utc:
        raise ValueError("Нельзя создать заявку на прошедшее время")
    master_today = local_date_of(now_utc, tz_name)
    if local_date_of(starts_at_utc, tz_name) <= master_today:
        raise ValueError(
            "Запись день в день недоступна. Выберите дату начиная с завтрашнего дня."
        )
    if starts_at_utc > now_utc + timedelta(days=90):
        raise ValueError("Нельзя создать заявку позже чем на 90 дней вперёд")

    total_duration = sum(s.duration_minutes for s in services)
    ends_at_utc = compute_ends_at(starts_at_utc, total_duration)
    list_price = sum(s.price for s in services)

    local_start_date = local_date_of(starts_at_utc, tz_name)
    local_end_date = local_date_of(ends_at_utc - timedelta(seconds=1), tz_name)
    ww_result = await db.execute(
        select(WorkWindow).where(
            WorkWindow.date >= local_start_date,
            WorkWindow.date <= local_end_date,
        )
    )
    merged_windows = work_windows_to_utc_intervals(list(ww_result.scalars().all()), tz_name)
    if not appointment_fits_in_windows(starts_at_utc, ends_at_utc, merged_windows):
        raise ClientBookingConflictError(
            "Выбранное время находится вне рабочих окон",
            code="slot_unavailable",
        )

    appt_overlap = await db.execute(
        select(Appointment.id)
        .where(
            Appointment.deleted_at.is_(None),
            Appointment.status.in_([AppointmentStatus.SCHEDULED, AppointmentStatus.COMPLETED]),
            Appointment.starts_at < ends_at_utc,
            Appointment.ends_at > starts_at_utc,
        )
        .limit(1)
    )
    if appt_overlap.scalar_one_or_none() is not None:
        raise ClientBookingConflictError(
            "Выбранное время уже занято",
            code="slot_unavailable",
        )

    req_overlap = await db.execute(
        select(BookingRequest.id)
        .where(
            BookingRequest.status == BookingRequestStatus.PENDING,
            BookingRequest.starts_at < ends_at_utc,
            BookingRequest.ends_at > starts_at_utc,
        )
        .limit(1)
    )
    if req_overlap.scalar_one_or_none() is not None:
        raise ClientBookingConflictError(
            "Выбранное время уже занято другой заявкой",
            code="slot_unavailable",
        )

    clean_note = note.strip() if note else None
    if clean_note == "":
        clean_note = None

    booking_request = BookingRequest(
        telegram_account_id=account.id,
        starts_at=starts_at_utc,
        ends_at=ends_at_utc,
        status=BookingRequestStatus.PENDING,
        client_name=account.name,
        client_phone=account.phone,
        note=clean_note,
        list_price=list_price,
    )
    db.add(booking_request)
    await db.flush()

    for position, svc in enumerate(services):
        db.add(
            BookingRequestService(
                booking_request_id=booking_request.id,
                service_id=svc.id,
                name_snapshot=svc.name,
                price_snapshot=svc.price,
                duration_snapshot=svc.duration_minutes,
                position=position,
            )
        )

    local_dt = from_utc(starts_at_utc, tz_name)
    services_str = format_grouped_service_names([s.name for s in services])
    push_title = f"Новая заявка: {account.name}"[:255]
    push_body = f"{local_dt.strftime('%d.%m.%Y')} в {local_dt.strftime('%H:%M')} · {services_str}"
    db.add(
        MasterNotification(
            type=MasterNotificationType.BOOKING_REQUEST_CREATED,
            title=push_title,
            body=push_body,
            booking_request_id=booking_request.id,
        )
    )

    await db.commit()
    await send_push_to_masters(db, title=push_title, body=push_body, url="/")

    loaded = await _load_booking_request(db, booking_request.id)
    assert loaded is not None
    return _serialize_request(loaded, tz_name)


async def list_client_bookings(
    db: AsyncSession,
    account: TelegramAccount,
) -> dict[str, list[dict[str, Any]]]:
    """Возвращает списки актуальных и прошедших записей/заявок клиента."""
    settings_obj = await get_or_create_settings(db)
    tz_name = settings_obj.timezone
    now_utc = datetime.now(timezone.utc)

    req_result = await db.execute(
        select(BookingRequest)
        .options(selectinload(BookingRequest.services))
        .where(
            BookingRequest.telegram_account_id == account.id,
            BookingRequest.status.in_(
                [
                    BookingRequestStatus.PENDING,
                    BookingRequestStatus.REJECTED,
                    BookingRequestStatus.CANCELLED,
                ]
            ),
        )
    )
    requests = list(req_result.scalars().all())

    upcoming: list[dict[str, Any]] = []
    past: list[dict[str, Any]] = []

    for req in requests:
        item = _serialize_request(req, tz_name)
        if req.status == BookingRequestStatus.PENDING:
            upcoming.append(item)
        else:
            past.append(item)

    if account.client_id is not None:
        appt_result = await db.execute(
            select(Appointment)
            .options(selectinload(Appointment.appointment_services))
            .where(
                Appointment.client_id == account.client_id,
                Appointment.deleted_at.is_(None),
            )
        )
        appointments = list(appt_result.scalars().all())

        client_notes_by_appt: dict[int, str | None] = {}
        if appointments:
            appt_ids = [a.id for a in appointments]
            notes_result = await db.execute(
                select(BookingRequest.appointment_id, BookingRequest.note).where(
                    BookingRequest.appointment_id.in_(appt_ids)
                )
            )
            for appt_id, req_note in notes_result.all():
                if appt_id is not None:
                    client_notes_by_appt[appt_id] = req_note

        for appt in appointments:
            item = _serialize_appointment(
                appt,
                tz_name,
                now_utc,
                client_note=client_notes_by_appt.get(appt.id),
            )
            if appt.status == AppointmentStatus.SCHEDULED and appt.starts_at > now_utc:
                upcoming.append(item)
            else:
                past.append(item)

    upcoming.sort(key=lambda item: item["starts_at"])
    past.sort(key=lambda item: item["starts_at"], reverse=True)

    return {"upcoming": upcoming, "past": past}


async def cancel_booking_request(
    db: AsyncSession,
    account: TelegramAccount,
    request_id: int,
) -> dict[str, Any]:
    """Отменяет собственную заявку клиента в статусе pending."""
    await db.execute(select(func.pg_advisory_xact_lock(APPOINTMENT_LOCK_KEY)))

    req = await _load_booking_request(db, request_id, account_id=account.id)
    if req is None:
        raise ClientBookingNotFoundError("Заявка не найдена")

    if req.status != BookingRequestStatus.PENDING:
        raise ClientBookingConflictError(
            "Можно отменить только заявку, ожидающую подтверждения",
            code="cannot_cancel",
        )

    req.status = BookingRequestStatus.CANCELLED
    await db.commit()

    settings_obj = await get_or_create_settings(db)
    loaded = await _load_booking_request(db, req.id, account_id=account.id)
    assert loaded is not None
    return _serialize_request(loaded, settings_obj.timezone)


async def cancel_client_appointment(
    db: AsyncSession,
    account: TelegramAccount,
    appointment_id: int,
) -> dict[str, Any]:
    """Отменяет собственную будущую подтверждённую запись и уведомляет мастера."""
    if account.client_id is None:
        raise ClientBookingNotFoundError("Запись не найдена")

    await db.execute(select(func.pg_advisory_xact_lock(APPOINTMENT_LOCK_KEY)))

    result = await db.execute(
        select(Appointment)
        .options(selectinload(Appointment.appointment_services))
        .where(
            Appointment.id == appointment_id,
            Appointment.client_id == account.client_id,
            Appointment.deleted_at.is_(None),
        )
    )
    appt = result.scalar_one_or_none()
    if appt is None:
        raise ClientBookingNotFoundError("Запись не найдена")

    if appt.status != AppointmentStatus.SCHEDULED:
        raise ClientBookingConflictError(
            "Можно отменить только подтверждённую запись",
            code="cannot_cancel",
        )

    now_utc = datetime.now(timezone.utc)
    if appt.starts_at <= now_utc:
        raise ClientBookingConflictError(
            "Нельзя отменить начавшуюся или прошедшую запись",
            code="cannot_cancel",
        )

    appt.status = AppointmentStatus.CANCELLED

    settings_obj = await get_or_create_settings(db)
    tz_name = settings_obj.timezone
    local_dt = from_utc(appt.starts_at, tz_name)
    services = sorted(appt.appointment_services, key=lambda s: s.position)
    services_str = format_grouped_service_names([s.name_snapshot for s in services])
    client_label = account.name or "Клиент"

    push_title = f"Отмена записи: {client_label}"[:255]
    push_body = f"{local_dt.strftime('%d.%m.%Y')} в {local_dt.strftime('%H:%M')} · {services_str}"
    db.add(
        MasterNotification(
            type=MasterNotificationType.APPOINTMENT_CANCELLED_BY_CLIENT,
            title=push_title,
            body=push_body,
            appointment_id=appt.id,
        )
    )

    await db.commit()
    await send_push_to_masters(db, title=push_title, body=push_body, url="/")

    notes_result = await db.execute(
        select(BookingRequest.note)
        .where(BookingRequest.appointment_id == appt.id)
        .limit(1)
    )
    client_note = notes_result.scalar_one_or_none()

    loaded_result = await db.execute(
        select(Appointment)
        .options(selectinload(Appointment.appointment_services))
        .where(Appointment.id == appt.id)
    )
    loaded = loaded_result.scalar_one()
    return _serialize_appointment(loaded, tz_name, now_utc, client_note=client_note)
