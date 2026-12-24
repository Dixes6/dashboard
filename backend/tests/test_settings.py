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

    # Запрещённые схемы и домены -> 422
    for bad_tg in (
        "http://t.me/valid_master",
        "https://evil.example/valid_master",
        "javascript:alert(1)",
    ):
        assert client.put("/api/settings", json={"master_telegram": bad_tg}).status_code == 422

    for bad_wa in (
        "http://wa.me/79990001122",
        "https://evil.example/79990001122",
        "javascript:alert(1)",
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


