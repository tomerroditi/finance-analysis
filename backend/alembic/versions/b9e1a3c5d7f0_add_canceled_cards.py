"""add canceled_cards table

Revision ID: b9e1a3c5d7f0
Revises: d2f4b6c8e0a3
Create Date: 2026-12-26 10:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b9e1a3c5d7f0"
down_revision: str | Sequence[str] | None = "d2f4b6c8e0a3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create the table of cards the user marked as canceled.

    Idempotent: a fresh DB already has the table from
    ``Base.metadata.create_all``, so the create is skipped there. No backfill:
    an absent row means the card is in use.
    """
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    if "canceled_cards" in inspector.get_table_names():
        return

    op.create_table(
        "canceled_cards",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("provider", sa.String(), nullable=False),
        sa.Column("account_name", sa.String(), nullable=False),
        sa.Column("account_number", sa.String(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint(
            "provider", "account_name", "account_number", name="uq_canceled_card"
        ),
    )


def downgrade() -> None:
    """Drop the canceled_cards table."""
    op.drop_table("canceled_cards")
