"""Tests for the migration adding price rulings to recurring_decisions."""

import importlib

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

_MIGRATION = importlib.import_module(
    "backend.alembic.versions.c3e5a7b9d1f4_add_recurring_price_rulings"
)


class TestRecurringPriceRulingsMigration:
    """The columns are added once and existing verdicts survive."""

    def test_adds_columns_keeps_rows_and_is_idempotent(self, tmp_path):
        """Running twice leaves the verdict in place with an empty ruling."""
        engine = sa.create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
        with engine.connect() as conn:
            conn.execute(
                sa.text(
                    "CREATE TABLE recurring_decisions "
                    "(id INTEGER PRIMARY KEY, normalized TEXT, decision TEXT)"
                )
            )
            conn.execute(
                sa.text(
                    "INSERT INTO recurring_decisions (normalized, decision) "
                    "VALUES ('gym', 'confirmed')"
                )
            )
            with Operations.context(MigrationContext.configure(conn)):
                _MIGRATION.upgrade()
                _MIGRATION.upgrade()
            row = conn.execute(
                sa.text(
                    "SELECT decision, price_decision, price_date, price_amount, price_previous "
                    "FROM recurring_decisions"
                )
            ).one()
        engine.dispose()
        assert tuple(row) == ("confirmed", None, None, None, None)
