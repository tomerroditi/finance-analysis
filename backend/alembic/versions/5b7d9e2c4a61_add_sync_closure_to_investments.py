"""add the sync's own closures to investments

One nullable column telling an investment the sync closed because its policy
was emptied (it may reopen that one) and one the user reopened by hand (it may
not close that one again) apart from every other. Existing rows stay ``NULL``:
nothing was ever closed by a sync before.

Revision ID: 5b7d9e2c4a61
Revises: 8c5e1f7a3d29
Create Date: 2026-12-25

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "5b7d9e2c4a61"
down_revision: str | Sequence[str] | None = "8c5e1f7a3d29"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _columns() -> set[str]:
    """Return the ``investments`` columns, empty when there is no such table."""
    inspector = sa.inspect(op.get_bind())
    if "investments" not in inspector.get_table_names():
        return set()
    return {c["name"] for c in inspector.get_columns("investments")}


def upgrade() -> None:
    """Add the column if it is missing."""
    present = _columns()
    if present and "sync_closure" not in present:
        op.add_column("investments", sa.Column("sync_closure", sa.String()))


def downgrade() -> None:
    """Remove the column."""
    if "sync_closure" in _columns():
        with op.batch_alter_table("investments", recreate="always") as batch_op:
            batch_op.drop_column("sync_closure")
