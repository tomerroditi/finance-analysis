"""Give every transaction a note, and fold refund-source notes into it.

Each transaction table gains a nullable ``note`` column: the user's own
one-line reminder (100 characters at most, enforced on write).

``refund_source_notes`` was the only note a transaction could carry until
now — one row per incoming transaction used as a refund's money, keyed by
``(refund_source, refund_transaction_id)``. That is a note on a transaction,
so it moves onto the transaction and the side table goes: two stores would
show the same row with two different notes depending on the page. A note
already on the transaction is kept (none can exist before this revision, but
the upgrade may be re-run), and a moved note keeps its full text even past
the new cap — the cap binds the next edit, not what the user already wrote.

Idempotent: a fresh database already has the columns from
``Base.metadata.create_all`` and never had the side table.

Downgrade drops the columns and restores nothing; the previous code
recreates an empty ``refund_source_notes`` on startup.

Revision ID: c4e6a8b0d2f3
Revises: b2d4f6a8c0e1
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c4e6a8b0d2f3"
down_revision: str | Sequence[str] | None = "b2d4f6a8c0e1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_NOTE_MAX_LENGTH = 100

_TRANSACTION_TABLES = (
    "bank_transactions",
    "credit_card_transactions",
    "cash_transactions",
    "manual_investment_transactions",
    "insurance_transactions",
)

# ``refund_source`` was written as the table name, or — before that was
# canonicalized — as the service name.
_SERVICE_TO_TABLE = {
    "banks": "bank_transactions",
    "credit_cards": "credit_card_transactions",
    "cash": "cash_transactions",
    "manual_investments": "manual_investment_transactions",
    "insurances": "insurance_transactions",
}

_SOURCE_NOTES = "refund_source_notes"


def upgrade() -> None:
    """Add ``note`` to every transaction table and move the source notes in."""
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    tables = set(inspector.get_table_names())

    for table in _TRANSACTION_TABLES:
        if table not in tables:
            continue
        if "note" in {c["name"] for c in inspector.get_columns(table)}:
            continue
        with op.batch_alter_table(table) as batch_op:
            batch_op.add_column(
                sa.Column("note", sa.String(_NOTE_MAX_LENGTH), nullable=True)
            )

    if _SOURCE_NOTES not in tables:
        return

    rows = conn.execute(
        sa.text(
            f"SELECT refund_source, refund_transaction_id, note "
            f"FROM {_SOURCE_NOTES} ORDER BY id"
        )
    ).fetchall()
    for refund_source, transaction_id, note in rows:
        table = _SERVICE_TO_TABLE.get(refund_source, refund_source)
        text = " ".join((note or "").split())
        if table not in _TRANSACTION_TABLES or table not in tables or not text:
            continue
        conn.execute(
            sa.text(
                f"UPDATE {table} SET note = :note "
                "WHERE unique_id = :unique_id AND (note IS NULL OR note = '')"
            ),
            {"note": text, "unique_id": transaction_id},
        )
    op.drop_table(_SOURCE_NOTES)


def downgrade() -> None:
    """Drop the ``note`` columns; see the module docstring."""
    inspector = sa.inspect(op.get_bind())
    tables = set(inspector.get_table_names())
    for table in _TRANSACTION_TABLES:
        if table not in tables:
            continue
        if "note" not in {c["name"] for c in inspector.get_columns(table)}:
            continue
        with op.batch_alter_table(table, recreate="always") as batch_op:
            batch_op.drop_column("note")
