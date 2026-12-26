"""add price rulings to recurring_decisions

Revision ID: c3e5a7b9d1f4
Revises: b6d8f0a2c4e7
Create Date: 2026-12-26 20:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c3e5a7b9d1f4"
down_revision: str | Sequence[str] | None = "b6d8f0a2c4e7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "recurring_decisions"
_COLUMNS = {
    "price_decision": sa.String,
    "price_date": sa.String,
    "price_amount": sa.Float,
    "price_previous": sa.Float,
}


def upgrade() -> None:
    """Add the nullable price-ruling columns that are not already present.

    No backfill: an empty ruling means the user was never asked.
    """
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    if _TABLE not in inspector.get_table_names():
        return
    present = {c["name"] for c in inspector.get_columns(_TABLE)}
    missing = {name: kind for name, kind in _COLUMNS.items() if name not in present}
    if not missing:
        return
    with op.batch_alter_table(_TABLE) as batch_op:
        for name, kind in missing.items():
            batch_op.add_column(sa.Column(name, kind(), nullable=True))


def downgrade() -> None:
    """Drop the price-ruling columns."""
    with op.batch_alter_table(_TABLE, recreate="always") as batch_op:
        for name in _COLUMNS:
            batch_op.drop_column(name)
