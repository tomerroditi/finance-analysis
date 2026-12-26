"""add paid_by_bank_id to credit_card_transactions

Revision ID: d2f4b6c8e0a3
Revises: a7c3e9f1b5d8
Create Date: 2026-12-26 02:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d2f4b6c8e0a3"
down_revision: str | Sequence[str] | None = "a7c3e9f1b5d8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "credit_card_transactions"
_COLUMN = "paid_by_bank_id"


def upgrade() -> None:
    """Record which bank charge paid each card purchase."""
    inspector = sa.inspect(op.get_bind())
    if _TABLE not in inspector.get_table_names():
        return
    if _COLUMN in {c["name"] for c in inspector.get_columns(_TABLE)}:
        return
    with op.batch_alter_table(_TABLE) as batch_op:
        batch_op.add_column(sa.Column(_COLUMN, sa.Integer(), nullable=True))


def downgrade() -> None:
    """Drop the paying bank row column."""
    with op.batch_alter_table(_TABLE, recreate="always") as batch_op:
        batch_op.drop_column(_COLUMN)
