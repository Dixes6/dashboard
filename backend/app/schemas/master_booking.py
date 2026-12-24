from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.phone import normalize_optional_phone
from app.schemas.appointment import AppointmentResponse


class MasterClientBrief(BaseModel):
    id: int
    name: str
    phone: str | None = None
    notes: str | None = None


class ClientMatchInfo(BaseModel):
    match_type: Literal["linked", "phone_single", "phone_multiple", "none"]
    suggested_client: MasterClientBrief | None = None
    candidate_clients: list[MasterClientBrief] = Field(default_factory=list)


class BookingRequestTelegramInfo(BaseModel):
    id: int
    telegram_user_id: int
    telegram_username: str | None = None
    first_name: str | None = None
    name: str | None = None
    phone: str | None = None
    client_id: int | None = None


class BookingRequestServiceItem(BaseModel):
    service_id: int
    name_snapshot: str
    price_snapshot: int
    duration_snapshot: int
    position: int


class MasterBookingRequestResponse(BaseModel):
    id: int
    status: str
    starts_at: datetime
    ends_at: datetime
    local_date: date
    local_start_time: time
    local_end_time: time
    client_name: str
    client_phone: str
    note: str | None = None
    rejection_reason: str | None = None
    list_price: int
    appointment_id: int | None = None
    reviewed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    telegram_account: BookingRequestTelegramInfo
    services: list[BookingRequestServiceItem]
    client_match: ClientMatchInfo | None = None


class ApproveNewClientData(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    phone: str | None = Field(default=None, max_length=32)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("Имя клиента не может быть пустым")
        return trimmed

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        return normalize_optional_phone(value)

    @field_validator("notes")
    @classmethod
    def validate_notes(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        return trimmed or None


class ApproveBookingRequest(BaseModel):
    client_id: int | None = None
    new_client: ApproveNewClientData | None = None
    master_note: str | None = Field(default=None, max_length=2000)
    force: bool = False
    confirm_relink: bool = False

    @model_validator(mode="after")
    def validate_client_choice(self) -> "ApproveBookingRequest":
        if (self.client_id is None) == (self.new_client is None):
            raise ValueError("Необходимо указать ровно одно поле: client_id или new_client")
        return self


class ApproveBookingRequestResponse(BaseModel):
    appointment: AppointmentResponse
    booking_request: MasterBookingRequestResponse


class RejectBookingRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=1000)


class MasterNotificationResponse(BaseModel):
    id: int
    type: str
    title: str
    body: str | None = None
    booking_request_id: int | None = None
    appointment_id: int | None = None
    is_read: bool
    created_at: datetime


class NotificationsSummaryResponse(BaseModel):
    unread_count: int
    pending_requests_count: int


class NotificationsListResponse(BaseModel):
    items: list[MasterNotificationResponse]
    unread_count: int
    pending_requests_count: int


class MarkAllNotificationsReadResponse(BaseModel):
    updated_count: int
    unread_count: int
    pending_requests_count: int
