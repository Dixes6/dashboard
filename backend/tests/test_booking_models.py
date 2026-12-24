import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from app.models import (
    Appointment,
    AppointmentSource,
    AppointmentStatus,
    BookingRequest,
    BookingRequestService,
    BookingRequestStatus,
    Client,
    MasterNotification,
    MasterNotificationType,
    PushSubscription,
    Service,
    Setting,
    TelegramAccount,
)
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from tests.conftest import async_test_session_maker


def _run(coro):
    return asyncio.run(coro)


def test_create_records_and_relationships(test_user):
    async def _scenario():
        async with async_test_session_maker() as session:
            setting = Setting(
                id=1,
                business_name="Тестовый салон",
                master_telegram="@master_salon",
                master_whatsapp="79990001122",
                master_max="https://max.ru/master_salon",
            )
            client = Client(name="Анна", phone="79991234567")
            service_a = Service(name="Маникюр", price=1500, duration_minutes=60)
            service_b = Service(name="Френч", price=500, duration_minutes=30)
            session.add_all([setting, client, service_a, service_b])
            await session.flush()

            tg_id = 6_500_000_001  # > 32-bit int
            tg_account = TelegramAccount(
                telegram_user_id=tg_id,
                telegram_username="anna_tg",
                first_name="Anna",
                name="Анна",
                phone="79991234567",
                client_id=client.id,
            )
            session.add(tg_account)
            await session.flush()

            starts_at = datetime(2026, 12, 28, 10, 0, tzinfo=timezone.utc)
            ends_at = starts_at + timedelta(minutes=90)
            appointment = Appointment(
                client_id=client.id,
                starts_at=starts_at,
                ends_at=ends_at,
                status=AppointmentStatus.SCHEDULED,
                source=AppointmentSource.ONLINE,
                list_price=2000,
                final_price=2000,
            )
            session.add(appointment)
            await session.flush()

            booking_req = BookingRequest(
                telegram_account_id=tg_account.id,
                starts_at=starts_at,
                ends_at=ends_at,
                client_name="Анна",
                client_phone="79991234567",
                note="Нежный дизайн",
                list_price=2000,
                appointment_id=appointment.id,
            )
            session.add(booking_req)
            await session.flush()

            req_service_2 = BookingRequestService(
                booking_request_id=booking_req.id,
                service_id=service_b.id,
                name_snapshot=service_b.name,
                price_snapshot=service_b.price,
                duration_snapshot=service_b.duration_minutes,
                position=1,
            )
            req_service_1 = BookingRequestService(
                booking_request_id=booking_req.id,
                service_id=service_a.id,
                name_snapshot=service_a.name,
                price_snapshot=service_a.price,
                duration_snapshot=service_a.duration_minutes,
                position=0,
            )
            notification = MasterNotification(
                type=MasterNotificationType.BOOKING_REQUEST_CREATED,
                title="Новая заявка",
                body="Анна запросила запись",
                booking_request_id=booking_req.id,
                appointment_id=appointment.id,
            )
            push_sub = PushSubscription(
                user_id=test_user.id,
                endpoint="https://push.example.test/sub/1",
                p256dh="p256dh_key",
                auth="auth_key",
                user_agent="pytest-browser",
            )
            session.add_all([req_service_2, req_service_1, notification, push_sub])
            await session.commit()

            loaded_setting = await session.get(Setting, 1)
            assert loaded_setting is not None
            assert loaded_setting.master_telegram == "@master_salon"
            assert loaded_setting.master_whatsapp == "79990001122"
            assert loaded_setting.master_max == "https://max.ru/master_salon"

            loaded_req = (
                await session.execute(
                    select(BookingRequest)
                    .options(
                        selectinload(BookingRequest.telegram_account).selectinload(
                            TelegramAccount.client
                        ),
                        selectinload(BookingRequest.appointment),
                        selectinload(BookingRequest.services),
                    )
                    .where(BookingRequest.id == booking_req.id)
                )
            ).scalar_one()

            assert loaded_req.status == BookingRequestStatus.PENDING
            assert loaded_req.telegram_account.telegram_user_id == tg_id
            assert loaded_req.telegram_account.client.id == client.id
            assert loaded_req.appointment.id == appointment.id
            assert [s.position for s in loaded_req.services] == [0, 1]
            assert [s.name_snapshot for s in loaded_req.services] == ["Маникюр", "Френч"]

            loaded_notif = await session.get(MasterNotification, notification.id)
            assert loaded_notif is not None
            assert loaded_notif.is_read is False
            assert loaded_notif.type == MasterNotificationType.BOOKING_REQUEST_CREATED

            loaded_sub = await session.get(PushSubscription, push_sub.id)
            assert loaded_sub is not None
            assert loaded_sub.user_id == test_user.id

    _run(_scenario())


def test_telegram_user_id_unique():
    async def _scenario():
        async with async_test_session_maker() as session:
            session.add(TelegramAccount(telegram_user_id=5_000_000_001))
            await session.commit()

            session.add(TelegramAccount(telegram_user_id=5_000_000_001))
            with pytest.raises(IntegrityError):
                await session.flush()
            await session.rollback()

    _run(_scenario())


def test_push_subscription_endpoint_unique(test_user):
    async def _scenario():
        async with async_test_session_maker() as session:
            session.add(
                PushSubscription(
                    user_id=test_user.id,
                    endpoint="https://push.example.test/unique",
                    p256dh="k1",
                    auth="a1",
                )
            )
            await session.commit()

            session.add(
                PushSubscription(
                    user_id=test_user.id,
                    endpoint="https://push.example.test/unique",
                    p256dh="k2",
                    auth="a2",
                )
            )
            with pytest.raises(IntegrityError):
                await session.flush()
            await session.rollback()

    _run(_scenario())


def test_booking_request_check_constraints():
    async def _scenario():
        async with async_test_session_maker() as session:
            tg = TelegramAccount(telegram_user_id=5_000_000_002, phone="79991112233")
            session.add(tg)
            await session.commit()
            tg_id = tg.id

            now = datetime(2026, 12, 28, 12, 0, tzinfo=timezone.utc)

            # starts_at >= ends_at
            session.add(
                BookingRequest(
                    telegram_account_id=tg_id,
                    starts_at=now,
                    ends_at=now,
                    client_name="Анна",
                    client_phone="79991112233",
                    list_price=1000,
                )
            )
            with pytest.raises(IntegrityError):
                await session.flush()
            await session.rollback()

            # non-digits in client_phone
            session.add(
                BookingRequest(
                    telegram_account_id=tg_id,
                    starts_at=now,
                    ends_at=now + timedelta(hours=1),
                    client_name="Анна",
                    client_phone="+7 (999) 111-22-33",
                    list_price=1000,
                )
            )
            with pytest.raises(IntegrityError):
                await session.flush()
            await session.rollback()

            # negative list_price
            session.add(
                BookingRequest(
                    telegram_account_id=tg_id,
                    starts_at=now,
                    ends_at=now + timedelta(hours=1),
                    client_name="Анна",
                    client_phone="79991112233",
                    list_price=-1,
                )
            )
            with pytest.raises(IntegrityError):
                await session.flush()
            await session.rollback()

            # non-digits in telegram_accounts.phone
            session.add(TelegramAccount(telegram_user_id=5_000_000_003, phone="+7999"))
            with pytest.raises(IntegrityError):
                await session.flush()
            await session.rollback()

    _run(_scenario())
