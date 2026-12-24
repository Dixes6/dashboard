import asyncio
import zoneinfo
from datetime import date, datetime, timedelta, timezone

from app.core.config import settings
from app.core.security import create_client_access_token
from app.models.appointment import Appointment, AppointmentSource, AppointmentStatus
from app.models.booking_request import BookingRequest, BookingRequestStatus
from app.models.booking_request_service import BookingRequestService
from app.models.client import Client
from app.models.master_notification import MasterNotification, MasterNotificationType
from app.models.service import Service
from app.models.setting import Setting
from app.models.telegram_account import TelegramAccount
from app.models.work_window import WorkWindow
from fastapi.testclient import TestClient
from sqlalchemy import select

from tests.conftest import _login, async_test_session_maker


def _client_login(client: TestClient, account_id: int) -> None:
    token = create_client_access_token(account_id)
    client.cookies.set(settings.CLIENT_COOKIE_NAME, token)


def _create_pending_request(
    session,
    *,
    tg: TelegramAccount,
    svc: Service,
    starts_at: datetime,
    ends_at: datetime,
    client_name: str,
    client_phone: str,
    note: str | None = None,
) -> BookingRequest:
    req = BookingRequest(
        telegram_account_id=tg.id,
        starts_at=starts_at,
        ends_at=ends_at,
        status=BookingRequestStatus.PENDING,
        client_name=client_name,
        client_phone=client_phone,
        note=note,
        list_price=svc.price,
    )
    session.add(req)
    return req


def test_booking_requests_client_match_modes(client: TestClient, test_user):
    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    target_date = date.today() + timedelta(days=3)

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(Setting(id=1, business_name="Студия", timezone="Europe/Moscow"))
            svc = Service(name="Маникюр", price=1500, duration_minutes=60, is_active=True)
            linked_c = Client(name="Привязанная", phone="79990000001")
            single_c = Client(name="Одиночная", phone="79990000002")
            dup_c1 = Client(name="Анна 1", phone="79990000003")
            dup_c2 = Client(name="Анна 2", phone="79990000003")
            session.add_all([svc, linked_c, single_c, dup_c1, dup_c2])
            await session.flush()

            tg_linked = TelegramAccount(
                telegram_user_id=101,
                telegram_username="linked_tg",
                name="Привязанная",
                phone="79999999999",
                client_id=linked_c.id,
            )
            tg_single = TelegramAccount(
                telegram_user_id=102,
                telegram_username="single_tg",
                name="Ольга",
                phone="79990000002",
            )
            tg_multi = TelegramAccount(
                telegram_user_id=103,
                telegram_username="multi_tg",
                name="Анна",
                phone="79990000003",
            )
            tg_none = TelegramAccount(
                telegram_user_id=104,
                telegram_username="none_tg",
                name="Новая",
                phone="79990000004",
            )
            session.add_all([tg_linked, tg_single, tg_multi, tg_none])
            await session.flush()

            def _dt(hour: int) -> datetime:
                return datetime(
                    target_date.year, target_date.month, target_date.day, hour, 0, tzinfo=tz
                ).astimezone(timezone.utc)

            reqs = [
                _create_pending_request(
                    session,
                    tg=tg_linked,
                    svc=svc,
                    starts_at=_dt(10),
                    ends_at=_dt(11),
                    client_name="Привязанная",
                    client_phone="79999999999",
                ),
                _create_pending_request(
                    session,
                    tg=tg_single,
                    svc=svc,
                    starts_at=_dt(11),
                    ends_at=_dt(12),
                    client_name="Ольга",
                    client_phone="79990000002",
                ),
                _create_pending_request(
                    session,
                    tg=tg_multi,
                    svc=svc,
                    starts_at=_dt(12),
                    ends_at=_dt(13),
                    client_name="Анна",
                    client_phone="79990000003",
                ),
                _create_pending_request(
                    session,
                    tg=tg_none,
                    svc=svc,
                    starts_at=_dt(13),
                    ends_at=_dt(14),
                    client_name="Новая",
                    client_phone="79990000004",
                ),
            ]
            session.add_all(reqs)
            await session.flush()
            for r in reqs:
                session.add(
                    BookingRequestService(
                        booking_request_id=r.id,
                        service_id=svc.id,
                        name_snapshot=svc.name,
                        price_snapshot=svc.price,
                        duration_snapshot=svc.duration_minutes,
                        position=0,
                    )
                )
            await session.commit()
            return linked_c.id, single_c.id, {dup_c1.id, dup_c2.id}

    linked_id, single_id, dup_ids = asyncio.run(_seed())
    _login(client, test_user)

    res = client.get("/api/booking-requests?status=pending")
    assert res.status_code == 200
    items = res.json()
    assert len(items) == 4

    by_tg = {item["telegram_account"]["telegram_username"]: item for item in items}

    m_linked = by_tg["linked_tg"]["client_match"]
    assert m_linked["match_type"] == "linked"
    assert m_linked["suggested_client"]["id"] == linked_id

    m_single = by_tg["single_tg"]["client_match"]
    assert m_single["match_type"] == "phone_single"
    assert m_single["suggested_client"]["id"] == single_id

    m_multi = by_tg["multi_tg"]["client_match"]
    assert m_multi["match_type"] == "phone_multiple"
    assert m_multi["suggested_client"] is None
    assert {c["id"] for c in m_multi["candidate_clients"]} == dup_ids

    m_none = by_tg["none_tg"]["client_match"]
    assert m_none["match_type"] == "none"
    assert m_none["suggested_client"] is None
    assert m_none["candidate_clients"] == []


def test_approve_existing_client_overlap_and_telegram_fields(client: TestClient, test_user):
    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    target_date = date.today() + timedelta(days=4)

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(Setting(id=1, business_name="Студия", timezone="Europe/Moscow"))
            svc = Service(name="Покрытие", price=1800, duration_minutes=60, is_active=True)
            existing_c = Client(name="Ирина", phone="79991112233")
            session.add_all([svc, existing_c])
            await session.flush()

            tg = TelegramAccount(
                telegram_user_id=5_000_000_555,
                telegram_username="irina_nails",
                name="Ирина",
                phone="79991112233",
            )
            session.add(tg)
            await session.flush()

            starts_at = datetime(
                target_date.year, target_date.month, target_date.day, 14, 0, tzinfo=tz
            ).astimezone(timezone.utc)
            ends_at = starts_at + timedelta(hours=1)
            req = _create_pending_request(
                session,
                tg=tg,
                svc=svc,
                starts_at=starts_at,
                ends_at=ends_at,
                client_name="Ирина",
                client_phone="79991112233",
                note="Хочу нюд",
            )
            session.add(req)
            await session.flush()
            session.add(
                BookingRequestService(
                    booking_request_id=req.id,
                    service_id=svc.id,
                    name_snapshot=svc.name,
                    price_snapshot=svc.price,
                    duration_snapshot=svc.duration_minutes,
                    position=0,
                )
            )
            session.add(
                MasterNotification(
                    type=MasterNotificationType.BOOKING_REQUEST_CREATED,
                    title="Новая заявка: Ирина",
                    booking_request_id=req.id,
                )
            )
            # Пересекающаяся существующая запись для проверки 409 needs_confirmation
            overlap_appt = Appointment(
                client_id=existing_c.id,
                starts_at=starts_at + timedelta(minutes=30),
                ends_at=ends_at + timedelta(minutes=30),
                status=AppointmentStatus.SCHEDULED,
                source=AppointmentSource.MANUAL,
                list_price=1000,
                final_price=1000,
            )
            session.add(overlap_appt)
            await session.commit()
            return req.id, existing_c.id, tg.id

    req_id, existing_client_id, tg_id = asyncio.run(_seed())
    _login(client, test_user)

    # Без force при пересечении получаем 409 needs_confirmation
    res_conflict = client.post(
        f"/api/booking-requests/{req_id}/approve",
        json={"client_id": existing_client_id},
    )
    assert res_conflict.status_code == 409
    assert res_conflict.json()["detail"]["code"] == "needs_confirmation"

    # С force=true подтверждаем
    res_ok = client.post(
        f"/api/booking-requests/{req_id}/approve",
        json={"client_id": existing_client_id, "force": True},
    )
    assert res_ok.status_code == 200
    payload = res_ok.json()
    appt = payload["appointment"]
    assert appt["source"] == "online"
    assert appt["client"]["id"] == existing_client_id
    assert appt["client"]["telegram_user_id"] == 5_000_000_555
    assert appt["client"]["telegram_username"] == "irina_nails"
    assert payload["booking_request"]["status"] == "approved"
    assert payload["booking_request"]["appointment_id"] == appt["id"]

    # Повторный approve -> 409
    res_dup = client.post(
        f"/api/booking-requests/{req_id}/approve",
        json={"client_id": existing_client_id, "force": True},
    )
    assert res_dup.status_code == 409

    # В GET /api/clients и GET /api/appointments видны telegram-поля
    clients_res = client.get("/api/clients")
    assert clients_res.status_code == 200
    irina = next(c for c in clients_res.json()["items"] if c["id"] == existing_client_id)
    assert irina["telegram_user_id"] == 5_000_000_555
    assert irina["telegram_username"] == "irina_nails"

    appts_res = client.get("/api/appointments")
    assert appts_res.status_code == 200
    created_appt = next(a for a in appts_res.json() if a["id"] == appt["id"])
    assert created_appt["client"]["telegram_user_id"] == 5_000_000_555
    assert created_appt["client"]["telegram_username"] == "irina_nails"

    # Уведомление помечено прочитанным, telegram_account привязан
    async def _check_db():
        async with async_test_session_maker() as session:
            tg_row = (
                await session.execute(select(TelegramAccount).where(TelegramAccount.id == tg_id))
            ).scalar_one()
            assert tg_row.client_id == existing_client_id

            notif = (
                await session.execute(
                    select(MasterNotification).where(
                        MasterNotification.booking_request_id == req_id
                    )
                )
            ).scalar_one()
            assert notif.is_read is True

    asyncio.run(_check_db())


def test_approve_new_client_and_master_note_privacy(client: TestClient, test_user):
    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    target_date = date.today() + timedelta(days=6)

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(Setting(id=1, business_name="Студия", timezone="Europe/Moscow"))
            svc = Service(name="Френч", price=2300, duration_minutes=90, is_active=True)
            session.add(svc)
            await session.flush()

            tg = TelegramAccount(
                telegram_user_id=7_000_000_777,
                telegram_username="katerina_tg",
                name="Катя",
                phone="79994445566",
            )
            session.add(tg)
            await session.flush()

            starts_at = datetime(
                target_date.year, target_date.month, target_date.day, 10, 0, tzinfo=tz
            ).astimezone(timezone.utc)
            req = _create_pending_request(
                session,
                tg=tg,
                svc=svc,
                starts_at=starts_at,
                ends_at=starts_at + timedelta(minutes=90),
                client_name="Катя",
                client_phone="79994445566",
                note="Люблю миндаль",
            )
            session.add(req)
            await session.flush()
            session.add(
                BookingRequestService(
                    booking_request_id=req.id,
                    service_id=svc.id,
                    name_snapshot=svc.name,
                    price_snapshot=svc.price,
                    duration_snapshot=svc.duration_minutes,
                    position=0,
                )
            )
            await session.commit()
            return req.id, tg.id

    req_id, tg_id = asyncio.run(_seed())
    _login(client, test_user)

    res = client.post(
        f"/api/booking-requests/{req_id}/approve",
        json={
            "new_client": {
                "name": "Екатерина Соколова",
                "phone": "+7 (999) 444-55-66",
                "notes": "Постоянная рекомендация",
            },
            "master_note": "ПРИВАТНЫЙ КОММЕНТАРИЙ МАСТЕРА",
        },
    )
    assert res.status_code == 200
    data = res.json()
    new_client_id = data["appointment"]["client"]["id"]
    assert data["appointment"]["client"]["name"] == "Екатерина Соколова"
    assert data["appointment"]["client"]["phone"] == "79994445566"
    assert data["appointment"]["note"] == "ПРИВАТНЫЙ КОММЕНТАРИЙ МАСТЕРА"

    # Проверка карточки клиента
    c_res = client.get(f"/api/clients/{new_client_id}")
    assert c_res.status_code == 200
    assert c_res.json()["notes"] == "Постоянная рекомендация"
    assert c_res.json()["telegram_user_id"] == 7_000_000_777

    # Клиент не видит master_note в GET /api/client/bookings, но видит свой комментарий
    client.cookies.clear()
    _client_login(client, tg_id)
    bookings_res = client.get("/api/client/bookings")
    assert bookings_res.status_code == 200
    assert "ПРИВАТНЫЙ КОММЕНТАРИЙ МАСТЕРА" not in bookings_res.text
    upcoming = bookings_res.json()["upcoming"]
    assert len(upcoming) == 1
    assert upcoming[0]["client_note"] == "Люблю миндаль"


def test_reject_request_frees_slot_and_shows_reason(client: TestClient, test_user):
    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    target_date = date.today() + timedelta(days=8)

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(
                Setting(
                    id=1,
                    business_name="Студия",
                    timezone="Europe/Moscow",
                    slot_step_minutes=15,
                )
            )
            svc = Service(name="Укрепление", price=2000, duration_minutes=60, is_active=True)
            session.add(svc)
            session.add(
                WorkWindow(
                    date=target_date,
                    start_time=datetime(2026, 1, 1, 10, 0).time(),
                    end_time=datetime(2026, 1, 1, 12, 0).time(),
                )
            )
            tg = TelegramAccount(
                telegram_user_id=8_000_000_888,
                name="Света",
                phone="79997778899",
            )
            session.add(tg)
            await session.flush()

            starts_at = datetime(
                target_date.year, target_date.month, target_date.day, 10, 0, tzinfo=tz
            ).astimezone(timezone.utc)
            req = _create_pending_request(
                session,
                tg=tg,
                svc=svc,
                starts_at=starts_at,
                ends_at=starts_at + timedelta(hours=1),
                client_name="Света",
                client_phone="79997778899",
            )
            session.add(req)
            await session.flush()
            session.add(
                BookingRequestService(
                    booking_request_id=req.id,
                    service_id=svc.id,
                    name_snapshot=svc.name,
                    price_snapshot=svc.price,
                    duration_snapshot=svc.duration_minutes,
                    position=0,
                )
            )
            session.add(
                MasterNotification(
                    type=MasterNotificationType.BOOKING_REQUEST_CREATED,
                    title="Новая заявка: Света",
                    booking_request_id=req.id,
                )
            )
            await session.commit()
            return req.id, tg.id, svc.id

    req_id, tg_id, svc_id = asyncio.run(_seed())
    _login(client, test_user)

    res_reject = client.post(
        f"/api/booking-requests/{req_id}/reject",
        json={"reason": "  Перенос графика на этот день  "},
    )
    assert res_reject.status_code == 200
    assert res_reject.json()["status"] == "rejected"
    assert res_reject.json()["rejection_reason"] == "Перенос графика на этот день"

    client.cookies.clear()
    _client_login(client, tg_id)

    slots_res = client.get(
        "/api/client/slots",
        params={
            "service_ids": [svc_id],
            "date_from": target_date.isoformat(),
            "date_to": target_date.isoformat(),
        },
    )
    assert slots_res.status_code == 200
    times = [s["local_start_time"][:5] for s in slots_res.json()["days"][0]["slots"]]
    assert "10:00" in times

    bookings_res = client.get("/api/client/bookings")
    assert bookings_res.status_code == 200
    past = bookings_res.json()["past"]
    assert len(past) == 1
    assert past[0]["status"] == "rejected"
    assert past[0]["rejection_reason"] == "Перенос графика на этот день"


def test_notifications_summary_and_read_endpoints(client: TestClient, test_user):
    async def _seed():
        async with async_test_session_maker() as session:
            n1 = MasterNotification(
                type=MasterNotificationType.BOOKING_REQUEST_CREATED,
                title="Заявка 1",
                is_read=False,
            )
            n2 = MasterNotification(
                type=MasterNotificationType.APPOINTMENT_CANCELLED_BY_CLIENT,
                title="Отмена 2",
                is_read=False,
            )
            session.add_all([n1, n2])
            await session.commit()
            return n1.id, n2.id

    n1_id, _ = asyncio.run(_seed())
    _login(client, test_user)

    summary1 = client.get("/api/notifications/summary")
    assert summary1.status_code == 200
    assert summary1.json() == {"unread_count": 2, "pending_requests_count": 0}

    list_res = client.get("/api/notifications?unread_only=true")
    assert list_res.status_code == 200
    assert len(list_res.json()["items"]) == 2
    assert list_res.json()["unread_count"] == 2

    read_one = client.post(f"/api/notifications/{n1_id}/read")
    assert read_one.status_code == 200
    assert read_one.json()["is_read"] is True

    summary2 = client.get("/api/notifications/summary")
    assert summary2.json()["unread_count"] == 1

    read_all = client.post("/api/notifications/read-all")
    assert read_all.status_code == 200
    assert read_all.json()["updated_count"] == 1
    assert read_all.json()["unread_count"] == 0

    assert client.post("/api/notifications/999999/read").status_code == 404


def test_settings_master_contacts_and_public_config(client: TestClient, test_user):
    _login(client, test_user)

    put_res = client.put(
        "/api/settings",
        json={
            "business_name": "Студия Эстет",
            "master_telegram": "  estet_nails  ",
            "master_whatsapp": "  79991112233  ",
            "master_max": "  https://max.ru/estet_nails  ",
        },
    )
    assert put_res.status_code == 200
    updated = put_res.json()
    assert updated["master_telegram"] == "estet_nails"
    assert updated["master_whatsapp"] == "79991112233"
    assert updated["master_max"] == "https://max.ru/estet_nails"

    get_res = client.get("/api/settings")
    assert get_res.status_code == 200
    assert get_res.json()["master_max"] == "https://max.ru/estet_nails"

    # Публичный эндпоинт отдаёт Telegram, WhatsApp и MAX (и без master_phone)
    client.cookies.clear()
    pub_res = client.get("/api/client/config")
    assert pub_res.status_code == 200
    pub_data = pub_res.json()
    assert pub_data == {
        "business_name": "Студия Эстет",
        "master_telegram": "estet_nails",
        "master_whatsapp": "79991112233",
        "master_max": "https://max.ru/estet_nails",
    }
    assert "master_phone" not in pub_data

    # Очистка контактов через пустую строку / null
    _login(client, test_user)
    clear_res = client.put(
        "/api/settings",
        json={"master_telegram": "   ", "master_max": ""},
    )
    assert clear_res.status_code == 200
    assert clear_res.json()["master_telegram"] is None
    assert clear_res.json()["master_max"] is None
    assert clear_res.json()["master_whatsapp"] == "79991112233"
