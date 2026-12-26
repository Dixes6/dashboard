import zoneinfo
from collections import Counter, defaultdict
from collections.abc import Sequence
from datetime import date, datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.time_utils import from_utc, local_date_of
from app.models.appointment import Appointment, AppointmentStatus
from app.models.booking_request import BookingRequest, BookingRequestStatus
from app.models.service import Service
from app.models.work_window import WorkWindow
from app.services.settings import get_or_create_settings

MAX_SLOT_RANGE_DAYS = 62
MAX_CLIENT_SERVICE_QUANTITY = 10


def format_grouped_service_names(names: Sequence[str], separator: str = ", ") -> str:
    """Группирует повторяющиеся названия услуг в порядке первого появления: 'Услуга × 5'."""
    counts = Counter(names)
    return separator.join(
        f"{name} × {count}" if count > 1 else name for name, count in counts.items()
    )


def merge_intervals(
    intervals: list[tuple[datetime, datetime]],
) -> list[tuple[datetime, datetime]]:
    """Объединяет смежные и перекрывающиеся интервалы [start, end)."""
    if not intervals:
        return []
    sorted_intervals = sorted(intervals, key=lambda pair: pair[0])
    merged: list[tuple[datetime, datetime]] = [sorted_intervals[0]]
    for start, end in sorted_intervals[1:]:
        prev_start, prev_end = merged[-1]
        if start <= prev_end:
            merged[-1] = (prev_start, max(prev_end, end))
        else:
            merged.append((start, end))
    return merged


def subtract_intervals(
    base: list[tuple[datetime, datetime]],
    busy: list[tuple[datetime, datetime]],
) -> list[tuple[datetime, datetime]]:
    """Вычитает занятые интервалы из базовых. Обе коллекции должны быть отсортированы и слиты."""
    if not base or not busy:
        return list(base)

    result: list[tuple[datetime, datetime]] = []
    busy_idx = 0
    busy_len = len(busy)

    for base_start, base_end in base:
        cursor = base_start
        while busy_idx < busy_len and busy[busy_idx][1] <= cursor:
            busy_idx += 1

        scan_idx = busy_idx
        while scan_idx < busy_len and busy[scan_idx][0] < base_end:
            b_start, b_end = busy[scan_idx]
            if b_start > cursor:
                result.append((cursor, b_start))
            if b_end > cursor:
                cursor = b_end
            if cursor >= base_end:
                break
            scan_idx += 1

        if cursor < base_end:
            result.append((cursor, base_end))

    return result


async def load_active_services_ordered(
    db: AsyncSession,
    service_ids: list[int],
    *,
    enforce_allow_multiple: bool = False,
) -> list[Service]:
    """Загружает активные услуги в переданном порядке (дубликаты по правилам флага)."""
    if not service_ids:
        raise ValueError("Необходимо указать хотя бы одну услугу")

    unique_ids = list(dict.fromkeys(service_ids))
    result = await db.execute(select(Service).where(Service.id.in_(unique_ids)))
    services_map = {s.id: s for s in result.scalars().all()}

    ordered: list[Service] = []
    for sid in service_ids:
        svc = services_map.get(sid)
        if svc is None:
            raise ValueError(f"Услуга с id={sid} не найдена")
        if not svc.is_active:
            raise ValueError(f"Услуга '{svc.name}' (id={sid}) неактивна")
        ordered.append(svc)

    if enforce_allow_multiple:
        counts = Counter(service_ids)
        for sid, count in counts.items():
            svc = services_map[sid]
            if count > 1 and not svc.allow_multiple:
                raise ValueError(f"Услугу '{svc.name}' нельзя выбрать несколько раз")
            if count > MAX_CLIENT_SERVICE_QUANTITY:
                raise ValueError(
                    f"Услугу '{svc.name}' можно выбрать не более {MAX_CLIENT_SERVICE_QUANTITY} раз"
                )

    return ordered


def work_windows_to_utc_intervals(
    windows: list[WorkWindow],
    tz_name: str,
) -> list[tuple[datetime, datetime]]:
    """Переводит рабочие окна (локальная TZ мастера) в слитые UTC-интервалы."""
    tz = zoneinfo.ZoneInfo(tz_name)
    raw: list[tuple[datetime, datetime]] = []
    for w in windows:
        local_start = datetime.combine(w.date, w.start_time, tzinfo=tz)
        local_end = datetime.combine(w.date, w.end_time, tzinfo=tz)
        raw.append((local_start.astimezone(timezone.utc), local_end.astimezone(timezone.utc)))
    return merge_intervals(raw)


async def get_available_slots(
    db: AsyncSession,
    service_ids: list[int],
    date_from: date,
    date_to: date,
    now_utc: datetime | None = None,
) -> dict[str, Any]:
    """Рассчитывает свободные слоты для записи в диапазоне локальных дат мастера."""
    if date_to < date_from:
        raise ValueError("date_to не может быть раньше date_from")

    range_days = (date_to - date_from).days + 1
    if range_days > MAX_SLOT_RANGE_DAYS:
        raise ValueError(f"Максимальный диапазон дат — {MAX_SLOT_RANGE_DAYS} дня")

    services = await load_active_services_ordered(
        db,
        service_ids,
        enforce_allow_multiple=True,
    )
    total_duration = sum(s.duration_minutes for s in services)
    total_price = sum(s.price for s in services)

    settings_obj = await get_or_create_settings(db)
    tz_name = settings_obj.timezone
    step_minutes = settings.CLIENT_SLOT_STEP_MINUTES
    current_utc = now_utc or datetime.now(timezone.utc)
    master_today = local_date_of(current_utc, tz_name)
    earliest_date = master_today + timedelta(days=1)
    effective_date_from = max(date_from, earliest_date)

    if date_to < effective_date_from:
        return {
            "total_duration_minutes": total_duration,
            "total_price": total_price,
            "timezone": tz_name,
            "days": [],
        }

    ww_result = await db.execute(
        select(WorkWindow)
        .where(WorkWindow.date >= effective_date_from, WorkWindow.date <= date_to)
        .order_by(WorkWindow.date.asc(), WorkWindow.start_time.asc())
    )
    windows = list(ww_result.scalars().all())
    merged_windows = work_windows_to_utc_intervals(windows, tz_name)

    if not merged_windows:
        return {
            "total_duration_minutes": total_duration,
            "total_price": total_price,
            "timezone": tz_name,
            "days": [],
        }

    range_start_utc = merged_windows[0][0]
    range_end_utc = merged_windows[-1][1]

    appt_result = await db.execute(
        select(Appointment.starts_at, Appointment.ends_at).where(
            Appointment.deleted_at.is_(None),
            Appointment.status.in_([AppointmentStatus.SCHEDULED, AppointmentStatus.COMPLETED]),
            Appointment.starts_at < range_end_utc,
            Appointment.ends_at > range_start_utc,
        )
    )
    req_result = await db.execute(
        select(BookingRequest.starts_at, BookingRequest.ends_at).where(
            BookingRequest.status == BookingRequestStatus.PENDING,
            BookingRequest.starts_at < range_end_utc,
            BookingRequest.ends_at > range_start_utc,
        )
    )

    busy_raw: list[tuple[datetime, datetime]] = [
        (s, e) for s, e in appt_result.all()
    ] + [(s, e) for s, e in req_result.all()]
    merged_busy = merge_intervals(busy_raw)

    duration_delta = timedelta(minutes=total_duration)
    step_delta = timedelta(minutes=step_minutes)
    slots_by_date: dict[date, list[dict[str, Any]]] = defaultdict(list)

    for w_start, w_end in merged_windows:
        free_intervals = subtract_intervals([(w_start, w_end)], merged_busy)
        for free_start, free_end in free_intervals:
            target_start = max(free_start, current_utc)
            if target_start + duration_delta > free_end:
                continue

            delta = target_start - free_start
            if delta <= timedelta(0):
                cursor = free_start
            else:
                # Точное целочисленное округление вверх по сетке свободного отрезка
                steps = -(-delta // step_delta)
                cursor = free_start + steps * step_delta

            while cursor + duration_delta <= free_end:
                slot_end = cursor + duration_delta
                slot_local_date = local_date_of(cursor, tz_name)
                if effective_date_from <= slot_local_date <= date_to:
                    slots_by_date[slot_local_date].append(
                        {
                            "starts_at": cursor,
                            "ends_at": slot_end,
                            "local_start_time": from_utc(cursor, tz_name).time(),
                            "local_end_time": from_utc(slot_end, tz_name).time(),
                        }
                    )
                cursor += step_delta

    days = [
        {"date": d, "slots": slots_by_date[d]}
        for d in sorted(slots_by_date.keys())
    ]

    return {
        "total_duration_minutes": total_duration,
        "total_price": total_price,
        "timezone": tz_name,
        "days": days,
    }
