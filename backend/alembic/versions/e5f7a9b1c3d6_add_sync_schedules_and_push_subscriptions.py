"""add sync_schedules and push_subscriptions tables

Revision ID: e5f7a9b1c3d6
Revises: c4e6a8b0d2f3
Create Date: 2026-12-18 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e5f7a9b1c3d6"
down_revision: str | Sequence[str] | None = "c4e6a8b0d2f3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create the automatic-sync schedule and push-subscription tables.

    Idempotent: a fresh DB already has both from ``Base.metadata.create_all``.
    No backfill — an account without a schedule row follows the default.
    """
    tables = sa.inspect(op.get_bind()).get_table_names()
    if "sync_schedules" not in tables:
        op.create_table(
            "sync_schedules",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("service", sa.String(), nullable=False),
            sa.Column("provider", sa.String(), nullable=False),
            sa.Column("account_name", sa.String(), nullable=False),
            sa.Column("interval_days", sa.Integer(), nullable=False),
            sa.Column("hour", sa.Integer(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
            sa.UniqueConstraint(
                "service",
                "provider",
                "account_name",
                name="uq_sync_schedule_account",
            ),
        )
    if "push_subscriptions" not in tables:
        op.create_table(
            "push_subscriptions",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("endpoint", sa.String(), nullable=False, unique=True),
            sa.Column("p256dh", sa.String(), nullable=False),
            sa.Column("auth", sa.String(), nullable=False),
            sa.Column("language", sa.String(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
        )


def downgrade() -> None:
    """Drop both tables."""
    op.drop_table("push_subscriptions")
    op.drop_table("sync_schedules")
