from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.phone import normalize_optional_phone
from app.core.time_utils import check_appointment_overlap, local_date_of, local_time_of
from app.models.appointment import Appointment, AppointmentSource, AppointmentStatus
from app.models.appointment_service import AppointmentService
from app.models.booking_request import BookingRequest, BookingRequestStatus
from app.models.client import Client
from app.models.master_notification import MasterNotification
from app.models.telegram_account import TelegramAccount
from app.schemas.master_booking import ApproveBookingRequest
from app.services.appointments import (
    APPOINTMENT_LOCK_KEY,
    NeedsConfirmationError,
    get_appointment,
)
from app.services.settings import get_or_create_settings
from app.services.telegram_bot import (
    notify_client_booking_approved,
    notify_client_booking_rejected,
)


class MasterBookingNotFoundError(Exception):
    """Заявка или уведомление не найдены (HTTP 404)."""


class MasterBookingConflictError(Exception):
    """Конфликт состояния при обработке заявки (HTTP 409)."""

    def __init__(self, message: str, code: str = "conflict") -> None:
        self.message = message
        self.code = code
        super().__init__(message)


def _serialize_client_brief(client: Client) -> dict[str, Any]:
    return {
        "id": client.id,
        "name": client.name,
        "phone": client.phone,
        "notes": client.notes,
    }


def _serialize_booking_request(
    req: BookingRequest,
    tz_name: str,
    client_match: dict[str, Any] | None = None,
) -> dict[str, Any]:
    tg = req.telegram_account
    services = sorted(req.services, key=lambda s: s.position)
    return {
        "id": req.id,
        "status": req.status.value,
        "starts_at": req.starts_at,
        "ends_at": req.ends_at,
        "local_date": local_date_of(req.starts_at, tz_name),
        "local_start_time": local_time_of(req.starts_at, tz_name),
        "local_end_time": local_time_of(req.ends_at, tz_name),
        "client_name": req.client_name,
        "client_phone": req.client_phone,
        "note": req.note,
        "rejection_reason": req.rejection_reason,
        "list_price": req.list_price,
        "appointment_id": req.appointment_id,
        "reviewed_at": req.reviewed_at,
        "created_at": req.created_at,
        "updated_at": req.updated_at,
        "telegram_account": {
            "id": tg.id,
            "telegram_user_id": tg.telegram_user_id,
            "telegram_username": tg.telegram_username,
            "first_name": tg.first_name,
            "name": tg.name,
            "phone": tg.phone,
            "client_id": tg.client_id,
        },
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
        "client_match": client_match,
    }


def _serialize_notification(item: MasterNotification) -> dict[str, Any]:
    return {
        "id": item.id,
        "type": item.type.value,
        "title": item.title,
        "body": item.body,
        "booking_request_id": item.booking_request_id,
        "appointment_id": item.appointment_id,
        "is_read": item.is_read,
        "created_at": item.created_at,
    }


async def _load_request_for_master(
    db: AsyncSession,
    request_id: int,
) -> BookingRequest | None:
    result = await db.execute(
        select(BookingRequest)
        .options(
            selectinload(BookingRequest.services),
            selectinload(BookingRequest.telegram_account),
        )
        .where(BookingRequest.id == request_id)
    )
    return result.scalar_one_or_none()


async def _mark_request_notifications_read(db: AsyncSession, request_id: int) -> None:
    await db.execute(
        update(MasterNotification)
        .where(
            MasterNotification.booking_request_id == request_id,
            MasterNotification.is_read.is_(False),
        )
        .values(is_read=True)
    )


async def list_booking_requests(
    db: AsyncSession,
    status: BookingRequestStatus | None = None,
) -> list[dict[str, Any]]:
    """Возвращает заявки для мастера с подсказкой привязки клиента для pending-заявок."""
    settings_obj = await get_or_create_settings(db)
    tz_name = settings_obj.timezone

    stmt = select(BookingRequest).options(
        selectinload(BookingRequest.services),
        selectinload(BookingRequest.telegram_account),
    )
    if status is not None:
        stmt = stmt.where(BookingRequest.status == status)

    if status == BookingRequestStatus.PENDING:
        stmt = stmt.order_by(BookingRequest.starts_at.asc(), BookingRequest.id.asc())
    else:
        stmt = stmt.order_by(BookingRequest.created_at.desc(), BookingRequest.id.desc())

    result = await db.execute(stmt)
    requests = list(result.scalars().all())
    if not requests:
        return []

    pending_requests = [r for r in requests if r.status == BookingRequestStatus.PENDING]
    linked_client_ids = list(
        dict.fromkeys(
            r.telegram_account.client_id
            for r in pending_requests
            if r.telegram_account.client_id is not None
        )
    )
    linked_clients_by_id: dict[int, Client] = {}
    if linked_client_ids:
        linked_res = await db.execute(
            select(Client).where(
                Client.id.in_(linked_client_ids),
                Client.deleted_at.is_(None),
            )
        )
        linked_clients_by_id = {c.id: c for c in linked_res.scalars().all()}

    normalized_phones: dict[int, str | None] = {}
    phones_to_search: list[str] = []
    for req in pending_requests:
        try:
            norm_phone = normalize_optional_phone(req.client_phone)
        except ValueError:
            norm_phone = None
        normalized_phones[req.id] = norm_phone
        if norm_phone is not None:
            phones_to_search.append(norm_phone)

    clients_by_phone: dict[str, list[Client]] = defaultdict(list)
    unique_phones = list(dict.fromkeys(phones_to_search))
    if unique_phones:
        phone_res = await db.execute(
            select(Client)
            .where(
                Client.deleted_at.is_(None),
                Client.phone.in_(unique_phones),
            )
            .order_by(Client.name.asc(), Client.id.asc())
        )
        for c in phone_res.scalars().all():
            if c.phone is not None:
                clients_by_phone[c.phone].append(c)

    output: list[dict[str, Any]] = []
    for req in requests:
        client_match: dict[str, Any] | None = None
        if req.status == BookingRequestStatus.PENDING:
            tg_client_id = req.telegram_account.client_id
            if tg_client_id is not None and tg_client_id in linked_clients_by_id:
                client_match = {
                    "match_type": "linked",
                    "suggested_client": _serialize_client_brief(
                        linked_clients_by_id[tg_client_id]
                    ),
                    "candidate_clients": [],
                }
            else:
                norm_phone = normalized_phones.get(req.id)
                matches = clients_by_phone.get(norm_phone, []) if norm_phone else []
                if len(matches) == 1:
                    brief = _serialize_client_brief(matches[0])
                    client_match = {
                        "match_type": "phone_single",
                        "suggested_client": brief,
                        "candidate_clients": [brief],
                    }
                elif len(matches) > 1:
                    client_match = {
                        "match_type": "phone_multiple",
                        "suggested_client": None,
                        "candidate_clients": [_serialize_client_brief(c) for c in matches],
                    }
                else:
                    client_match = {
                        "match_type": "none",
                        "suggested_client": None,
                        "candidate_clients": [],
                    }
        output.append(_serialize_booking_request(req, tz_name, client_match=client_match))

    return output


async def approve_booking_request(
    db: AsyncSession,
    request_id: int,
    data: ApproveBookingRequest,
) -> dict[str, Any]:
    """Подтверждает заявку, привязывает Telegram к клиенту и создаёт запись."""
    if (data.client_id is None) == (data.new_client is None):
        raise ValueError("Необходимо указать ровно одно поле: client_id или new_client")

    await db.execute(select(func.pg_advisory_xact_lock(APPOINTMENT_LOCK_KEY)))

    req = await _load_request_for_master(db, request_id)
    if req is None:
        raise MasterBookingNotFoundError("Заявка не найдена")

    if req.status != BookingRequestStatus.PENDING:
        raise MasterBookingConflictError(
            "Можно подтвердить только заявку, ожидающую рассмотрения",
            code="invalid_status",
        )

    if data.client_id is not None:
        client_res = await db.execute(
            select(Client).where(
                Client.id == data.client_id,
                Client.deleted_at.is_(None),
            )
        )
        client = client_res.scalar_one_or_none()
        if client is None:
            raise ValueError(f"Клиент с id={data.client_id} не найден")

        current_client_id = req.telegram_account.client_id
        if (
            current_client_id is not None
            and current_client_id != client.id
            and not data.confirm_relink
        ):
            await db.rollback()
            raise MasterBookingConflictError(
                "К этому Telegram-аккаунту уже привязан другой клиент. Подтвердите перепривязку.",
                code="relink_confirmation_required",
            )

        other_tg_res = await db.execute(
            select(TelegramAccount.id)
            .where(
                TelegramAccount.client_id == client.id,
                TelegramAccount.id != req.telegram_account.id,
            )
            .limit(1)
        )
        if other_tg_res.scalar_one_or_none() is not None and not data.confirm_relink:
            await db.rollback()
            raise MasterBookingConflictError(
                "К этому клиенту уже привязан другой Telegram-аккаунт. Подтвердите перепривязку.",
                code="relink_confirmation_required",
            )
    else:
        assert data.new_client is not None
        if req.telegram_account.client_id is not None and not data.confirm_relink:
            await db.rollback()
            raise MasterBookingConflictError(
                "К этому Telegram-аккаунту уже привязан другой клиент. Подтвердите перепривязку.",
                code="relink_confirmation_required",
            )
        client = Client(
            name=data.new_client.name,
            phone=data.new_client.phone,
            notes=data.new_client.notes,
        )
        db.add(client)
        await db.flush()

    req.telegram_account.client_id = client.id

    appt_result = await db.execute(
        select(Appointment).where(
            Appointment.deleted_at.is_(None),
            Appointment.status.in_([AppointmentStatus.SCHEDULED, AppointmentStatus.COMPLETED]),
        )
    )
    existing_appts = list(appt_result.scalars().all())
    overlap_indices = check_appointment_overlap(
        req.starts_at,
        req.ends_at,
        [(a.starts_at, a.ends_at) for a in existing_appts],
    )
    if overlap_indices and not data.force:
        overlapping_ids = [existing_appts[i].id for i in overlap_indices]
        await db.rollback()
        raise NeedsConfirmationError(["overlaps_existing"], overlapping_ids)

    clean_master_note = data.master_note.strip() if data.master_note else None
    if clean_master_note == "":
        clean_master_note = None

    appointment = Appointment(
        client_id=client.id,
        starts_at=req.starts_at,
        ends_at=req.ends_at,
        status=AppointmentStatus.SCHEDULED,
        source=AppointmentSource.ONLINE,
        note=clean_master_note,
        list_price=req.list_price,
        final_price=req.list_price,
        price_overridden=False,
    )
    db.add(appointment)
    await db.flush()

    for svc in sorted(req.services, key=lambda s: s.position):
        db.add(
            AppointmentService(
                appointment_id=appointment.id,
                service_id=svc.service_id,
                name_snapshot=svc.name_snapshot,
                price_snapshot=svc.price_snapshot,
                duration_snapshot=svc.duration_snapshot,
                position=svc.position,
            )
        )

    req.status = BookingRequestStatus.APPROVED
    req.appointment_id = appointment.id
    req.reviewed_at = datetime.now(timezone.utc)

    notify_chat_id = req.telegram_account.telegram_user_id
    notify_starts_at = req.starts_at
    notify_service_names = [
        s.name_snapshot for s in sorted(req.services, key=lambda item: item.position)
    ]
    notify_total_price = req.list_price
    req_id = req.id
    appointment_id = appointment.id

    await _mark_request_notifications_read(db, req_id)
    await db.commit()

    settings_obj = await get_or_create_settings(db)
    loaded_req = await _load_request_for_master(db, req_id)
    assert loaded_req is not None
    loaded_appt = await get_appointment(db, appointment_id)
    assert loaded_appt is not None

    await notify_client_booking_approved(
        chat_id=notify_chat_id,
        starts_at_utc=notify_starts_at,
        tz_name=settings_obj.timezone,
        service_names=notify_service_names,
        total_price=notify_total_price,
    )

    return {
        "appointment": loaded_appt,
        "booking_request": _serialize_booking_request(loaded_req, settings_obj.timezone),
    }


async def reject_booking_request(
    db: AsyncSession,
    request_id: int,
    reason: str | None = None,
) -> dict[str, Any]:
    """Отклоняет заявку в статусе pending и помечает связанные уведомления прочитанными."""
    await db.execute(select(func.pg_advisory_xact_lock(APPOINTMENT_LOCK_KEY)))

    req = await _load_request_for_master(db, request_id)
    if req is None:
        raise MasterBookingNotFoundError("Заявка не найдена")

    if req.status != BookingRequestStatus.PENDING:
        raise MasterBookingConflictError(
            "Можно отклонить только заявку, ожидающую рассмотрения",
            code="invalid_status",
        )

    clean_reason = reason.strip() if reason else None
    if clean_reason == "":
        clean_reason = None

    req.status = BookingRequestStatus.REJECTED
    req.rejection_reason = clean_reason
    req.reviewed_at = datetime.now(timezone.utc)

    await _mark_request_notifications_read(db, req.id)
    await db.commit()

    settings_obj = await get_or_create_settings(db)
    loaded_req = await _load_request_for_master(db, req.id)
    assert loaded_req is not None

    await notify_client_booking_rejected(
        chat_id=loaded_req.telegram_account.telegram_user_id,
        starts_at_utc=loaded_req.starts_at,
        tz_name=settings_obj.timezone,
        reason=loaded_req.rejection_reason,
    )

    return _serialize_booking_request(loaded_req, settings_obj.timezone)


async def get_notifications_summary(db: AsyncSession) -> dict[str, int]:
    unread_res = await db.execute(
        select(func.count(MasterNotification.id)).where(MasterNotification.is_read.is_(False))
    )
    pending_res = await db.execute(
        select(func.count(BookingRequest.id)).where(
            BookingRequest.status == BookingRequestStatus.PENDING
        )
    )
    return {
        "unread_count": int(unread_res.scalar_one()),
        "pending_requests_count": int(pending_res.scalar_one()),
    }


async def list_notifications(
    db: AsyncSession,
    unread_only: bool = False,
    limit: int = 50,
) -> dict[str, Any]:
    stmt = select(MasterNotification)
    if unread_only:
        stmt = stmt.where(MasterNotification.is_read.is_(False))
    stmt = stmt.order_by(
        MasterNotification.created_at.desc(),
        MasterNotification.id.desc(),
    ).limit(limit)

    result = await db.execute(stmt)
    items = [_serialize_notification(n) for n in result.scalars().all()]
    summary = await get_notifications_summary(db)
    return {
        "items": items,
        "unread_count": summary["unread_count"],
        "pending_requests_count": summary["pending_requests_count"],
    }


async def mark_notification_read(
    db: AsyncSession,
    notification_id: int,
) -> dict[str, Any] | None:
    result = await db.execute(
        select(MasterNotification).where(MasterNotification.id == notification_id)
    )
    item = result.scalar_one_or_none()
    if item is None:
        return None

    if not item.is_read:
        item.is_read = True
        await db.commit()
        await db.refresh(item)
    return _serialize_notification(item)


async def mark_all_notifications_read(db: AsyncSession) -> dict[str, int]:
    result = await db.execute(
        update(MasterNotification)
        .where(MasterNotification.is_read.is_(False))
        .values(is_read=True)
    )
    await db.commit()
    summary = await get_notifications_summary(db)
    return {
        "updated_count": int(result.rowcount or 0),
        "unread_count": summary["unread_count"],
        "pending_requests_count": summary["pending_requests_count"],
    }
