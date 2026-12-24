from sqlalchemy import CheckConstraint, ForeignKey, Integer, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base


class BookingRequestService(Base):
    __tablename__ = "booking_request_services"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    booking_request_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("booking_requests.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    service_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("services.id", ondelete="RESTRICT"),
        nullable=False,
    )
    name_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    price_snapshot: Mapped[int] = mapped_column(Integer, nullable=False)
    duration_snapshot: Mapped[int] = mapped_column(Integer, nullable=False)
    position: Mapped[int] = mapped_column(
        Integer,
        default=0,
        server_default="0",
        nullable=False,
    )

    booking_request = relationship("BookingRequest", back_populates="services")
    service = relationship("Service")

    __table_args__ = (
        CheckConstraint(
            "price_snapshot >= 0",
            name="chk_booking_request_services_price_snapshot_non_negative",
        ),
        CheckConstraint(
            "duration_snapshot > 0",
            name="chk_booking_request_services_duration_snapshot_positive",
        ),
    )
