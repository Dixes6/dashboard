import enum
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    func,
)
from sqlalchemy import (
    Enum as SAEnum,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base


class BookingRequestStatus(str, enum.Enum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    CANCELLED = "cancelled"


class BookingRequest(Base):
    __tablename__ = "booking_requests"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    telegram_account_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("telegram_accounts.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[BookingRequestStatus] = mapped_column(
        SAEnum(
            BookingRequestStatus,
            name="booking_request_status",
            native_enum=True,
            values_callable=lambda x: [e.value for e in x],
        ),
        default=BookingRequestStatus.PENDING,
        server_default=BookingRequestStatus.PENDING.value,
        nullable=False,
    )
    client_name: Mapped[str] = mapped_column(String(128), nullable=False)
    client_phone: Mapped[str] = mapped_column(String(32), nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    rejection_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    list_price: Mapped[int] = mapped_column(Integer, nullable=False)
    appointment_id: Mapped[int | None] = mapped_column(
        Integer,
        ForeignKey("appointments.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
        default=None,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    telegram_account = relationship("TelegramAccount", back_populates="booking_requests")
    appointment = relationship("Appointment")
    services = relationship(
        "BookingRequestService",
        back_populates="booking_request",
        order_by="BookingRequestService.position",
    )

    __table_args__ = (
        CheckConstraint(
            "starts_at < ends_at",
            name="chk_booking_requests_ends_after_starts",
        ),
        CheckConstraint(
            "client_phone ~ '^[0-9]+$'",
            name="chk_booking_requests_client_phone_digits_only",
        ),
        CheckConstraint(
            "list_price >= 0",
            name="chk_booking_requests_list_price_non_negative",
        ),
        Index("ix_booking_requests_status_starts_at", "status", "starts_at"),
    )
