"""Tests for the migration that drops legacy transaction unique constraints.

These tests exercise the *real* migration module
(``d4f6a8c0e2b5_drop_legacy_transaction_unique_constraints``) end-to-end
through Alembic's programmatic API, rather than reimplementing its drop logic.

A temporary on-disk SQLite database is seeded with raw ``CREATE TABLE``
statements that include the legacy
``CONSTRAINT <table>_unique UNIQUE (provider, date, amount, id)`` — the shape
that exists in users' real databases but not in the current ORM models. The
database is then stamped to ``c3d5e7f9a1b3`` (one revision below the new
migration) and upgraded to ``head``.
"""

import pytest
import sqlalchemy as sa

from tests.backend.migrations.alembic_helpers import execute, upgrade_from

PREV_REVISION = "c3d5e7f9a1b3"

_RAW_CREATE = """
CREATE TABLE {table} (
    unique_id INTEGER PRIMARY KEY AUTOINCREMENT,
    id VARCHAR,
    provider VARCHAR,
    date VARCHAR,
    amount FLOAT,
    account_name VARCHAR,
    description VARCHAR,
    source VARCHAR,
    CONSTRAINT {table}_unique UNIQUE (provider, date, amount, id)
)
"""


@pytest.fixture
def legacy_db(db_url):
    """Create a temp SQLite DB with the legacy unique constraints."""
    execute(
        db_url,
        _RAW_CREATE.format(table="bank_transactions"),
        _RAW_CREATE.format(table="credit_card_transactions"),
    )
    return db_url


def _unique_constraint_names(url: str, table: str) -> set[str]:
    """Return the named unique constraints on ``table`` in the DB at ``url``."""
    engine = sa.create_engine(url)
    try:
        inspector = sa.inspect(engine)
        return {
            uc["name"]
            for uc in inspector.get_unique_constraints(table)
            if uc.get("name")
        }
    finally:
        engine.dispose()


class TestDropLegacyUniqueConstraintsMigration:
    """Tests for the upgrade that removes legacy transaction unique constraints."""

    def test_upgrade_removes_named_constraints(self, legacy_db):
        """Verify upgrade drops both legacy ``*_unique`` constraints."""
        assert "bank_transactions_unique" in _unique_constraint_names(
            legacy_db, "bank_transactions"
        )
        assert "credit_card_transactions_unique" in _unique_constraint_names(
            legacy_db, "credit_card_transactions"
        )

        upgrade_from(legacy_db, PREV_REVISION, "head")

        assert "bank_transactions_unique" not in _unique_constraint_names(
            legacy_db, "bank_transactions"
        )
        assert "credit_card_transactions_unique" not in _unique_constraint_names(
            legacy_db, "credit_card_transactions"
        )

    def test_duplicate_rows_insertable_after_upgrade(self, legacy_db):
        """Verify two rows sharing (provider, date, amount, id) insert post-upgrade."""
        upgrade_from(legacy_db, PREV_REVISION, "head")

        engine = sa.create_engine(legacy_db)
        try:
            with engine.begin() as conn:
                for desc in ("ATM #1", "ATM #2"):
                    conn.exec_driver_sql(
                        "INSERT INTO bank_transactions "
                        "(id, provider, date, amount, account_name, description, source) "
                        "VALUES ('', 'hapoalim', '2024-05-01', -18000.0, 'Main', ?, "
                        "'bank_transactions')",
                        (desc,),
                    )
                count = conn.exec_driver_sql(
                    "SELECT COUNT(*) FROM bank_transactions"
                ).scalar()
            assert count == 2
        finally:
            engine.dispose()

    def test_upgrade_idempotent_when_constraint_absent(self, db_url):
        """Verify upgrade is a no-op when tables lack the legacy constraint.

        Mirrors a fresh database created from the ORM models (no named unique
        constraint): the migration must not raise.
        """
        columns = (
            "(unique_id INTEGER PRIMARY KEY AUTOINCREMENT, id VARCHAR, "
            "provider VARCHAR, date VARCHAR, amount FLOAT)"
        )
        execute(
            db_url,
            f"CREATE TABLE bank_transactions {columns}",
            f"CREATE TABLE credit_card_transactions {columns}",
        )

        upgrade_from(db_url, PREV_REVISION, "head")

        assert _unique_constraint_names(db_url, "bank_transactions") == set()
