"""add refund_leftover_dismissals table

Revision ID: d7c9e1a3b5f2
Revises: b2d4f6a8c0e1
Create Date: 2026-12-02 11:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d7c9e1a3b5f2"
down_revision: str | Sequence[str] | None = "b2d4f6a8c0e1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create the table of refund sources whose remainder was dismissed.

    Idempotent: a fresh DB already has the table from
    ``Base.metadata.create_all``, so the create is skipped there. No backfill —
    an absent row means the remainder is still offered for linking, which is
    how every existing refund source behaved before.
    """
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    if "refund_leftover_dismissals" in inspector.get_table_names():
        return

    op.create_table(
        "refund_leftover_dismissals",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("refund_source", sa.String(), nullable=False),
        sa.Column("refund_transaction_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint(
            "refund_source",
            "refund_transaction_id",
            name="uq_refund_leftover_dismissal",
        ),
    )


def downgrade() -> None:
    """Drop the refund_leftover_dismissals table."""
    op.drop_table("refund_leftover_dismissals")
