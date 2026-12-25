"""restate the savings-goal ledger: a goal's turn ends at its target month

Revision ID: ee9bb63e5eaf
Revises: bed2598a9609
Create Date: 2026-10-09 14:00:00.000000

A goal with a target date now takes new money only up to that month, so the
rows that let a past goal keep soaking up every later surplus no longer add
up. As in ``bed2598a9609``, the open goals' ledger is cleared and recomputed on
the next read. It is derived data only; closed goals keep their frozen rows.

Does nothing now. The engine that recomputed the ledger was retired in
``31ce8f3f673d``, which copies these rows into goal entries: an upgrade that
crosses both in one start would copy an emptied ledger and lose the goals' money.
"""

from collections.abc import Sequence

# revision identifiers, used by Alembic.
revision: str = "ee9bb63e5eaf"
down_revision: str | Sequence[str] | None = "bed2598a9609"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Keep the rows: ``31ce8f3f673d`` turns them into goal entries."""


def downgrade() -> None:
    """Nothing to restore: the ledger is recomputed from transactions."""
