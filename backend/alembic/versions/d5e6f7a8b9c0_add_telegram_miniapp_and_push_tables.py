"""add_telegram_miniapp_and_push_tables

Revision ID: d5e6f7a8b9c0
Revises: c4d5e6f7a8b9
Create Date: 2026-12-24 19:12:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "d5e6f7a8b9c0"
down_revision: Union[str, Sequence[str], None] = "c4d5e6f7a8b9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


booking_request_status_enum = postgresql.ENUM(
    "pending",
    "approved",
    "rejected",
    "cancelled",
    name="booking_request_status",
    create_type=False,
)

master_notification_type_enum = postgresql.ENUM(
    "booking_request_created",
    "appointment_cancelled_by_client",
    name="master_notification_type",
    create_type=False,
)


def upgrade() -> None:
    """Add master contacts to settings and create Mini App / notification / push tables."""
    bind = op.get_bind()
    booking_request_status_enum.create(bind, checkfirst=True)
    master_notification_type_enum.create(bind, checkfirst=True)

    op.add_column("settings", sa.Column("master_telegram", sa.String(length=128), nullable=True))
    op.add_column("settings", sa.Column("master_whatsapp", sa.String(length=64), nullable=True))
    op.add_column("settings", sa.Column("master_phone", sa.String(length=32), nullable=True))

    op.create_table(
        "telegram_accounts",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("telegram_user_id", sa.BigInteger(), nullable=False),
        sa.Column("telegram_username", sa.String(length=64), nullable=True),
        sa.Column("first_name", sa.String(length=128), nullable=True),
        sa.Column("name", sa.String(length=128), nullable=True),
        sa.Column("phone", sa.String(length=32), nullable=True),
        sa.Column("client_id", sa.Integer(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "phone IS NULL OR phone ~ '^[0-9]+$'",
            name="chk_telegram_accounts_phone_digits_only",
        ),
        sa.ForeignKeyConstraint(["client_id"], ["clients.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_telegram_accounts_telegram_user_id",
        "telegram_accounts",
        ["telegram_user_id"],
        unique=True,
    )
    op.create_index(
        "ix_telegram_accounts_client_id",
        "telegram_accounts",
        ["client_id"],
        unique=False,
    )

    op.create_table(
        "booking_requests",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("telegram_account_id", sa.Integer(), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "status",
            booking_request_status_enum,
            server_default="pending",
            nullable=False,
        ),
        sa.Column("client_name", sa.String(length=128), nullable=False),
        sa.Column("client_phone", sa.String(length=32), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("rejection_reason", sa.Text(), nullable=True),
        sa.Column("list_price", sa.Integer(), nullable=False),
        sa.Column("appointment_id", sa.Integer(), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "starts_at < ends_at",
            name="chk_booking_requests_ends_after_starts",
        ),
        sa.CheckConstraint(
            "client_phone ~ '^[0-9]+$'",
            name="chk_booking_requests_client_phone_digits_only",
        ),
        sa.CheckConstraint(
            "list_price >= 0",
            name="chk_booking_requests_list_price_non_negative",
        ),
        sa.ForeignKeyConstraint(["appointment_id"], ["appointments.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["telegram_account_id"],
            ["telegram_accounts.id"],
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_booking_requests_telegram_account_id",
        "booking_requests",
        ["telegram_account_id"],
        unique=False,
    )
    op.create_index(
        "ix_booking_requests_status_starts_at",
        "booking_requests",
        ["status", "starts_at"],
        unique=False,
    )

    op.create_table(
        "booking_request_services",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("booking_request_id", sa.Integer(), nullable=False),
        sa.Column("service_id", sa.Integer(), nullable=False),
        sa.Column("name_snapshot", sa.String(length=255), nullable=False),
        sa.Column("price_snapshot", sa.Integer(), nullable=False),
        sa.Column("duration_snapshot", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), server_default="0", nullable=False),
        sa.CheckConstraint(
            "price_snapshot >= 0",
            name="chk_booking_request_services_price_snapshot_non_negative",
        ),
        sa.CheckConstraint(
            "duration_snapshot > 0",
            name="chk_booking_request_services_duration_snapshot_positive",
        ),
        sa.ForeignKeyConstraint(
            ["booking_request_id"],
            ["booking_requests.id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["service_id"], ["services.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_booking_request_services_booking_request_id",
        "booking_request_services",
        ["booking_request_id"],
        unique=False,
    )

    op.create_table(
        "master_notifications",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("type", master_notification_type_enum, nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("body", sa.Text(), nullable=True),
        sa.Column("booking_request_id", sa.Integer(), nullable=True),
        sa.Column("appointment_id", sa.Integer(), nullable=True),
        sa.Column("is_read", sa.Boolean(), server_default="false", nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["appointment_id"], ["appointments.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["booking_request_id"],
            ["booking_requests.id"],
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_master_notifications_is_read",
        "master_notifications",
        ["is_read"],
        unique=False,
    )

    op.create_table(
        "push_subscriptions",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("endpoint", sa.Text(), nullable=False),
        sa.Column("p256dh", sa.Text(), nullable=False),
        sa.Column("auth", sa.Text(), nullable=False),
        sa.Column("user_agent", sa.String(length=255), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("endpoint"),
    )
    op.create_index(
        "ix_push_subscriptions_user_id",
        "push_subscriptions",
        ["user_id"],
        unique=False,
    )


def downgrade() -> None:
    """Drop Mini App / notification / push tables, enums, and settings contact columns."""
    op.drop_index("ix_push_subscriptions_user_id", table_name="push_subscriptions")
    op.drop_table("push_subscriptions")

    op.drop_index("ix_master_notifications_is_read", table_name="master_notifications")
    op.drop_table("master_notifications")

    op.drop_index(
        "ix_booking_request_services_booking_request_id",
        table_name="booking_request_services",
    )
    op.drop_table("booking_request_services")

    op.drop_index("ix_booking_requests_status_starts_at", table_name="booking_requests")
    op.drop_index("ix_booking_requests_telegram_account_id", table_name="booking_requests")
    op.drop_table("booking_requests")

    op.drop_index("ix_telegram_accounts_client_id", table_name="telegram_accounts")
    op.drop_index("ix_telegram_accounts_telegram_user_id", table_name="telegram_accounts")
    op.drop_table("telegram_accounts")

    op.drop_column("settings", "master_phone")
    op.drop_column("settings", "master_whatsapp")
    op.drop_column("settings", "master_telegram")

    bind = op.get_bind()
    master_notification_type_enum.drop(bind, checkfirst=True)
    booking_request_status_enum.drop(bind, checkfirst=True)
