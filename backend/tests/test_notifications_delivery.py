import asyncio
import json
import zoneinfo
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from app.core.config import settings
from app.core.security import create_client_access_token
from app.models.appointment import Appointment, AppointmentSource, AppointmentStatus
from app.models.appointment_service import AppointmentService
from app.models.booking_request import BookingRequest, BookingRequestStatus
from app.models.booking_request_service import BookingRequestService
from app.models.client import Client
from app.models.push_subscription import PushSubscription
from app.models.service import Service
from app.models.setting import Setting
from app.models.telegram_account import TelegramAccount
from app.models.work_window import WorkWindow
from app.services import telegram_bot, web_push
from fastapi.testclient import TestClient
from pywebpush import WebPushException
from sqlalchemy import select

from tests.conftest import _login, async_test_session_maker


def _client_login(client: TestClient, account_id: int) -> None:
    token = create_client_access_token(account_id)
    client.cookies.set(settings.CLIENT_COOKIE_NAME, token)


def _mock_httpx_post(
    monkeypatch: pytest.MonkeyPatch,
    calls: list[dict[str, Any]],
    *,
    status: int | Exception = 200,
    body: dict[str, Any] | None = None,
):
    class DummyAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url: str, json: dict[str, Any] | None = None):
            calls.append({"url": url, "json": json})
            if isinstance(status, Exception):
                raise status
            if body is not None:
                return httpx.Response(status_code=status, json=body)
            return httpx.Response(
                status_code=status,
                json={"ok": status < 400},
            )

    monkeypatch.setattr(telegram_bot.httpx, "AsyncClient", DummyAsyncClient)


def test_telegram_webhook_security_and_start_command(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
):
    calls: list[dict[str, Any]] = []
    _mock_httpx_post(monkeypatch, calls, status=200)

    # Без настроенного секрета -> 503
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "")
    res_503 = client.post("/api/telegram/webhook", json={"message": {"text": "/start"}})
    assert res_503.status_code == 503

    # Неверный секрет -> 403
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "super-secret")
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "123:TOKEN")
    res_403 = client.post(
        "/api/telegram/webhook",
        headers={"X-Telegram-Bot-Api-Secret-Token": "wrong-secret"},
        json={"message": {"text": "/start", "chat": {"id": 42}}},
    )
    assert res_403.status_code == 403
    assert calls == []

    # Валидный /start с MINI_APP_URL -> inline-кнопка web_app
    monkeypatch.setattr(settings, "MINI_APP_URL", "https://example.com/miniapp")
    res_ok = client.post(
        "/api/telegram/webhook",
        headers={"X-Telegram-Bot-Api-Secret-Token": "super-secret"},
        json={"message": {"text": "/start", "chat": {"id": 42}}},
    )
    assert res_ok.status_code == 200
    assert res_ok.json() == {"ok": True}
    assert len(calls) == 1
    sent_payload = calls[0]["json"]
    assert sent_payload["chat_id"] == 42
    btn = sent_payload["reply_markup"]["inline_keyboard"][0][0]
    assert btn["web_app"]["url"] == "https://example.com/miniapp"

    # Без MINI_APP_URL -> без reply_markup
    calls.clear()
    monkeypatch.setattr(settings, "MINI_APP_URL", "")
    res_no_btn = client.post(
        "/api/telegram/webhook",
        headers={"X-Telegram-Bot-Api-Secret-Token": "super-secret"},
        json={"message": {"text": "/start", "chat": {"id": 42}}},
    )
    assert res_no_btn.status_code == 200
    assert len(calls) == 1
    assert "reply_markup" not in calls[0]["json"]


def test_approve_and_reject_notify_telegram_and_survive_errors(
    client: TestClient,
    test_user,
    monkeypatch: pytest.MonkeyPatch,
):
    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    target_date = date.today() + timedelta(days=5)
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "123:TOKEN")

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(Setting(id=1, business_name="Студия", timezone="Europe/Moscow"))
            svc = Service(name="Маникюр", price=1600, duration_minutes=60, is_active=True)
            db_client = Client(name="Юлия", phone="79991110001")
            tg = TelegramAccount(
                telegram_user_id=9_001_000_001,
                telegram_username="yulia_tg",
                name="Юлия",
                phone="79991110001",
            )
            session.add_all([svc, db_client, tg])
            await session.flush()

            dt1 = datetime(
                target_date.year, target_date.month, target_date.day, 10, 0, tzinfo=tz
            ).astimezone(timezone.utc)
            dt2 = dt1 + timedelta(hours=2)

            req1 = BookingRequest(
                telegram_account_id=tg.id,
                starts_at=dt1,
                ends_at=dt1 + timedelta(hours=1),
                status=BookingRequestStatus.PENDING,
                client_name="Юлия",
                client_phone="79991110001",
                list_price=1600,
            )
            req2 = BookingRequest(
                telegram_account_id=tg.id,
                starts_at=dt2,
                ends_at=dt2 + timedelta(hours=1),
                status=BookingRequestStatus.PENDING,
                client_name="Юлия",
                client_phone="79991110001",
                list_price=1600,
            )
            session.add_all([req1, req2])
            await session.flush()
            for r in (req1, req2):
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
            return req1.id, req2.id, db_client.id

    req1_id, req2_id, client_id = asyncio.run(_seed())
    _login(client, test_user)

    # Approve при 200 от Telegram -> реальное тело запроса к sendMessage
    calls: list[dict[str, Any]] = []
    _mock_httpx_post(monkeypatch, calls, status=200, body={"ok": True, "result": {}})
    res_approve = client.post(
        f"/api/booking-requests/{req1_id}/approve",
        json={"client_id": client_id},
    )
    assert res_approve.status_code == 200
    assert res_approve.json()["booking_request"]["status"] == "approved"
    assert len(calls) == 1
    assert calls[0]["url"].endswith("/sendMessage")
    assert calls[0]["json"]["chat_id"] == 9_001_000_001
    assert calls[0]["json"]["text"].strip() != ""
    assert "подтверждена" in calls[0]["json"]["text"]
    assert "Маникюр" in calls[0]["json"]["text"]
    assert "1 600 ₽" in calls[0]["json"]["text"]

    # Reject при сетевом исключении -> всё равно 200
    calls.clear()
    _mock_httpx_post(monkeypatch, calls, status=httpx.ConnectError("network down"))
    res_reject = client.post(
        f"/api/booking-requests/{req2_id}/reject",
        json={"reason": "Выходной день"},
    )
    assert res_reject.status_code == 200
    assert res_reject.json()["status"] == "rejected"
    assert len(calls) == 1
    assert calls[0]["url"].endswith("/sendMessage")
    assert "отклонена" in calls[0]["json"]["text"]
    assert "Выходной день" in calls[0]["json"]["text"]


def test_approve_survives_telegram_403(
    client: TestClient,
    test_user,
    monkeypatch: pytest.MonkeyPatch,
):
    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    target_date = date.today() + timedelta(days=6)
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "123:TOKEN")

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(Setting(id=1, business_name="Студия", timezone="Europe/Moscow"))
            svc = Service(name="Покрытие", price=1200, duration_minutes=60, is_active=True)
            db_client = Client(name="Ольга", phone="79991110099")
            tg = TelegramAccount(
                telegram_user_id=9_001_000_099,
                name="Ольга",
                phone="79991110099",
            )
            session.add_all([svc, db_client, tg])
            await session.flush()

            dt = datetime(
                target_date.year, target_date.month, target_date.day, 11, 0, tzinfo=tz
            ).astimezone(timezone.utc)
            req = BookingRequest(
                telegram_account_id=tg.id,
                starts_at=dt,
                ends_at=dt + timedelta(hours=1),
                status=BookingRequestStatus.PENDING,
                client_name="Ольга",
                client_phone="79991110099",
                list_price=1200,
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
            return req.id, db_client.id

    req_id, client_id = asyncio.run(_seed())
    _login(client, test_user)

    calls: list[dict[str, Any]] = []
    _mock_httpx_post(
        monkeypatch,
        calls,
        status=403,
        body={"ok": False, "description": "Forbidden: bot was blocked by the user"},
    )
    res_approve = client.post(
        f"/api/booking-requests/{req_id}/approve",
        json={"client_id": client_id},
    )
    assert res_approve.status_code == 200
    assert res_approve.json()["booking_request"]["status"] == "approved"
    assert len(calls) == 1


def test_set_telegram_webhook_and_menu_button(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "123:TOKEN")
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "wh-secret-123")
    monkeypatch.setattr(settings, "MINI_APP_URL", "https://book.example.com/book")

    calls: list[dict[str, Any]] = []
    _mock_httpx_post(monkeypatch, calls, status=200, body={"ok": True, "result": True})

    ok_wh = asyncio.run(
        telegram_bot.set_telegram_webhook("https://dashboard.example.com/api/telegram/webhook")
    )
    assert ok_wh is True
    assert len(calls) == 1
    assert calls[0]["url"].endswith("/setWebhook")
    assert calls[0]["json"] == {
        "url": "https://dashboard.example.com/api/telegram/webhook",
        "secret_token": "wh-secret-123",
    }

    calls.clear()
    ok_menu = asyncio.run(telegram_bot.set_telegram_menu_button())
    assert ok_menu is True
    assert len(calls) == 1
    assert calls[0]["url"].endswith("/setChatMenuButton")
    assert calls[0]["json"] == {
        "menu_button": {
            "type": "web_app",
            "text": "Открыть",
            "web_app": {"url": "https://book.example.com/book"},
        }
    }

    # HTTP 200, но ok: false -> False
    calls.clear()
    _mock_httpx_post(
        monkeypatch,
        calls,
        status=200,
        body={"ok": False, "description": "Bad Request"},
    )
    assert asyncio.run(telegram_bot.set_telegram_menu_button(text="Запись")) is False

    # Без токена -> False без HTTP-вызова
    calls.clear()
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "")
    assert (
        asyncio.run(
            telegram_bot.set_telegram_webhook("https://dashboard.example.com/api/telegram/webhook")
        )
        is False
    )
    assert calls == []

    # HTTP-ссылка вместо HTTPS -> False без HTTP-вызова
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "123:TOKEN")
    assert (
        asyncio.run(
            telegram_bot.set_telegram_webhook("http://dashboard.example.com/api/telegram/webhook")
        )
        is False
    )
    assert (
        asyncio.run(telegram_bot.set_telegram_menu_button(mini_app_url="http://example.com"))
        is False
    )
    assert calls == []


def test_manual_appointment_notifies_only_linked_future_scheduled(
    client: TestClient,
    test_user,
    monkeypatch: pytest.MonkeyPatch,
):
    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    future_date = date.today() + timedelta(days=4)
    past_date = date.today() - timedelta(days=2)
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "123:TOKEN")

    calls: list[dict[str, Any]] = []
    _mock_httpx_post(monkeypatch, calls, status=200)

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(Setting(id=1, business_name="Студия", timezone="Europe/Moscow"))
            svc = Service(name="Педикюр", price=2400, duration_minutes=60, is_active=True)
            linked_c = Client(name="Лена", phone="79992220001")
            unlinked_c = Client(name="Вика", phone="79992220002")
            session.add_all([svc, linked_c, unlinked_c])
            await session.flush()
            session.add(
                TelegramAccount(
                    telegram_user_id=9_002_000_002,
                    name="Лена",
                    phone="79992220001",
                    client_id=linked_c.id,
                )
            )
            session.add(
                WorkWindow(
                    date=future_date,
                    start_time=datetime(2026, 1, 1, 9, 0).time(),
                    end_time=datetime(2026, 1, 1, 20, 0).time(),
                )
            )
            await session.commit()
            return svc.id, linked_c.id, unlinked_c.id

    svc_id, linked_id, unlinked_id = asyncio.run(_seed())
    _login(client, test_user)

    future_dt = datetime(
        future_date.year, future_date.month, future_date.day, 12, 0, tzinfo=tz
    ).astimezone(timezone.utc)
    past_dt = datetime(
        past_date.year, past_date.month, past_date.day, 12, 0, tzinfo=tz
    ).astimezone(timezone.utc)

    # 1. Будущая scheduled для привязанного клиента -> уведомление уходит
    res1 = client.post(
        "/api/appointments",
        json={
            "client_id": linked_id,
            "service_ids": [svc_id],
            "starts_at": future_dt.isoformat(),
            "force": True,
        },
    )
    assert res1.status_code == 201
    assert len(calls) == 1
    assert calls[0]["json"]["chat_id"] == 9_002_000_002
    assert "Педикюр" in calls[0]["json"]["text"]

    # 2. Непривязанный клиент -> уведомление не уходит
    calls.clear()
    res2 = client.post(
        "/api/appointments",
        json={
            "client_id": unlinked_id,
            "service_ids": [svc_id],
            "starts_at": (future_dt + timedelta(hours=2)).isoformat(),
            "force": True,
        },
    )
    assert res2.status_code == 201
    assert calls == []

    # 3. Прошедшая completed запись привязанного клиента -> уведомление не уходит
    calls.clear()
    res3 = client.post(
        "/api/appointments",
        json={
            "client_id": linked_id,
            "service_ids": [svc_id],
            "starts_at": past_dt.isoformat(),
            "status": "completed",
            "force": True,
        },
    )
    assert res3.status_code == 201
    assert calls == []


def test_reschedule_appointment_notifies_only_linked_future_scheduled(
    client: TestClient,
    test_user,
    monkeypatch: pytest.MonkeyPatch,
):
    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    future_date_1 = date.today() + timedelta(days=4)
    future_date_2 = date.today() + timedelta(days=5)
    past_date = date.today() - timedelta(days=2)
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "123:TOKEN")

    calls: list[dict[str, Any]] = []
    _mock_httpx_post(monkeypatch, calls, status=200)

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(Setting(id=1, business_name="Студия", timezone="Europe/Moscow"))
            svc = Service(name="Маникюр", price=1800, duration_minutes=60, is_active=True)
            linked_c = Client(name="Лена", phone="79992221001")
            unlinked_c = Client(name="Вика", phone="79992221002")
            session.add_all([svc, linked_c, unlinked_c])
            await session.flush()
            session.add(
                TelegramAccount(
                    telegram_user_id=9_002_100_001,
                    name="Лена",
                    phone="79992221001",
                    client_id=linked_c.id,
                )
            )
            session.add(
                WorkWindow(
                    date=future_date_1,
                    start_time=datetime(2026, 1, 1, 9, 0).time(),
                    end_time=datetime(2026, 1, 1, 20, 0).time(),
                )
            )
            session.add(
                WorkWindow(
                    date=future_date_2,
                    start_time=datetime(2026, 1, 1, 9, 0).time(),
                    end_time=datetime(2026, 1, 1, 20, 0).time(),
                )
            )
            await session.commit()
            return svc.id, linked_c.id, unlinked_c.id

    svc_id, linked_id, unlinked_id = asyncio.run(_seed())
    _login(client, test_user)

    dt_1 = datetime(
        future_date_1.year, future_date_1.month, future_date_1.day, 10, 0, tzinfo=tz
    ).astimezone(timezone.utc)
    dt_2 = datetime(
        future_date_2.year, future_date_2.month, future_date_2.day, 14, 30, tzinfo=tz
    ).astimezone(timezone.utc)
    dt_outside = datetime(
        future_date_2.year, future_date_2.month, future_date_2.day, 22, 0, tzinfo=tz
    ).astimezone(timezone.utc)
    dt_past = datetime(
        past_date.year, past_date.month, past_date.day, 12, 0, tzinfo=tz
    ).astimezone(timezone.utc)

    # Создаём записи (очищаем calls от уведомлений о создании)
    res_linked = client.post(
        "/api/appointments",
        json={
            "client_id": linked_id,
            "service_ids": [svc_id],
            "starts_at": dt_1.isoformat(),
            "force": True,
        },
    )
    assert res_linked.status_code == 201
    linked_appt_id = res_linked.json()["id"]

    res_unlinked = client.post(
        "/api/appointments",
        json={
            "client_id": unlinked_id,
            "service_ids": [svc_id],
            "starts_at": (dt_1 + timedelta(hours=2)).isoformat(),
            "force": True,
        },
    )
    assert res_unlinked.status_code == 201
    unlinked_appt_id = res_unlinked.json()["id"]

    res_cancelled = client.post(
        "/api/appointments",
        json={
            "client_id": linked_id,
            "service_ids": [svc_id],
            "starts_at": (dt_1 + timedelta(hours=4)).isoformat(),
            "status": "cancelled",
            "force": True,
        },
    )
    assert res_cancelled.status_code == 201
    cancelled_appt_id = res_cancelled.json()["id"]

    # 1. Изменение только заметки -> уведомление не уходит
    calls.clear()
    res_note = client.patch(
        f"/api/appointments/{linked_appt_id}",
        json={"note": "Френч"},
    )
    assert res_note.status_code == 200
    assert calls == []

    # 2. Передача того же starts_at -> уведомление не уходит
    res_same = client.patch(
        f"/api/appointments/{linked_appt_id}",
        json={"starts_at": dt_1.isoformat(), "force": True},
    )
    assert res_same.status_code == 200
    assert calls == []

    # 3. Конфликт 409 (вне рабочего окна, без force) -> уведомление не уходит
    res_409 = client.patch(
        f"/api/appointments/{linked_appt_id}",
        json={"starts_at": dt_outside.isoformat(), "force": False},
    )
    assert res_409.status_code == 409
    assert calls == []

    # 4. Успешный перенос будущей scheduled записи -> уходит с «Было:» и «Стало:»
    res_move = client.patch(
        f"/api/appointments/{linked_appt_id}",
        json={"starts_at": dt_2.isoformat(), "force": True},
    )
    assert res_move.status_code == 200
    assert len(calls) == 1
    assert calls[0]["url"].endswith("/sendMessage")
    assert calls[0]["json"]["chat_id"] == 9_002_100_001
    text = calls[0]["json"]["text"]
    assert "перенесена" in text
    assert f"Было: {future_date_1.strftime('%d.%m.%Y')} в 10:00" in text
    assert f"Стало: {future_date_2.strftime('%d.%m.%Y')} в 14:30" in text
    assert "Маникюр" in text
    assert "1 800 ₽" in text

    # 5. Перенос непривязанного клиента -> не уходит
    calls.clear()
    res_unlinked_move = client.patch(
        f"/api/appointments/{unlinked_appt_id}",
        json={"starts_at": (dt_2 + timedelta(hours=2)).isoformat(), "force": True},
    )
    assert res_unlinked_move.status_code == 200
    assert calls == []

    # 6. Перенос отменённой записи -> не уходит
    res_cancelled_move = client.patch(
        f"/api/appointments/{cancelled_appt_id}",
        json={"starts_at": (dt_2 + timedelta(hours=3)).isoformat(), "force": True},
    )
    assert res_cancelled_move.status_code == 200
    assert calls == []

    # 7. Перенос в прошлое -> не уходит
    res_past_move = client.patch(
        f"/api/appointments/{linked_appt_id}",
        json={"starts_at": dt_past.isoformat(), "force": True},
    )
    assert res_past_move.status_code == 200
    assert calls == []

    # 8. Ошибка Telegram API при переносе обратно в будущее -> всё равно 200
    _mock_httpx_post(monkeypatch, calls, status=httpx.ConnectError("network down"))
    res_err_move = client.patch(
        f"/api/appointments/{linked_appt_id}",
        json={"starts_at": dt_2.isoformat(), "force": True},
    )
    assert res_err_move.status_code == 200
    assert len(calls) == 1


def test_web_push_endpoints_upsert_and_unsubscribe(
    client: TestClient,
    test_user,
    monkeypatch: pytest.MonkeyPatch,
):
    _login(client, test_user)

    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", "")
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", "")
    res_off = client.get("/api/push/vapid-public-key")
    assert res_off.status_code == 200
    assert res_off.json() == {"enabled": False, "public_key": None}

    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", "PUB_KEY_123")
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", "PRIV_KEY_456")
    res_on = client.get("/api/push/vapid-public-key")
    assert res_on.status_code == 200
    assert res_on.json() == {"enabled": True, "public_key": "PUB_KEY_123"}

    # HTTP-endpoint отклоняется (422)
    res_bad = client.post(
        "/api/push/subscribe",
        json={
            "endpoint": "http://insecure.example/push",
            "keys": {"p256dh": "k1", "auth": "a1"},
        },
    )
    assert res_bad.status_code == 422

    # Subscribe + upsert того же endpoint (валидный allowlist-хост)
    ep = "https://fcm.googleapis.com/fcm/send/sub-1"
    res_sub1 = client.post(
        "/api/push/subscribe",
        json={
            "endpoint": ep,
            "keys": {"p256dh": "old_k", "auth": "old_a"},
            "user_agent": "Chrome",
        },
    )
    assert res_sub1.status_code == 200

    res_sub2 = client.post(
        "/api/push/subscribe",
        json={
            "endpoint": ep,
            "keys": {"p256dh": "new_k", "auth": "new_a"},
            "user_agent": "Firefox",
        },
    )
    assert res_sub2.status_code == 200

    async def _get_subs():
        async with async_test_session_maker() as session:
            res = await session.execute(select(PushSubscription))
            return list(res.scalars().all())

    subs = asyncio.run(_get_subs())
    assert len(subs) == 1
    assert subs[0].p256dh == "new_k"
    assert subs[0].auth == "new_a"
    assert subs[0].user_agent == "Firefox"

    res_unsub = client.post("/api/push/unsubscribe", json={"endpoint": ep})
    assert res_unsub.status_code == 200
    assert res_unsub.json()["deleted"] is True
    assert asyncio.run(_get_subs()) == []


def test_web_push_ssrf_and_subscription_limit(
    client: TestClient,
    test_user,
):
    _login(client, test_user)

    bad_endpoints = [
        "http://fcm.googleapis.com/fcm/send/1",
        "https://127.0.0.1/push",
        "https://evil.example/push",
        "https://fcm.googleapis.com:8443/fcm/send/1",
        "https://user:pass@fcm.googleapis.com/fcm/send/1",
        "https://push.apple.com/1",
    ]
    for bad_ep in bad_endpoints:
        res = client.post(
            "/api/push/subscribe",
            json={"endpoint": bad_ep, "keys": {"p256dh": "k", "auth": "a"}},
        )
        assert res.status_code == 422, f"Ожидался 422 для {bad_ep}"

    # Лимит 10 подписок на пользователя: 12 подписок -> остаются 10 самых свежих
    for idx in range(12):
        res_ok = client.post(
            "/api/push/subscribe",
            json={
                "endpoint": f"https://fcm.googleapis.com/fcm/send/device-{idx}",
                "keys": {"p256dh": "k", "auth": "a"},
            },
        )
        assert res_ok.status_code == 200

    async def _get_endpoints():
        async with async_test_session_maker() as session:
            res = await session.execute(select(PushSubscription.endpoint))
            return set(res.scalars().all())

    endpoints = asyncio.run(_get_endpoints())
    assert len(endpoints) == 10
    assert "https://fcm.googleapis.com/fcm/send/device-0" not in endpoints
    assert "https://fcm.googleapis.com/fcm/send/device-1" not in endpoints
    assert "https://fcm.googleapis.com/fcm/send/device-11" in endpoints


def test_telegram_webhook_non_ascii_secret_and_bad_json(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "super-secret")

    # Не-ASCII заголовок (переданный байтами latin-1) не должен падать в 500
    res_non_ascii = client.post(
        "/api/telegram/webhook",
        headers={b"X-Telegram-Bot-Api-Secret-Token": b"\xe9\xe0\xf1"},
        json={"message": {"text": "/start", "chat": {"id": 42}}},
    )
    assert res_non_ascii.status_code == 403

    # Битый JSON -> 400
    res_bad_json = client.post(
        "/api/telegram/webhook",
        headers={
            "X-Telegram-Bot-Api-Secret-Token": "super-secret",
            "Content-Type": "application/json",
        },
        content=b"{not-valid-json",
    )
    assert res_bad_json.status_code == 400


def test_web_push_triggers_and_cleans_410_gone(
    client: TestClient,
    test_user,
    monkeypatch: pytest.MonkeyPatch,
):
    tz = zoneinfo.ZoneInfo("Europe/Moscow")
    target_date = date.today() + timedelta(days=7)
    monkeypatch.setattr(settings, "VAPID_PUBLIC_KEY", "PUB_KEY")
    monkeypatch.setattr(settings, "VAPID_PRIVATE_KEY", "PRIV_KEY")

    async def _seed():
        async with async_test_session_maker() as session:
            session.add(Setting(id=1, business_name="Студия", timezone="Europe/Moscow"))
            svc = Service(name="Комплекс", price=2200, duration_minutes=60, is_active=True)
            db_client = Client(name="Алина", phone="79993330001")
            session.add_all([svc, db_client])
            await session.flush()

            tg = TelegramAccount(
                telegram_user_id=9_003_000_003,
                name="Алина",
                phone="79993330001",
                client_id=db_client.id,
            )
            session.add(tg)
            session.add(
                WorkWindow(
                    date=target_date,
                    start_time=datetime(2026, 1, 1, 9, 0).time(),
                    end_time=datetime(2026, 1, 1, 18, 0).time(),
                )
            )
            session.add_all(
                [
                    PushSubscription(
                        user_id=test_user.id,
                        endpoint="https://push.example/alive",
                        p256dh="k_alive",
                        auth="a_alive",
                    ),
                    PushSubscription(
                        user_id=test_user.id,
                        endpoint="https://push.example/dead",
                        p256dh="k_dead",
                        auth="a_dead",
                    ),
                ]
            )
            future_dt = datetime(
                target_date.year, target_date.month, target_date.day, 15, 0, tzinfo=tz
            ).astimezone(timezone.utc)
            appt = Appointment(
                client_id=db_client.id,
                starts_at=future_dt,
                ends_at=future_dt + timedelta(hours=1),
                status=AppointmentStatus.SCHEDULED,
                source=AppointmentSource.ONLINE,
                list_price=2200,
                final_price=2200,
            )
            session.add(appt)
            await session.flush()
            session.add(
                AppointmentService(
                    appointment_id=appt.id,
                    service_id=svc.id,
                    name_snapshot=svc.name,
                    price_snapshot=svc.price,
                    duration_snapshot=svc.duration_minutes,
                    position=0,
                )
            )
            await session.commit()
            return svc.id, tg.id, appt.id

    svc_id, tg_id, appt_id = asyncio.run(_seed())

    push_calls: list[dict[str, Any]] = []

    def _fake_webpush(sub_info: dict[str, Any], payload: str) -> None:
        push_calls.append({"endpoint": sub_info["endpoint"], "payload": json.loads(payload)})
        if sub_info["endpoint"].endswith("/dead"):
            raise WebPushException("Gone", response=SimpleNamespace(status_code=410))

    monkeypatch.setattr(web_push, "_send_single_webpush", _fake_webpush)

    _client_login(client, tg_id)

    # 1. Создание заявки шлёт пуш на обе подписки и удаляет протухшую (410)
    slot_10 = datetime(
        target_date.year, target_date.month, target_date.day, 10, 0, tzinfo=tz
    ).astimezone(timezone.utc)
    res_req = client.post(
        "/api/client/booking-requests",
        json={"service_ids": [svc_id], "starts_at": slot_10.isoformat()},
    )
    assert res_req.status_code == 201
    assert len(push_calls) == 2
    assert any("Новая заявка: Алина" in c["payload"]["title"] for c in push_calls)

    async def _get_endpoints():
        async with async_test_session_maker() as session:
            res = await session.execute(select(PushSubscription.endpoint))
            return list(res.scalars().all())

    assert asyncio.run(_get_endpoints()) == ["https://push.example/alive"]

    # 2. Отмена подтверждённой записи шлёт пуш только на оставшуюся живую подписку
    push_calls.clear()
    res_cancel = client.post(f"/api/client/appointments/{appt_id}/cancel")
    assert res_cancel.status_code == 200
    assert len(push_calls) == 1
    assert push_calls[0]["endpoint"] == "https://push.example/alive"
    assert "Отмена записи: Алина" in push_calls[0]["payload"]["title"]
