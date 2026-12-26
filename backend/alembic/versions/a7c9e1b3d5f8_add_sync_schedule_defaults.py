"""add sync_schedule_defaults table

Revision ID: a7c9e1b3d5f8
Revises: b9e1a3c5d7f0
Create Date: 2026-12-26 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a7c9e1b3d5f8"
down_revision: str | Sequence[str] | None = "b9e1a3c5d7f0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create the default automatic-sync schedule table.

    Idempotent: a fresh DB already has it from ``Base.metadata.create_all``.
    No backfill — without a row the built-in default applies.
    """
    if "sync_schedule_defaults" in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        "sync_schedule_defaults",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("interval_days", sa.Integer(), nullable=False),
        sa.Column("hour", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    """Drop the table."""
    op.drop_table("sync_schedule_defaults")
