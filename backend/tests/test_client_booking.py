import hashlib
import hmac
import json
import time
import zoneinfo
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urlencode

import pytest
from app.core.config import settings
from app.core.security import create_client_access_token
from app.core.telegram_auth import TelegramAuthError, verify_telegram_init_data
from app.models.appointment import Appointment, AppointmentSource, AppointmentStatus
from app.models.appointment_service import AppointmentService
from app.models.booking_request import BookingRequest, BookingRequestStatus
from app.models.client import Client
from app.models.master_notification import MasterNotification, MasterNotificationType
from app.models.service import Service
from app.models.setting import Setting
from app.models.telegram_account import TelegramAccount
from app.models.work_window import WorkWindow
from app.services.slots import get_available_slots
from fastapi.testclient import TestClient
from sqlalchemy import select

from tests.conftest import _login, async_test_session_maker

TEST_BOT_TOKEN = "123456789:TEST_BOT_TOKEN_FOR_MINI_APP_AUTH"


def _build_init_data(
    *,
    bot_token: str = TEST_BOT_TOKEN,
    user: dict | None = None,
    auth_date: int | None = None,
    tamper_hash: bool = False,
) -> str:
    payload: dict[str, str] = {
        "auth_date": str(int(time.time()) if auth_date is None else auth_date),
        "user": json.dumps(
            user
            or {
                "id": 9_000_000_001,
                "username": "anna_tg",
                "first_name": "Анна",
            },
            ensure_ascii=False,
            separators=(",", ":"),
        ),
    }
    check_str = "\n".join(f"{k}={v}" for k, v in sorted(payload.items()))
    secret_key = hmac.new(b"WebAppData", bot_token.encode("utf-8"), hashlib.sha256).digest()
    sig = hmac.new(secret_key, check_str.encode("utf-8"), hashlib.sha256).hexdigest()
    if tamper_hash:
        sig = ("0" if sig[0] != "0" else "1") + sig[1:]
    payload["hash"] = sig
    return urlencode(payload)


def _client_login(client: TestClient, account_id: int) -> None:
    token = create_client_access_token(account_id)
    client.cookies.set(settings.CLIENT_COOKIE_NAME, token)


def test_verify_telegram_init_data_cases():
    init_data = _build_init_data()
    parsed = verify_telegram_init_data(init_data, TEST_BOT_TOKEN, max_age_seconds=86400)
    assert parsed == {
        "telegram_user_id": 9_000_000_001,
        "telegram_username": "anna_tg",
        "first_name": "Анна",
    }

    bad_sig = _build_init_data(tamper_hash=True)
    with pytest.raises(TelegramAuthError):
        verify_telegram_init_data(bad_sig, TEST_BOT_TOKEN, max_age_seconds=86400)

    expired = _build_init_data(auth_date=int(time.time()) - 90_000)
    with pytest.raises(TelegramAuthError):
        verify_telegram_init_data(expired, TEST_BOT_TOKEN, max_age_seconds=86400)

    future = _build_init_data(auth_date=int(time.time()) + 3_600)
    with pytest.raises(TelegramAuthError):
        verify_telegram_init_data(future, TEST_BOT_TOKEN, max_age_seconds=86400)

    with pytest.raises(TelegramAuthError):
        verify_telegram_init_data(init_data, "", max_age_seconds=86400)


def test_public_config_returns_contacts_including_max(client: TestClient):
    res_empty = client.get("/api/client/config")
    assert res_empty.status_code == 200
    assert res_empty.json() == {
        "business_name": None,
        "master_telegram": None,
        "master_whatsapp": None,
        "master_max": None,
    }
    assert "master_phone" not in res_empty.json()

    async def _seed_setting():
        async with async_test_session_maker() as session:
            session.add(
                Setting(
                    id=1,
                    business_name="Студия Нежность",
                    timezone="Europe/Moscow",
                    slot_step_minutes=15,
                    master_telegram="nail_master",
                    master_whatsapp="79991234567",
                    master_max="https://max.ru/nail_master",
                )
            )
            await session.commit()

    import asyncio

    asyncio.run(_seed_setting())

    res = client.get("/api/client/config")
    assert res.status_code == 200
    data = res.json()
    assert data == {
        "business_name": "Студия Нежность",
        "master_telegram": "nail_master",
        "master_whatsapp": "79991234567",
        "master_max": "https://max.ru/nail_master",
    }
    assert "master_phone" not in data


def test_auth_profile_and_token_isolation(
    client: TestClient,
    test_user,
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", TEST_BOT_TOKEN)

    init_data = _build_init_data(
        user={"id": 5_000_000_123, "username": "maria_old", "first_name": "Мария"}
    )
    res_auth = client.post("/api/client/auth/telegram", json={"init_data": init_data})
    assert res_auth.status_code == 200
    assert settings.CLIENT_COOKIE_NAME in res_auth.cookies
    profile = res_auth.json()
    assert profile["telegram_user_id"] == 5_000_000_123
    assert profile["needs_profile"] is True

    # Клиентская кука не пускает в мастерский роут
    assert client.get("/api/appointments").status_code == 401

    # Заполнение профиля
    res_patch = client.patch(
        "/api/client/me",
        json={"name": "Мария Петрова", "phone": "+7 (999) 111-22-33"},
    )
    assert res_patch.status_code == 200
    patched = res_patch.json()
    assert patched["name"] == "Мария Петрова"
    assert patched["phone"] == "79991112233"
    assert patched["needs_profile"] is False

    # Повторный вход существующего аккаунта обновляет TG-поля и сохраняет профиль
    init_data_updated = _build_init_data(
        user={"id": 5_000_000_123, "username": "maria_new", "first_name": "Маша"}
    )
    res_reauth = client.post("/api/client/auth/telegram", json={"init_data": init_data_updated})
    assert res_reauth.status_code == 200
    reauth_data = res_reauth.json()
    assert reauth_data["id"] == profile["id"]
    assert reauth_data["telegram_username"] == "maria_new"
    assert reauth_data["first_name"] == "Маша"
    assert reauth_data["name"] == "Мария Петрова"
    assert reauth_data["phone"] == "79991112233"
    assert reauth_data["needs_profile"] is False

    # Выход клиента
    assert client.post("/api/client/auth/logout").status_code == 200
    client.cookies.clear()
    assert client.get("/api/client/me").status_code == 401

    # Мастерская кука не пускает в клиентский роут
    _login(client, test_user)
    assert client.get("/api/client/me").status_code == 401
    assert client.get("/api/appointments").status_code == 200


def test_available_slots_calculation():
    import asyncio

    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    target_date = date.today() + timedelta(days=5)

    async def _run():
        async with async_test_session_maker() as session:
            session.add(
                Setting(
                    id=1,
                    business_name="Студия",
                    timezone="Europe/Moscow",
                    slot_step_minutes=30,
                )
            )
            svc1 = Service(name="Маникюр", price=1500, duration_minutes=60, is_active=True)
            svc2 = Service(name="Покрытие", price=1000, duration_minutes=30, is_active=True)
            svc_inactive = Service(name="Архив", price=500, duration_minutes=30, is_active=False)
            session.add_all([svc1, svc2, svc_inactive])
            client_obj = Client(name="Ольга", phone="79990000001")
            tg = TelegramAccount(telegram_user_id=777, name="Ольга", phone="79990000001")
            session.add_all([client_obj, tg])
            await session.flush()

            # Два смежных окна образуют 10:00-16:00
            session.add_all(
                [
                    WorkWindow(
                        date=target_date,
                        start_time=datetime(2026, 1, 1, 10, 0).time(),
                        end_time=datetime(2026, 1, 1, 13, 0).time(),
                    ),
                    WorkWindow(
                        date=target_date,
                        start_time=datetime(2026, 1, 1, 13, 0).time(),
                        end_time=datetime(2026, 1, 1, 16, 0).time(),
                    ),
                ]
            )

            # Занято записью scheduled: 11:00-12:30
            session.add(
                Appointment(
                    client_id=client_obj.id,
                    starts_at=datetime(
                        target_date.year, target_date.month, target_date.day, 11, 0, tzinfo=tz
                    ).astimezone(timezone.utc),
                    ends_at=datetime(
                        target_date.year, target_date.month, target_date.day, 12, 30, tzinfo=tz
                    ).astimezone(timezone.utc),
                    status=AppointmentStatus.SCHEDULED,
                    source=AppointmentSource.MANUAL,
                    list_price=1500,
                    final_price=1500,
                )
            )
            # Отменённая запись не должна блокировать слот (12:30-13:00)
            session.add(
                Appointment(
                    client_id=client_obj.id,
                    starts_at=datetime(
                        target_date.year, target_date.month, target_date.day, 12, 30, tzinfo=tz
                    ).astimezone(timezone.utc),
                    ends_at=datetime(
                        target_date.year, target_date.month, target_date.day, 13, 0, tzinfo=tz
                    ).astimezone(timezone.utc),
                    status=AppointmentStatus.CANCELLED,
                    source=AppointmentSource.MANUAL,
                    list_price=500,
                    final_price=500,
                )
            )
            # Pending-заявка блокирует 14:00-15:00
            session.add(
                BookingRequest(
                    telegram_account_id=tg.id,
                    starts_at=datetime(
                        target_date.year, target_date.month, target_date.day, 14, 0, tzinfo=tz
                    ).astimezone(timezone.utc),
                    ends_at=datetime(
                        target_date.year, target_date.month, target_date.day, 15, 0, tzinfo=tz
                    ).astimezone(timezone.utc),
                    status=BookingRequestStatus.PENDING,
                    client_name="Ольга",
                    client_phone="79990000001",
                    list_price=1500,
                )
            )
            await session.commit()

            # Услуга 90 мин: свободные отрезки 10:00-11:00 (не влазит),
            # 12:30-14:00 (влазит только 12:30), 15:00-16:00 (не влазит)
            now_before = datetime(
                target_date.year, target_date.month, target_date.day, 8, 0, tzinfo=tz
            ).astimezone(timezone.utc) - timedelta(days=1)
            res = await get_available_slots(
                session,
                service_ids=[svc1.id, svc2.id],
                date_from=target_date,
                date_to=target_date,
                now_utc=now_before,
            )
            assert res["total_duration_minutes"] == 90
            assert res["total_price"] == 2500
            assert len(res["days"]) == 1
            assert [s["local_start_time"].strftime("%H:%M") for s in res["days"][0]["slots"]] == [
                "12:30"
            ]

            # День в день (даже до начала слота 12:30) слоты не предлагаются
            now_same_day = datetime(
                target_date.year, target_date.month, target_date.day, 8, 0, tzinfo=tz
            ).astimezone(timezone.utc)
            res_same_day = await get_available_slots(
                session,
                service_ids=[svc1.id, svc2.id],
                date_from=target_date,
                date_to=target_date,
                now_utc=now_same_day,
            )
            assert res_same_day["days"] == []

            with pytest.raises(ValueError):
                await get_available_slots(
                    session,
                    service_ids=[svc_inactive.id],
                    date_from=target_date,
                    date_to=target_date,
                )

    asyncio.run(_run())


def test_booking_request_flow_limits_and_cancel(client: TestClient):
    import asyncio

    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    target_date = date.today() + timedelta(days=7)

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
            svc = Service(name="Комплекс", price=2200, duration_minutes=60, is_active=True)
            session.add(svc)
            session.add(
                WorkWindow(
                    date=target_date,
                    start_time=datetime(2026, 1, 1, 10, 0).time(),
                    end_time=datetime(2026, 1, 1, 18, 0).time(),
                )
            )
            tg1 = TelegramAccount(
                telegram_user_id=1001, name="Елена", phone="79991000001"
            )
            tg2 = TelegramAccount(
                telegram_user_id=1002, name="Светлана", phone="79991000002"
            )
            session.add_all([tg1, tg2])
            await session.commit()
            return svc.id, tg1.id, tg2.id

    svc_id, tg1_id, tg2_id = asyncio.run(_seed())

    slot_10 = datetime(
        target_date.year, target_date.month, target_date.day, 10, 0, tzinfo=tz
    ).astimezone(timezone.utc)
    slot_12 = datetime(
        target_date.year, target_date.month, target_date.day, 12, 0, tzinfo=tz
    ).astimezone(timezone.utc)
    slot_14 = datetime(
        target_date.year, target_date.month, target_date.day, 14, 0, tzinfo=tz
    ).astimezone(timezone.utc)

    _client_login(client, tg1_id)
    res1 = client.post(
        "/api/client/booking-requests",
        json={"service_ids": [svc_id], "starts_at": slot_10.isoformat(), "note": "Френч"},
    )
    assert res1.status_code == 201
    req1 = res1.json()
    assert req1["status"] == "pending"
    assert req1["final_price"] == 2200
    assert req1["client_note"] == "Френч"
    assert req1["can_cancel"] is True

    # Второй клиент не может занять тот же слот
    client.cookies.clear()
    _client_login(client, tg2_id)
    res_conflict = client.post(
        "/api/client/booking-requests",
        json={"service_ids": [svc_id], "starts_at": slot_10.isoformat()},
    )
    assert res_conflict.status_code == 409

    # Второй клиент не может отменить чужую заявку
    res_other_cancel = client.post(f"/api/client/booking-requests/{req1['id']}/cancel")
    assert res_other_cancel.status_code == 404

    # Первый клиент создаёт 2-ю заявку (лимит = 2) и получает 409 на 3-ю
    client.cookies.clear()
    _client_login(client, tg1_id)
    res2 = client.post(
        "/api/client/booking-requests",
        json={"service_ids": [svc_id], "starts_at": slot_12.isoformat()},
    )
    assert res2.status_code == 201
    res3 = client.post(
        "/api/client/booking-requests",
        json={"service_ids": [svc_id], "starts_at": slot_14.isoformat()},
    )
    assert res3.status_code == 409
    assert res3.json()["detail"]["code"] == "too_many_pending_requests"

    # Отмена первой заявки освобождает слот
    res_cancel = client.post(f"/api/client/booking-requests/{req1['id']}/cancel")
    assert res_cancel.status_code == 200
    assert res_cancel.json()["status"] == "cancelled"

    client.cookies.clear()
    _client_login(client, tg2_id)
    res_slots = client.get(
        "/api/client/slots",
        params={
            "service_ids": [svc_id],
            "date_from": target_date.isoformat(),
            "date_to": target_date.isoformat(),
        },
    )
    assert res_slots.status_code == 200
    times = [s["local_start_time"][:5] for s in res_slots.json()["days"][0]["slots"]]
    assert "10:00" in times

    async def _check_notifications():
        async with async_test_session_maker() as session:
            result = await session.execute(select(MasterNotification))
            items = list(result.scalars().all())
            assert len(items) == 2
            assert all(n.type == MasterNotificationType.BOOKING_REQUEST_CREATED for n in items)
            assert all("Елена" in n.title for n in items)

    asyncio.run(_check_notifications())


def test_bookings_list_privacy_no_dup_and_appointment_cancel(client: TestClient):
    import asyncio

    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    future_date = date.today() + timedelta(days=10)
    past_date = date.today() - timedelta(days=5)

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
            svc = Service(name="Педикюр", price=2500, duration_minutes=60, is_active=True)
            db_client = Client(name="Дарья", phone="79995556677")
            session.add_all([svc, db_client])
            await session.flush()

            tg = TelegramAccount(
                telegram_user_id=2002,
                name="Дарья",
                phone="79995556677",
                client_id=db_client.id,
            )
            session.add(tg)
            await session.flush()

            # Ручная запись мастера с приватной заметкой
            manual_appt = Appointment(
                client_id=db_client.id,
                starts_at=datetime(
                    future_date.year, future_date.month, future_date.day, 15, 0, tzinfo=tz
                ).astimezone(timezone.utc),
                ends_at=datetime(
                    future_date.year, future_date.month, future_date.day, 16, 0, tzinfo=tz
                ).astimezone(timezone.utc),
                status=AppointmentStatus.SCHEDULED,
                source=AppointmentSource.MANUAL,
                note="СЕКРЕТНАЯ ЗАМЕТКА МАСТЕРА",
                list_price=2500,
                final_price=2500,
            )
            # Одобренная онлайн-запись из заявки
            approved_appt = Appointment(
                client_id=db_client.id,
                starts_at=datetime(
                    past_date.year, past_date.month, past_date.day, 12, 0, tzinfo=tz
                ).astimezone(timezone.utc),
                ends_at=datetime(
                    past_date.year, past_date.month, past_date.day, 13, 0, tzinfo=tz
                ).astimezone(timezone.utc),
                status=AppointmentStatus.COMPLETED,
                source=AppointmentSource.ONLINE,
                note="ЕЩЁ ОДНА ЗАМЕТКА МАСТЕРА",
                list_price=2500,
                final_price=2300,
                price_overridden=True,
            )
            session.add_all([manual_appt, approved_appt])
            await session.flush()

            session.add_all(
                [
                    AppointmentService(
                        appointment_id=manual_appt.id,
                        service_id=svc.id,
                        name_snapshot=svc.name,
                        price_snapshot=svc.price,
                        duration_snapshot=svc.duration_minutes,
                        position=0,
                    ),
                    AppointmentService(
                        appointment_id=approved_appt.id,
                        service_id=svc.id,
                        name_snapshot=svc.name,
                        price_snapshot=svc.price,
                        duration_snapshot=svc.duration_minutes,
                        position=0,
                    ),
                    BookingRequest(
                        telegram_account_id=tg.id,
                        starts_at=approved_appt.starts_at,
                        ends_at=approved_appt.ends_at,
                        status=BookingRequestStatus.APPROVED,
                        client_name="Дарья",
                        client_phone="79995556677",
                        note="Комментарий клиента",
                        list_price=2500,
                        appointment_id=approved_appt.id,
                    ),
                    BookingRequest(
                        telegram_account_id=tg.id,
                        starts_at=datetime(
                            past_date.year, past_date.month, past_date.day, 10, 0, tzinfo=tz
                        ).astimezone(timezone.utc),
                        ends_at=datetime(
                            past_date.year, past_date.month, past_date.day, 11, 0, tzinfo=tz
                        ).astimezone(timezone.utc),
                        status=BookingRequestStatus.REJECTED,
                        client_name="Дарья",
                        client_phone="79995556677",
                        rejection_reason="Окно уже занято",
                        list_price=2500,
                    ),
                ]
            )
            await session.commit()
            return tg.id, manual_appt.id, approved_appt.id

    tg_id, manual_appt_id, past_appt_id = asyncio.run(_seed())
    _client_login(client, tg_id)

    res = client.get("/api/client/bookings")
    assert res.status_code == 200
    body_text = res.text
    assert "СЕКРЕТНАЯ ЗАМЕТКА МАСТЕРА" not in body_text
    assert "ЕЩЁ ОДНА ЗАМЕТКА МАСТЕРА" not in body_text

    data = res.json()
    assert len(data["upcoming"]) == 1
    assert data["upcoming"][0]["kind"] == "appointment"
    assert data["upcoming"][0]["id"] == manual_appt_id
    assert data["upcoming"][0]["client_note"] is None
    assert data["upcoming"][0]["can_cancel"] is True

    # В past: 1 completed appointment (approved request не дублируется!) + 1 rejected request
    assert len(data["past"]) == 2
    past_appts = [item for item in data["past"] if item["kind"] == "appointment"]
    past_reqs = [item for item in data["past"] if item["kind"] == "request"]
    assert len(past_appts) == 1
    assert past_appts[0]["client_note"] == "Комментарий клиента"
    assert past_appts[0]["final_price"] == 2300
    assert len(past_reqs) == 1
    assert past_reqs[0]["status"] == "rejected"
    assert past_reqs[0]["rejection_reason"] == "Окно уже занято"

    # Нельзя отменить прошедшую запись
    assert client.post(f"/api/client/appointments/{past_appt_id}/cancel").status_code == 409

    # Отмена будущей записи создаёт MasterNotification
    res_cancel = client.post(f"/api/client/appointments/{manual_appt_id}/cancel")
    assert res_cancel.status_code == 200
    assert res_cancel.json()["status"] == "cancelled"
    assert "СЕКРЕТНАЯ ЗАМЕТКА МАСТЕРА" not in res_cancel.text

    async def _check_cancel_notification():
        async with async_test_session_maker() as session:
            result = await session.execute(select(MasterNotification))
            items = list(result.scalars().all())
            assert len(items) == 1
            assert items[0].type == MasterNotificationType.APPOINTMENT_CANCELLED_BY_CLIENT
            assert items[0].appointment_id == manual_appt_id
            assert "Дарья" in items[0].title

    asyncio.run(_check_cancel_notification())


def test_client_portal_input_limits_and_non_ascii_init_data(client: TestClient):
    import asyncio

    from app.core.telegram_auth import TelegramAuthError, verify_telegram_init_data

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(Setting(id=1, business_name="Студия", timezone="Europe/Moscow"))
            tg = TelegramAccount(
                telegram_user_id=2002,
                name="Тест",
                phone="79992000002",
            )
            session.add(tg)
            await session.commit()
            return tg.id

    tg_id = asyncio.run(_seed())

    # Не-ASCII hash в initData -> TelegramAuthError (без TypeError)
    with pytest.raises(TelegramAuthError):
        verify_telegram_init_data(
            "auth_date=1700000000&user=%7B%22id%22%3A1%7D&hash=%D1%82%D0%B5%D1%81%D1%82",
            "123:TOKEN",
            86400,
        )

    # Слишком длинный init_data -> 422
    res_long_init = client.post(
        "/api/client/auth/telegram",
        json={"init_data": "a" * 8193},
    )
    assert res_long_init.status_code == 422

    _client_login(client, tg_id)

    # Больше 50 service_ids в GET /api/client/slots -> 422
    many_ids = [("service_ids", str(i)) for i in range(1, 52)]
    today_iso = date.today().isoformat()
    res_slots = client.get(
        "/api/client/slots",
        params=many_ids + [("date_from", today_iso), ("date_to", today_iso)],
    )
    assert res_slots.status_code == 422

    # Больше 50 service_ids в POST /api/client/booking-requests -> 422
    future_iso = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    res_req_many = client.post(
        "/api/client/booking-requests",
        json={"service_ids": list(range(1, 52)), "starts_at": future_iso},
    )
    assert res_req_many.status_code == 422

    # Заявка дальше +90 дней -> 422
    far_future_iso = (datetime.now(timezone.utc) + timedelta(days=95)).isoformat()
    res_req_far = client.post(
        "/api/client/booking-requests",
        json={"service_ids": [1], "starts_at": far_future_iso},
    )
    assert res_req_far.status_code == 422


def test_booking_request_in_second_work_window_after_break(client: TestClient):
    """Регрессия: слот из второго рабочего окна (после перерыва) должен приниматься."""
    import asyncio

    target_date = date.today() + timedelta(days=6)

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(
                Setting(
                    id=1,
                    business_name="Студия",
                    timezone="Asia/Yekaterinburg",
                    slot_step_minutes=30,
                )
            )
            svc = Service(name="Маникюр", price=1800, duration_minutes=60, is_active=True)
            session.add(svc)
            session.add_all(
                [
                    WorkWindow(
                        date=target_date,
                        start_time=datetime(2026, 1, 1, 9, 30).time(),
                        end_time=datetime(2026, 1, 1, 13, 30).time(),
                    ),
                    WorkWindow(
                        date=target_date,
                        start_time=datetime(2026, 1, 1, 14, 30).time(),
                        end_time=datetime(2026, 1, 1, 19, 0).time(),
                    ),
                ]
            )
            tg = TelegramAccount(
                telegram_user_id=3003,
                name="Анна",
                phone="79993000003",
            )
            session.add(tg)
            await session.commit()
            return svc.id, tg.id

    svc_id, tg_id = asyncio.run(_seed())
    _client_login(client, tg_id)

    slots_res = client.get(
        "/api/client/slots",
        params={
            "service_ids": svc_id,
            "date_from": target_date.isoformat(),
            "date_to": target_date.isoformat(),
        },
    )
    assert slots_res.status_code == 200
    day_slots = slots_res.json()["days"][0]["slots"]

    # Берём слот из второго окна (после обеда 13:30–14:30) — 14:30
    afternoon_slot = next(s for s in day_slots if s["local_start_time"].startswith("14:30"))
    req_res = client.post(
        "/api/client/booking-requests",
        json={"service_ids": [svc_id], "starts_at": afternoon_slot["starts_at"]},
    )
    assert req_res.status_code == 201
    assert req_res.json()["local_start_time"].startswith("14:30")


def test_available_slots_use_two_hour_step_from_free_intervals():
    """Слоты Mini App идут с шагом 2 ч от начала каждого свободного отрезка."""
    import asyncio

    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    target_date_busy = date.today() + timedelta(days=10)
    target_date_split = date.today() + timedelta(days=11)

    async def _run():
        async with async_test_session_maker() as session:
            # Настройка мастера 15 мин не должна влиять на шаг слотов Mini App
            session.add(
                Setting(
                    id=1,
                    business_name="",
                    timezone="Europe/Moscow",
                    slot_step_minutes=15,
                )
            )
            svc_2h30 = Service(name="Маникюр", price=2500, duration_minutes=150, is_active=True)
            svc_30m = Service(name="Ремонт", price=500, duration_minutes=30, is_active=True)
            svc_3h30 = Service(name="Наращивание", price=4500, duration_minutes=210, is_active=True)
            client_obj = Client(name="Анна", phone="79990001111")
            session.add_all([svc_2h30, svc_30m, svc_3h30, client_obj])
            await session.flush()

            # Вариант 1: одно окно 10:00–20:30 и два занятых перерыва 13:00–14:00, 17:00–17:30
            session.add(
                WorkWindow(
                    date=target_date_busy,
                    start_time=datetime(2026, 1, 1, 10, 0).time(),
                    end_time=datetime(2026, 1, 1, 20, 30).time(),
                )
            )
            session.add_all(
                [
                    Appointment(
                        client_id=client_obj.id,
                        starts_at=datetime(
                            target_date_busy.year,
                            target_date_busy.month,
                            target_date_busy.day,
                            13,
                            0,
                            tzinfo=tz,
                        ).astimezone(timezone.utc),
                        ends_at=datetime(
                            target_date_busy.year,
                            target_date_busy.month,
                            target_date_busy.day,
                            14,
                            0,
                            tzinfo=tz,
                        ).astimezone(timezone.utc),
                        status=AppointmentStatus.SCHEDULED,
                        source=AppointmentSource.MANUAL,
                        list_price=0,
                        final_price=0,
                    ),
                    Appointment(
                        client_id=client_obj.id,
                        starts_at=datetime(
                            target_date_busy.year,
                            target_date_busy.month,
                            target_date_busy.day,
                            17,
                            0,
                            tzinfo=tz,
                        ).astimezone(timezone.utc),
                        ends_at=datetime(
                            target_date_busy.year,
                            target_date_busy.month,
                            target_date_busy.day,
                            17,
                            30,
                            tzinfo=tz,
                        ).astimezone(timezone.utc),
                        status=AppointmentStatus.SCHEDULED,
                        source=AppointmentSource.MANUAL,
                        list_price=0,
                        final_price=0,
                    ),
                ]
            )

            # Вариант 2: три отдельных окна по 3 часа с теми же границами
            session.add_all(
                [
                    WorkWindow(
                        date=target_date_split,
                        start_time=datetime(2026, 1, 1, 10, 0).time(),
                        end_time=datetime(2026, 1, 1, 13, 0).time(),
                    ),
                    WorkWindow(
                        date=target_date_split,
                        start_time=datetime(2026, 1, 1, 14, 0).time(),
                        end_time=datetime(2026, 1, 1, 17, 0).time(),
                    ),
                    WorkWindow(
                        date=target_date_split,
                        start_time=datetime(2026, 1, 1, 17, 30).time(),
                        end_time=datetime(2026, 1, 1, 20, 30).time(),
                    ),
                ]
            )
            await session.commit()

            now_prev_day = datetime(
                target_date_busy.year,
                target_date_busy.month,
                target_date_busy.day,
                8,
                0,
                tzinfo=tz,
            ).astimezone(timezone.utc) - timedelta(days=1)

            # Услуга 2 ч 30 мин: в каждом 3-часовом отрезке только начало отрезка
            res_busy_long = await get_available_slots(
                session,
                service_ids=[svc_2h30.id],
                date_from=target_date_busy,
                date_to=target_date_busy,
                now_utc=now_prev_day,
            )
            assert [
                s["local_start_time"].strftime("%H:%M") for s in res_busy_long["days"][0]["slots"]
            ] == ["10:00", "14:00", "17:30"]

            # Услуга 30 мин: в каждом 3-часовом отрезке два слота с шагом 2 ч
            res_busy_short = await get_available_slots(
                session,
                service_ids=[svc_30m.id],
                date_from=target_date_busy,
                date_to=target_date_busy,
                now_utc=now_prev_day,
            )
            assert [
                s["local_start_time"].strftime("%H:%M") for s in res_busy_short["days"][0]["slots"]
            ] == ["10:00", "12:00", "14:00", "16:00", "17:30", "19:30"]

            res_split_long = await get_available_slots(
                session,
                service_ids=[svc_2h30.id],
                date_from=target_date_split,
                date_to=target_date_split,
                now_utc=now_prev_day,
            )
            assert [
                s["local_start_time"].strftime("%H:%M") for s in res_split_long["days"][0]["slots"]
            ] == ["10:00", "14:00", "17:30"]

            res_split_short = await get_available_slots(
                session,
                service_ids=[svc_30m.id],
                date_from=target_date_split,
                date_to=target_date_split,
                now_utc=now_prev_day,
            )
            assert [
                s["local_start_time"].strftime("%H:%M") for s in res_split_short["days"][0]["slots"]
            ] == ["10:00", "12:00", "14:00", "16:00", "17:30", "19:30"]

            # Услуга длиннее каждого 3-часового отрезка отсеивается
            res_too_long = await get_available_slots(
                session,
                service_ids=[svc_3h30.id],
                date_from=target_date_split,
                date_to=target_date_split,
                now_utc=now_prev_day,
            )
            assert res_too_long["days"] == []

    asyncio.run(_run())


def test_same_day_booking_is_rejected_in_slots_and_request(client: TestClient):
    """Запись день в день запрещена в часовом поясе мастера; на завтра — разрешена."""
    import asyncio

    tz = zoneinfo.ZoneInfo("Asia/Yekaterinburg")
    now_local = datetime.now(tz)
    master_today = now_local.date()
    master_tomorrow = master_today + timedelta(days=1)

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(
                Setting(
                    id=1,
                    business_name="",
                    timezone="Asia/Yekaterinburg",
                    slot_step_minutes=15,
                )
            )
            svc = Service(name="Маникюр", price=2000, duration_minutes=60, is_active=True)
            tg = TelegramAccount(
                telegram_user_id=4004,
                name="Екатерина",
                phone="79994000004",
            )
            session.add_all([svc, tg])
            session.add_all(
                [
                    WorkWindow(
                        date=master_today,
                        start_time=datetime(2026, 1, 1, 0, 0).time(),
                        end_time=datetime(2026, 1, 1, 23, 59).time(),
                    ),
                    WorkWindow(
                        date=master_tomorrow,
                        start_time=datetime(2026, 1, 1, 10, 0).time(),
                        end_time=datetime(2026, 1, 1, 16, 0).time(),
                    ),
                ]
            )
            await session.commit()
            return svc.id, tg.id

    svc_id, tg_id = asyncio.run(_seed())
    _client_login(client, tg_id)

    # Слоты на сегодня не возвращаются, на завтра — возвращаются с шагом 2 ч
    slots_res = client.get(
        "/api/client/slots",
        params={
            "service_ids": svc_id,
            "date_from": master_today.isoformat(),
            "date_to": master_tomorrow.isoformat(),
        },
    )
    assert slots_res.status_code == 200
    days = slots_res.json()["days"]
    assert len(days) == 1
    assert days[0]["date"] == master_tomorrow.isoformat()
    assert [s["local_start_time"][:5] for s in days[0]["slots"]] == ["10:00", "12:00", "14:00"]

    # Попытка создать заявку на будущее время сегодня (23:30) отклоняется с 422
    same_day_future = datetime(
        master_today.year,
        master_today.month,
        master_today.day,
        23,
        30,
        tzinfo=tz,
    ).astimezone(timezone.utc)
    if same_day_future > datetime.now(timezone.utc):
        res_today = client.post(
            "/api/client/booking-requests",
            json={"service_ids": [svc_id], "starts_at": same_day_future.isoformat()},
        )
        assert res_today.status_code == 422

    # Заявка на завтра создаётся успешно
    res_tomorrow = client.post(
        "/api/client/booking-requests",
        json={"service_ids": [svc_id], "starts_at": days[0]["slots"][0]["starts_at"]},
    )
    assert res_tomorrow.status_code == 201


def test_allow_multiple_services_validation_and_grouping(client: TestClient, test_user):
    """Проверка флага allow_multiple на API услуг, слотов, заявок и группировки push-текста."""
    import asyncio

    from app.services.slots import format_grouped_service_names

    assert (
        format_grouped_service_names(["Ремонт 1 ногтя", "Маникюр", "Ремонт 1 ногтя"])
        == "Ремонт 1 ногтя × 2, Маникюр"
    )

    _login(client, test_user)
    svc_single = client.post(
        "/api/services",
        json={"name": "Маникюр", "price": 2000, "duration_minutes": 90},
    )
    assert svc_single.status_code == 201
    assert svc_single.json()["allow_multiple"] is False

    svc_multi = client.post(
        "/api/services",
        json={
            "name": "Ремонт 1 ногтя",
            "price": 200,
            "duration_minutes": 10,
            "allow_multiple": True,
        },
    )
    assert svc_multi.status_code == 201
    assert svc_multi.json()["allow_multiple"] is True

    single_id = svc_single.json()["id"]
    multi_id = svc_multi.json()["id"]

    # Переключение тумблера через PATCH
    patched = client.patch(f"/api/services/{multi_id}", json={"allow_multiple": False})
    assert patched.status_code == 200
    assert patched.json()["allow_multiple"] is False
    patched_back = client.patch(f"/api/services/{multi_id}", json={"allow_multiple": True})
    assert patched_back.status_code == 200
    assert patched_back.json()["allow_multiple"] is True

    target_date = date.today() + timedelta(days=3)

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(
                Setting(
                    id=1,
                    business_name="",
                    timezone="Europe/Moscow",
                    slot_step_minutes=15,
                )
            )
            session.add(
                WorkWindow(
                    date=target_date,
                    start_time=datetime(2026, 1, 1, 10, 0).time(),
                    end_time=datetime(2026, 1, 1, 18, 0).time(),
                )
            )
            tg = TelegramAccount(
                telegram_user_id=5005,
                name="Марина",
                phone="79995000005",
            )
            session.add(tg)
            await session.commit()
            return tg.id

    tg_id = asyncio.run(_seed())
    client.cookies.clear()
    _client_login(client, tg_id)

    # Клиентский список услуг отдаёт allow_multiple
    services_res = client.get("/api/client/services")
    assert services_res.status_code == 200
    by_id = {s["id"]: s for s in services_res.json()}
    assert by_id[single_id]["allow_multiple"] is False
    assert by_id[multi_id]["allow_multiple"] is True

    # Услуга без allow_multiple: дубликат -> 422
    res_dup_forbidden = client.get(
        "/api/client/slots",
        params={
            "service_ids": [single_id, single_id],
            "date_from": target_date.isoformat(),
            "date_to": target_date.isoformat(),
        },
    )
    assert res_dup_forbidden.status_code == 422

    # Услуга с allow_multiple: больше 10 шт. -> 422
    res_too_many = client.get(
        "/api/client/slots",
        params={
            "service_ids": [multi_id] * 11,
            "date_from": target_date.isoformat(),
            "date_to": target_date.isoformat(),
        },
    )
    assert res_too_many.status_code == 422

    # 1 маникюр + 5 ремонтов: цена и длительность умножаются
    combo_ids = [single_id] + [multi_id] * 5
    res_slots = client.get(
        "/api/client/slots",
        params={
            "service_ids": combo_ids,
            "date_from": target_date.isoformat(),
            "date_to": target_date.isoformat(),
        },
    )
    assert res_slots.status_code == 200
    slots_payload = res_slots.json()
    assert slots_payload["total_price"] == 2000 + 5 * 200
    assert slots_payload["total_duration_minutes"] == 90 + 5 * 10

    first_slot = slots_payload["days"][0]["slots"][0]
    res_create = client.post(
        "/api/client/booking-requests",
        json={"service_ids": combo_ids, "starts_at": first_slot["starts_at"]},
    )
    assert res_create.status_code == 201
    assert res_create.json()["final_price"] == 3000
    assert res_create.json()["total_duration_minutes"] == 140

    async def _check_notif():
        async with async_test_session_maker() as session:
            notif = (await session.execute(select(MasterNotification))).scalar_one()
            assert "Ремонт 1 ногтя × 5" in notif.body
            assert "Маникюр" in notif.body

    asyncio.run(_check_notif())
