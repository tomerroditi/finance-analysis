"""Tests for the migration that keeps a loan's provider-reported balance.

``backend.database.get_database_url`` is monkeypatched so Alembic's online
``env.py`` targets the throwaway file instead of the user's real data DB.
"""

import os

import sqlalchemy as sa
from alembic import command
from alembic.config import Config

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
BEFORE = "e5f7a9b1c3d6"
AFTER = "8c5e1f7a3d29"
ADDED = {"reported_balance", "reported_balance_date"}


def _columns(url: str) -> set[str]:
    """Return the ``liabilities`` column names."""
    engine = sa.create_engine(url)
    try:
        return {c["name"] for c in sa.inspect(engine).get_columns("liabilities")}
    finally:
        engine.dispose()


class TestAddReportedLoanBalance:
    """The columns are added once, keep existing loans, and downgrade cleanly."""

    def test_upgrade_twice_then_downgrade(self, tmp_path, monkeypatch):
        """An existing loan survives with no reported balance."""
        url = f"sqlite:///{tmp_path / 'loans.db'}"
        engine = sa.create_engine(url)
        with engine.begin() as conn:
            conn.exec_driver_sql(
                "CREATE TABLE liabilities (id INTEGER PRIMARY KEY, name VARCHAR)"
            )
            conn.exec_driver_sql("INSERT INTO liabilities VALUES (1, 'Car')")
        engine.dispose()
        monkeypatch.setattr("backend.database.get_database_url", lambda *a, **k: url)
        cfg = Config()
        cfg.set_main_option(
            "script_location", os.path.join(PROJECT_ROOT, "backend", "alembic")
        )
        cfg.set_main_option("sqlalchemy.url", url)
        command.stamp(cfg, BEFORE)

        command.upgrade(cfg, AFTER)
        command.stamp(cfg, BEFORE)
        command.upgrade(cfg, AFTER)

        assert _columns(url) == {"id", "name"} | ADDED
        engine = sa.create_engine(url)
        try:
            with engine.begin() as conn:
                [row] = conn.exec_driver_sql("SELECT * FROM liabilities").fetchall()
        finally:
            engine.dispose()
        assert tuple(row) == (1, "Car", None, None)

        command.downgrade(cfg, BEFORE)
        assert _columns(url) == {"id", "name"}
