"""add the provider-reported balance to liabilities

Two nullable columns: what the pension clearing house last said is still owed
on a loan against a policy, and the date that figure is as of. Existing loans
are filled in after the revisions run, by the ``apply_reported_loan_balances``
data fix, because matching a loan to its policy needs the application's own
policy-ID rules.

Revision ID: 8c5e1f7a3d29
Revises: e5f7a9b1c3d6
Create Date: 2026-12-25

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "8c5e1f7a3d29"
down_revision: str | Sequence[str] | None = "e5f7a9b1c3d6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = {"reported_balance": sa.Float, "reported_balance_date": sa.String}


def _present() -> set[str]:
    """Return the ``liabilities`` columns, empty when there is no such table."""
    inspector = sa.inspect(op.get_bind())
    if "liabilities" not in inspector.get_table_names():
        return set()
    return {c["name"] for c in inspector.get_columns("liabilities")}


def upgrade() -> None:
    """Add the columns that are missing."""
    present = _present()
    if not present:
        return
    for name, type_ in _COLUMNS.items():
        if name not in present:
            op.add_column("liabilities", sa.Column(name, type_(), nullable=True))


def downgrade() -> None:
    """Remove both columns."""
    retired = _present() & _COLUMNS.keys()
    if not retired:
        return
    with op.batch_alter_table("liabilities", recreate="always") as batch_op:
        for name in sorted(retired):
            batch_op.drop_column(name)
