"""make_client_phone_nullable

Revision ID: b3c4d5e6f7a8
Revises: e2a4b6c8d0e1
Create Date: 2026-12-03 16:30:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b3c4d5e6f7a8"
down_revision: Union[str, Sequence[str], None] = "e2a4b6c8d0e1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Make clients.phone nullable and restrict active uniqueness to non-null phones."""
    op.alter_column(
        "clients",
        "phone",
        existing_type=sa.String(length=32),
        nullable=True,
    )
    op.drop_constraint("chk_clients_phone_digits_only", "clients", type_="check")
    op.create_check_constraint(
        "chk_clients_phone_digits_only",
        "clients",
        "phone IS NULL OR phone ~ '^[0-9]+$'",
    )
    op.drop_index("uq_clients_phone_active", table_name="clients")
    op.create_index(
        "uq_clients_phone_active",
        "clients",
        ["phone"],
        unique=True,
        postgresql_where=sa.text("deleted_at IS NULL AND phone IS NOT NULL"),
    )


def downgrade() -> None:
    """Restore NOT NULL and unconditional active uniqueness on clients.phone."""
    op.drop_index("uq_clients_phone_active", table_name="clients")
    op.create_index(
        "uq_clients_phone_active",
        "clients",
        ["phone"],
        unique=True,
        postgresql_where=sa.text("deleted_at IS NULL"),
    )
    op.drop_constraint("chk_clients_phone_digits_only", "clients", type_="check")
    op.create_check_constraint(
        "chk_clients_phone_digits_only",
        "clients",
        "phone ~ '^[0-9]+$'",
    )
    op.alter_column(
        "clients",
        "phone",
        existing_type=sa.String(length=32),
        nullable=False,
    )
