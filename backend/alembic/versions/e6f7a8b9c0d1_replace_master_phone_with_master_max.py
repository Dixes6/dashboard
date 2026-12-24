"""replace_master_phone_with_master_max

Revision ID: e6f7a8b9c0d1
Revises: d5e6f7a8b9c0
Create Date: 2026-12-24 21:47:00.000000

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e6f7a8b9c0d1"
down_revision: Union[str, Sequence[str], None] = "d5e6f7a8b9c0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Replace settings.master_phone with settings.master_max."""
    op.drop_column("settings", "master_phone")
    op.add_column("settings", sa.Column("master_max", sa.String(length=255), nullable=True))


def downgrade() -> None:
    """Restore settings.master_phone and remove settings.master_max."""
    op.drop_column("settings", "master_max")
    op.add_column("settings", sa.Column("master_phone", sa.String(length=32), nullable=True))
