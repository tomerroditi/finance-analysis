"""add is_inherited to budget_rules

Revision ID: b6d8f0a2c4e7
Revises: a7c9e1b3d5f8
Create Date: 2026-12-26 10:00:00.000000

"""

from collections.abc import Sequence
from datetime import date

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b6d8f0a2c4e7"
down_revision: str | Sequence[str] | None = "a7c9e1b3d5f8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add the flag of a month that follows the one before it.

    Idempotent: fresh DBs already have the column from
    ``Base.metadata.create_all``. Future months that auto-fill created before
    the flag existed are recognised by their timestamps — every rule written
    within seconds of the others and none edited since — and start following.
    Any other month may hold the user's own edits and is left alone.
    """
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    if "budget_rules" not in inspector.get_table_names():
        return
    columns = [c["name"] for c in inspector.get_columns("budget_rules")]
    if "is_inherited" in columns:
        return
    with op.batch_alter_table("budget_rules") as batch_op:
        batch_op.add_column(
            sa.Column("is_inherited", sa.Integer(), nullable=True, server_default="0")
        )

    today = date.today()
    conn.execute(
        sa.text(
            "UPDATE budget_rules SET is_inherited = 1 "
            "WHERE period_type = 'monthly' AND year * 12 + month IN ("
            "SELECT year * 12 + month FROM budget_rules "
            "WHERE period_type = 'monthly' AND year * 12 + month > :current "
            "GROUP BY year, month "
            "HAVING SUM(updated_at <> created_at) = 0 "
            "AND (julianday(MAX(created_at)) - julianday(MIN(created_at))) "
            "* 86400 <= 10)"
        ),
        {"current": today.year * 12 + today.month},
    )


def downgrade() -> None:
    """Remove the is_inherited column."""
    with op.batch_alter_table("budget_rules") as batch_op:
        batch_op.drop_column("is_inherited")
