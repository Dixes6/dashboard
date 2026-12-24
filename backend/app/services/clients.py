from collections.abc import Sequence
from typing import Any

from sqlalchemy import case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.phone import normalize_optional_phone, prepare_phone_prefix_search
from app.models.appointment import Appointment, AppointmentStatus
from app.models.client import Client
from app.models.telegram_account import TelegramAccount
from app.schemas.client import ClientCreate, ClientUpdate


async def load_latest_telegram_accounts_by_client_ids(
    db: AsyncSession,
    client_ids: Sequence[int],
) -> dict[int, TelegramAccount]:
    """Загружает самый свежий привязанный TelegramAccount для каждого client_id без N+1."""
    unique_ids = list(dict.fromkeys(client_ids))
    if not unique_ids:
        return {}

    result = await db.execute(
        select(TelegramAccount)
        .where(TelegramAccount.client_id.in_(unique_ids))
        .order_by(TelegramAccount.updated_at.desc(), TelegramAccount.id.desc())
    )
    latest_by_client: dict[int, TelegramAccount] = {}
    for tg in result.scalars().all():
        if tg.client_id is not None and tg.client_id not in latest_by_client:
            latest_by_client[tg.client_id] = tg
    return latest_by_client


class DuplicateClientError(Exception):
    """Исключение при обнаружении активных клиентов с таким же именем или телефоном."""

    def __init__(self, matches: list[dict[str, Any]]):
        self.matches = matches
        super().__init__("Обнаружены клиенты с таким же именем или телефоном")


async def find_duplicate_clients(
    db: AsyncSession,
    name: str,
    phone: str | None,
) -> list[dict[str, Any]]:
    """
    Ищет среди активных (deleted_at IS NULL) клиентов точные совпадения:
    - по имени: без учёта регистра и крайних пробелов;
    - по телефону: по нормализованному номеру (если телефон задан).
    """
    norm_name = name.strip().lower()
    norm_phone = normalize_optional_phone(phone)

    name_cond = func.lower(func.btrim(Client.name)) == norm_name
    if norm_phone is not None:
        match_cond = or_(name_cond, Client.phone == norm_phone)
    else:
        match_cond = name_cond

    stmt = (
        select(Client)
        .where(
            Client.deleted_at.is_(None),
            match_cond,
        )
        .order_by(Client.name.asc(), Client.id.asc())
    )
    result = await db.execute(stmt)
    rows = result.scalars().all()

    matches: list[dict[str, Any]] = []
    for existing in rows:
        name_matched = existing.name.strip().lower() == norm_name
        phone_matched = norm_phone is not None and existing.phone == norm_phone
        if name_matched and phone_matched:
            matched_by = "both"
        elif phone_matched:
            matched_by = "phone"
        else:
            matched_by = "name"
        matches.append(
            {
                "id": existing.id,
                "name": existing.name,
                "phone": existing.phone,
                "matched_by": matched_by,
            }
        )
    return matches


def escape_like(text: str) -> str:
    r"""Escapes %, _ and \ for SQL LIKE/ILIKE patterns."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def get_client_by_id(db: AsyncSession, client_id: int) -> Client | None:
    stmt = select(Client).where(Client.id == client_id, Client.deleted_at.is_(None))
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def get_client_with_stats(db: AsyncSession, client_id: int) -> dict[str, Any] | None:
    stmt = (
        select(
            Client,
            func.coalesce(func.count(Appointment.id), 0).label("visits_count"),
            func.coalesce(func.sum(Appointment.final_price), 0).label("total_earned"),
        )
        .outerjoin(
            Appointment,
            (Appointment.client_id == Client.id)
            & (Appointment.status == AppointmentStatus.COMPLETED)
            & (Appointment.deleted_at.is_(None)),
        )
        .where(Client.id == client_id, Client.deleted_at.is_(None))
        .group_by(Client.id)
    )
    result = await db.execute(stmt)
    row = result.first()
    if not row:
        return None

    client, visits_count, total_earned = row
    tg_map = await load_latest_telegram_accounts_by_client_ids(db, [client.id])
    tg = tg_map.get(client.id)
    return {
        "id": client.id,
        "name": client.name,
        "phone": client.phone,
        "notes": client.notes,
        "telegram_user_id": tg.telegram_user_id if tg else None,
        "telegram_username": tg.telegram_username if tg else None,
        "visits_count": int(visits_count),
        "total_earned": int(total_earned),
        "created_at": client.created_at,
        "updated_at": client.updated_at,
    }


async def list_clients_with_stats(
    db: AsyncSession,
    q: str | None = None,
    phone: str | None = None,
    limit: int = 20,
    offset: int = 0,
) -> tuple[list[dict[str, Any]], int]:
    base_where = [Client.deleted_at.is_(None)]

    if q and q.strip():
        q_escaped = escape_like(q.strip())
        base_where.append(Client.name.ilike(f"%{q_escaped}%", escape="\\"))
        starts_with_cond = Client.name.ilike(f"{q_escaped}%", escape="\\")
        order_clause = [
            case((starts_with_cond, 0), else_=1),
            Client.name.asc(),
            Client.id.asc(),
        ]
    else:
        order_clause = [Client.name.asc(), Client.id.asc()]

    if phone and phone.strip():
        phone_pattern = prepare_phone_prefix_search(phone.strip())
        base_where.append(Client.phone.like(phone_pattern))

    # Подсчёт общего количества
    count_stmt = select(func.count(Client.id)).where(*base_where)
    total_result = await db.execute(count_stmt)
    total = total_result.scalar_one() or 0

    # Агрегированный запрос клиентов со статистикой
    stmt = (
        select(
            Client,
            func.coalesce(func.count(Appointment.id), 0).label("visits_count"),
            func.coalesce(func.sum(Appointment.final_price), 0).label("total_earned"),
        )
        .outerjoin(
            Appointment,
            (Appointment.client_id == Client.id)
            & (Appointment.status == AppointmentStatus.COMPLETED)
            & (Appointment.deleted_at.is_(None)),
        )
        .where(*base_where)
        .group_by(Client.id)
        .order_by(*order_clause)
        .limit(limit)
        .offset(offset)
    )

    result = await db.execute(stmt)
    rows = result.all()
    tg_map = await load_latest_telegram_accounts_by_client_ids(
        db, [client.id for client, _, _ in rows]
    )
    items = []
    for client, visits_count, total_earned in rows:
        tg = tg_map.get(client.id)
        items.append(
            {
                "id": client.id,
                "name": client.name,
                "phone": client.phone,
                "notes": client.notes,
                "telegram_user_id": tg.telegram_user_id if tg else None,
                "telegram_username": tg.telegram_username if tg else None,
                "visits_count": int(visits_count),
                "total_earned": int(total_earned),
                "created_at": client.created_at,
                "updated_at": client.updated_at,
            }
        )

    return items, total


async def create_client(db: AsyncSession, data: ClientCreate) -> dict[str, Any]:
    if not data.confirm_duplicate:
        matches = await find_duplicate_clients(db, data.name, data.phone)
        if matches:
            raise DuplicateClientError(matches)

    client = Client(
        name=data.name,
        phone=data.phone,
        notes=data.notes,
    )
    db.add(client)
    await db.commit()
    await db.refresh(client)

    return {
        "id": client.id,
        "name": client.name,
        "phone": client.phone,
        "notes": client.notes,
        "telegram_user_id": None,
        "telegram_username": None,
        "visits_count": 0,
        "total_earned": 0,
        "created_at": client.created_at,
        "updated_at": client.updated_at,
    }


async def update_client(
    db: AsyncSession, client_id: int, data: ClientUpdate
) -> dict[str, Any] | None:
    client = await get_client_by_id(db, client_id)
    if not client:
        return None

    if "phone" in data.model_fields_set:
        client.phone = data.phone

    if data.name is not None:
        client.name = data.name
    if data.notes is not None:
        client.notes = data.notes

    await db.commit()
    return await get_client_with_stats(db, client_id)


async def delete_client(db: AsyncSession, client_id: int) -> bool:
    client = await get_client_by_id(db, client_id)
    if not client:
        return False

    client.deleted_at = func.now()
    await db.commit()
    return True
