"""Tests for the migration that records the bank charge that paid each card row.

``backend.database.get_database_url`` is monkeypatched so Alembic's online
``env.py`` targets the throwaway file instead of the user's real data DB.
"""

import os

import sqlalchemy as sa
from alembic import command
from alembic.config import Config

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
ALEMBIC_DIR = os.path.join(PROJECT_ROOT, "backend", "alembic")

_LEGACY_TABLE = """
CREATE TABLE credit_card_transactions (
    unique_id INTEGER PRIMARY KEY,
    id VARCHAR,
    date VARCHAR,
    provider VARCHAR,
    account_name VARCHAR,
    account_number VARCHAR,
    description VARCHAR,
    amount FLOAT,
    category VARCHAR,
    tag VARCHAR,
    source VARCHAR,
    type VARCHAR,
    status VARCHAR,
    created_at DATETIME,
    updated_at DATETIME
)
"""


class TestAddPayingBankRow:
    """The column is added once and existing rows are kept as they were."""

    def test_existing_rows_start_unlinked(self, tmp_path, monkeypatch):
        """A stored purchase keeps every value and starts unlinked."""
        url = f"sqlite:///{tmp_path / 'cards.db'}"
        engine = sa.create_engine(url)
        with engine.begin() as conn:
            conn.exec_driver_sql(_LEGACY_TABLE)
            conn.exec_driver_sql(
                "INSERT INTO credit_card_transactions (id, date, provider, amount) "
                "VALUES ('p-1', '2026-08-20', 'isracard', -100.0)"
            )
        monkeypatch.setattr("backend.database.get_database_url", lambda *a, **k: url)
        cfg = Config()
        cfg.set_main_option("script_location", ALEMBIC_DIR)
        cfg.set_main_option("sqlalchemy.url", url)
        command.stamp(cfg, "a7c3e9f1b5d8")
        command.upgrade(cfg, "d2f4b6c8e0a3")
        command.upgrade(cfg, "d2f4b6c8e0a3")
        try:
            with engine.begin() as conn:
                rows = conn.exec_driver_sql(
                    "SELECT id, date, amount, paid_by_bank_id FROM credit_card_transactions"
                ).fetchall()
        finally:
            engine.dispose()

        assert [tuple(r) for r in rows] == [("p-1", "2026-08-20", -100.0, None)]
