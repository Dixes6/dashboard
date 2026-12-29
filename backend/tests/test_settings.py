from fastapi.testclient import TestClient

from tests.conftest import _login as _login_as_owner


def test_settings_require_auth(client: TestClient):
    client.cookies.clear()
    res = client.get("/api/settings")
    assert res.status_code == 401


def test_settings_auto_created_on_first_get(client: TestClient, test_user):
    _login_as_owner(client, test_user)

    res = client.get("/api/settings")
    assert res.status_code == 200
    data = res.json()
    assert data["business_name"] == ""
    assert data["timezone"] == "Europe/Moscow"
    assert data["slot_step_minutes"] == 15


def test_update_settings_success(client: TestClient, test_user):
    _login_as_owner(client, test_user)

    # Обновляем все поля
    update_res = client.put(
        "/api/settings",
        json={
            "business_name": "Эстетика Nails",
            "timezone": "Asia/Yekaterinburg",
            "slot_step_minutes": 30,
        },
    )
    assert update_res.status_code == 200
    data = update_res.json()
    assert data["business_name"] == "Эстетика Nails"
    assert data["timezone"] == "Asia/Yekaterinburg"
    assert data["slot_step_minutes"] == 30

    # Проверяем последующий GET
    get_res = client.get("/api/settings")
    assert get_res.status_code == 200
    assert get_res.json() == data


def test_timezone_validation_invalid_tz(client: TestClient, test_user):
    _login_as_owner(client, test_user)

    res = client.put(
        "/api/settings",
        json={"timezone": "Mars/Base_Alpha"},
    )
    assert res.status_code == 422


def test_slot_step_minutes_validation(client: TestClient, test_user):
    _login_as_owner(client, test_user)

    # Недопустимый шаг (например, 25 или 45)
    invalid_res = client.put(
        "/api/settings",
        json={"slot_step_minutes": 25},
    )
    assert invalid_res.status_code == 422

    # Допустимые шаги: 5, 10, 15, 20, 30, 60
    for valid_step in (5, 10, 15, 20, 30, 60):
        ok_res = client.put(
            "/api/settings",
            json={"slot_step_minutes": valid_step},
        )
        assert ok_res.status_code == 200
        assert ok_res.json()["slot_step_minutes"] == valid_step


def test_settings_singleton_constraint(client: TestClient, test_user):
    import psycopg
    import pytest

    from tests.conftest import sync_test_url

    _login_as_owner(client, test_user)

    # First get creates/ensures id = 1 exists
    res = client.get("/api/settings")
    assert res.status_code == 200

    # Attempting to insert a row with id != 1 must violate CHECK (id = 1)
    with psycopg.connect(sync_test_url) as conn:
        with conn.cursor() as cur:
            with pytest.raises(psycopg.errors.CheckViolation):
                cur.execute(
                    "INSERT INTO settings (id, business_name, timezone, slot_step_minutes) "
                    "VALUES (2, 'Other', 'UTC', 15)"
                )


def test_master_contact_url_allowlist(client: TestClient, test_user):
    _login_as_owner(client, test_user)

    # Разрешённые короткие значения и HTTPS-ссылки
    ok_res = client.put(
        "/api/settings",
        json={
            "master_telegram": "@valid_master",
            "master_whatsapp": "+79990001122",
        },
    )
    assert ok_res.status_code == 200

    ok_urls = client.put(
        "/api/settings",
        json={
            "master_telegram": "https://t.me/valid_master",
            "master_whatsapp": "https://wa.me/79990001122",
            "master_max": "https://max.ru/u/valid_master",
        },
    )
    assert ok_urls.status_code == 200
    assert ok_urls.json()["master_max"] == "https://max.ru/u/valid_master"

    ok_www_max = client.put(
        "/api/settings",
        json={"master_max": "https://www.max.ru/u/valid_master"},
    )
    assert ok_www_max.status_code == 200

    # Запрещённые схемы, домены и невалидные username/номера -> 422
    for bad_tg in (
        "http://t.me/valid_master",
        "https://evil.example/valid_master",
        "javascript:alert(1)",
        "привет",
        "@ab",
        "12345",
        "foo bar",
    ):
        assert client.put("/api/settings", json={"master_telegram": bad_tg}).status_code == 422

    for bad_wa in (
        "http://wa.me/79990001122",
        "https://evil.example/79990001122",
        "javascript:alert(1)",
        "привет",
        "123",
        "abc 79990001122",
        "+7 999",
    ):
        assert client.put("/api/settings", json={"master_whatsapp": bad_wa}).status_code == 422

    for bad_max in (
        "http://max.ru/u/valid_master",
        "https://evil.example/u/valid_master",
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "max.ru/u/valid_master",
    ):
        assert client.put("/api/settings", json={"master_max": bad_max}).status_code == 422

    # Пустая строка очищает master_max -> None
    clear_max = client.put("/api/settings", json={"master_max": "   "})
    assert clear_max.status_code == 200
    assert clear_max.json()["master_max"] is None


def test_timezone_change_preserves_wall_clock_time(client: TestClient, test_user):
    """Смена часового пояса сохраняет локальные дату и время записей и заявок без сдвига."""
    import asyncio
    import zoneinfo
    from datetime import date, datetime, timedelta, timezone

    from app.models.appointment import Appointment, AppointmentSource, AppointmentStatus
    from app.models.booking_request import BookingRequest, BookingRequestStatus
    from app.models.client import Client
    from app.models.setting import Setting
    from app.models.telegram_account import TelegramAccount
    from sqlalchemy import select

    from tests.conftest import async_test_session_maker

    msk = zoneinfo.ZoneInfo("Europe/Moscow")
    ekb = zoneinfo.ZoneInfo("Asia/Yekaterinburg")
    target_date = date.today() + timedelta(days=5)
    start_msk = datetime(
        target_date.year, target_date.month, target_date.day, 10, 0, tzinfo=msk
    ).astimezone(timezone.utc)
    end_msk = datetime(
        target_date.year, target_date.month, target_date.day, 13, 0, tzinfo=msk
    ).astimezone(timezone.utc)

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
            client_obj = Client(name="Анна", phone="79990001122")
            tg = TelegramAccount(telegram_user_id=7007, name="Анна", phone="79990001122")
            session.add_all([client_obj, tg])
            await session.flush()

            appt = Appointment(
                client_id=client_obj.id,
                starts_at=start_msk,
                ends_at=end_msk,
                status=AppointmentStatus.SCHEDULED,
                source=AppointmentSource.MANUAL,
                list_price=2000,
                final_price=2000,
            )
            req = BookingRequest(
                telegram_account_id=tg.id,
                starts_at=start_msk,
                ends_at=end_msk,
                status=BookingRequestStatus.PENDING,
                client_name="Анна",
                client_phone="79990001122",
                list_price=2000,
            )
            session.add_all([appt, req])
            await session.commit()
            return appt.id, req.id, appt.created_at, req.created_at

    appt_id, req_id, appt_created_at, req_created_at = asyncio.run(_seed())
    _login_as_owner(client, test_user)

    res = client.put("/api/settings", json={"timezone": "Asia/Yekaterinburg"})
    assert res.status_code == 200
    assert res.json()["timezone"] == "Asia/Yekaterinburg"

    async def _load():
        async with async_test_session_maker() as session:
            appt = (
                await session.execute(select(Appointment).where(Appointment.id == appt_id))
            ).scalar_one()
            req = (
                await session.execute(select(BookingRequest).where(BookingRequest.id == req_id))
            ).scalar_one()
            return appt, req

    appt_after, req_after = asyncio.run(_load())
    expected_start_ekb = datetime(
        target_date.year, target_date.month, target_date.day, 10, 0, tzinfo=ekb
    ).astimezone(timezone.utc)
    expected_end_ekb = datetime(
        target_date.year, target_date.month, target_date.day, 13, 0, tzinfo=ekb
    ).astimezone(timezone.utc)

    # Локальные дата и время остались 10:00–13:00 (UTC сдвинулся с +03 на +05)
    assert appt_after.starts_at == expected_start_ekb
    assert appt_after.ends_at == expected_end_ekb
    assert req_after.starts_at == expected_start_ekb
    assert req_after.ends_at == expected_end_ekb
    # Технические created_at не сдвигались
    assert appt_after.created_at == appt_created_at
    assert req_after.created_at == req_created_at

    # Проверка через API записи: локальная дата и время без сдвига
    appt_api = client.get(f"/api/appointments/{appt_id}")
    assert appt_api.status_code == 200
    assert appt_api.json()["local_date"] == target_date.isoformat()
    assert appt_api.json()["local_start_time"].startswith("10:00")
    assert appt_api.json()["local_end_time"].startswith("13:00")

    # Повторный PUT с тем же часовым поясом ничего не меняет
    res_same = client.put("/api/settings", json={"timezone": "Asia/Yekaterinburg"})
    assert res_same.status_code == 200
    appt_same, req_same = asyncio.run(_load())
    assert appt_same.starts_at == expected_start_ekb
    assert req_same.starts_at == expected_start_ekb

    # Обратная смена Екб -> Москва снова сохраняет 10:00–13:00
    res_back = client.put("/api/settings", json={"timezone": "Europe/Moscow"})
    assert res_back.status_code == 200
    appt_back, req_back = asyncio.run(_load())
    assert appt_back.starts_at == start_msk
    assert appt_back.ends_at == end_msk
    assert req_back.starts_at == start_msk
    assert req_back.ends_at == end_msk


