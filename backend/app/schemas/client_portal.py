from datetime import date, datetime, time, timedelta, timezone
from typing import Literal

from pydantic import BaseModel, Field, field_validator

MAX_BOOKING_DAYS_AHEAD = 90


class ClientConfigResponse(BaseModel):
    business_name: str | None = None
    master_telegram: str | None = None
    master_whatsapp: str | None = None
    master_max: str | None = None


class TelegramAuthRequest(BaseModel):
    init_data: str = Field(..., min_length=1, max_length=8192)


class ClientProfileResponse(BaseModel):
    id: int
    telegram_user_id: int
    telegram_username: str | None = None
    first_name: str | None = None
    name: str | None = None
    phone: str | None = None
    needs_profile: bool


class ClientProfileUpdateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=128)
    phone: str = Field(..., min_length=1, max_length=32)


class ClientServiceResponse(BaseModel):
    id: int
    name: str
    price: int
    duration_minutes: int
    allow_multiple: bool = False


class SlotItemResponse(BaseModel):
    starts_at: datetime
    ends_at: datetime
    local_start_time: time
    local_end_time: time


class SlotDayResponse(BaseModel):
    date: date
    slots: list[SlotItemResponse]


class ClientSlotsResponse(BaseModel):
    total_duration_minutes: int
    total_price: int
    timezone: str
    days: list[SlotDayResponse]


class ClientBookingServiceResponse(BaseModel):
    service_id: int
    name_snapshot: str
    price_snapshot: int
    duration_snapshot: int
    position: int


class ClientBookingItemResponse(BaseModel):
    kind: Literal["request", "appointment"]
    id: int
    starts_at: datetime
    ends_at: datetime
    local_date: date
    local_start_time: time
    local_end_time: time
    status: str
    total_duration_minutes: int
    final_price: int
    services: list[ClientBookingServiceResponse]
    client_note: str | None = None
    rejection_reason: str | None = None
    can_cancel: bool
    created_at: datetime


class ClientBookingsResponse(BaseModel):
    upcoming: list[ClientBookingItemResponse]
    past: list[ClientBookingItemResponse]


class ClientBookingRequestCreate(BaseModel):
    service_ids: list[int] = Field(..., min_length=1, max_length=50)
    starts_at: datetime
    note: str | None = Field(default=None, max_length=1000)

    @field_validator("starts_at")
    @classmethod
    def validate_starts_at_horizon(cls, value: datetime) -> datetime:
        now = datetime.now(timezone.utc) if value.tzinfo is not None else datetime.now()
        if value > now + timedelta(days=MAX_BOOKING_DAYS_AHEAD):
            raise ValueError(
                f"Нельзя создать заявку позже чем на {MAX_BOOKING_DAYS_AHEAD} дней вперёд"
            )
        return value
