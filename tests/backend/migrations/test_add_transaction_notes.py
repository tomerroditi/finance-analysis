"""Tests for the migration that gives every transaction a note.

``backend.database.get_database_url`` is monkeypatched so Alembic's online
``env.py`` targets the throwaway file instead of the user's real data DB.
"""

import os

import sqlalchemy as sa
from alembic import command
from alembic.config import Config

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
ALEMBIC_DIR = os.path.join(PROJECT_ROOT, "backend", "alembic")

_TRANSACTION_TABLES = (
    "bank_transactions",
    "credit_card_transactions",
    "cash_transactions",
    "manual_investment_transactions",
    "insurance_transactions",
)

_LEGACY_TRANSACTIONS = """
CREATE TABLE {table} (
    unique_id INTEGER PRIMARY KEY AUTOINCREMENT,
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

_LEGACY_SOURCE_NOTES = """
CREATE TABLE refund_source_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    refund_source VARCHAR NOT NULL,
    refund_transaction_id INTEGER NOT NULL,
    note VARCHAR NOT NULL,
    created_at DATETIME,
    updated_at DATETIME,
    CONSTRAINT uq_refund_source_note UNIQUE (refund_source, refund_transaction_id)
)
"""

_LONG_NOTE = "refund " * 20


def _config(url: str) -> Config:
    """Return an Alembic config aimed at ``url``."""
    cfg = Config()
    cfg.set_main_option("script_location", ALEMBIC_DIR)
    cfg.set_main_option("sqlalchemy.url", url)
    return cfg


def _upgrade(tmp_path, monkeypatch, *, with_source_notes: bool = True) -> sa.Engine:
    """Build the pre-migration tables with a few rows and upgrade them twice."""
    url = f"sqlite:///{tmp_path / 'notes.db'}"
    engine = sa.create_engine(url)
    with engine.begin() as conn:
        for table in _TRANSACTION_TABLES:
            conn.exec_driver_sql(_LEGACY_TRANSACTIONS.format(table=table))
            conn.exec_driver_sql(f"CREATE INDEX ix_{table}_date ON {table} (date)")
        # unique_id 1 exists in both tables: the per-table id alone is ambiguous.
        conn.exec_driver_sql(
            "INSERT INTO bank_transactions (id, date, description, amount, source) "
            "VALUES ('b1', '2026-01-05', 'Refund A', 50.0, 'bank_transactions'), "
            "('b2', '2026-01-06', 'Refund B', 20.0, 'bank_transactions'), "
            "('b3', '2026-01-07', 'Untouched', -9.0, 'bank_transactions')"
        )
        conn.exec_driver_sql(
            "INSERT INTO credit_card_transactions (id, date, description, amount, source) "
            "VALUES ('c1', '2026-01-05', 'Card refund', 30.0, 'credit_card_transactions')"
        )
        if with_source_notes:
            conn.exec_driver_sql(_LEGACY_SOURCE_NOTES)
            conn.exec_driver_sql(
                "INSERT INTO refund_source_notes "
                "(refund_source, refund_transaction_id, note) VALUES "
                "('bank_transactions', 1, 'Gett support credit'), "
                # The service spelling older rows were stored under.
                f"('banks', 2, '{_LONG_NOTE}'), "
                "('credit_card_transactions', 1, '  store\n credit  '), "
                # Points at a transaction that no longer exists.
                "('bank_transactions', 99, 'orphan')"
            )
    monkeypatch.setattr("backend.database.get_database_url", lambda *a, **k: url)
    cfg = _config(url)
    command.stamp(cfg, "b2d4f6a8c0e1")
    command.upgrade(cfg, "c4e6a8b0d2f3")
    command.stamp(cfg, "b2d4f6a8c0e1")
    command.upgrade(cfg, "c4e6a8b0d2f3")
    return engine


class TestAddTransactionNotes:
    """Every transaction table gains ``note``; refund-source notes move into it."""

    def test_every_transaction_table_gains_a_note_column(self, tmp_path, monkeypatch):
        """All five tables have the column, and it starts out empty."""
        engine = _upgrade(tmp_path, monkeypatch, with_source_notes=False)
        try:
            inspector = sa.inspect(engine)
            for table in _TRANSACTION_TABLES:
                columns = {c["name"] for c in inspector.get_columns(table)}
                assert "note" in columns, table
                indexes = {i["name"] for i in inspector.get_indexes(table)}
                assert f"ix_{table}_date" in indexes, table
            with engine.begin() as conn:
                notes = conn.exec_driver_sql(
                    "SELECT note FROM bank_transactions"
                ).fetchall()
        finally:
            engine.dispose()

        assert [n[0] for n in notes] == [None, None, None]

    def test_refund_source_notes_move_onto_their_transactions(self, tmp_path, monkeypatch):
        """Each note lands on the row of its own table, whole, and the side table goes."""
        engine = _upgrade(tmp_path, monkeypatch)
        try:
            with engine.begin() as conn:
                bank = conn.exec_driver_sql(
                    "SELECT id, note FROM bank_transactions ORDER BY unique_id"
                ).fetchall()
                card = conn.exec_driver_sql(
                    "SELECT id, note FROM credit_card_transactions"
                ).fetchall()
            tables = set(sa.inspect(engine).get_table_names())
        finally:
            engine.dispose()

        assert [tuple(r) for r in bank] == [
            ("b1", "Gett support credit"),
            ("b2", _LONG_NOTE.strip()),
            ("b3", None),
        ]
        assert [tuple(r) for r in card] == [("c1", "store credit")]
        assert "refund_source_notes" not in tables

    def test_downgrade_drops_the_column(self, tmp_path, monkeypatch):
        """Downgrading leaves the transaction tables as they were."""
        engine = _upgrade(tmp_path, monkeypatch)
        try:
            command.downgrade(_config(str(engine.url)), "b2d4f6a8c0e1")
            inspector = sa.inspect(engine)
            for table in _TRANSACTION_TABLES:
                columns = {c["name"] for c in inspector.get_columns(table)}
                assert "note" not in columns, table
            with engine.begin() as conn:
                count = conn.exec_driver_sql(
                    "SELECT COUNT(*) FROM bank_transactions"
                ).scalar()
        finally:
            engine.dispose()

        assert count == 3
