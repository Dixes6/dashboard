"""drop_unique_client_phone_index

Revision ID: c4d5e6f7a8b9
Revises: b3c4d5e6f7a8
Create Date: 2026-12-03 16:50:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4d5e6f7a8b9"
down_revision: Union[str, Sequence[str], None] = "b3c4d5e6f7a8"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Allow duplicate phone numbers across active clients by dropping unique index."""
    op.drop_index("uq_clients_phone_active", table_name="clients")


def downgrade() -> None:
    """Restore partial unique index on non-null active client phones."""
    op.create_index(
        "uq_clients_phone_active",
        "clients",
        ["phone"],
        unique=True,
        postgresql_where=sa.text("deleted_at IS NULL AND phone IS NOT NULL"),
    )
