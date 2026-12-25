"""Tests for the migration that tells apart closures a sync made.

``backend.database.get_database_url`` is monkeypatched so Alembic's online
``env.py`` targets the throwaway file instead of the user's real data DB.
"""

import os

import sqlalchemy as sa
from alembic import command
from alembic.config import Config

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
BEFORE = "8c5e1f7a3d29"
AFTER = "5b7d9e2c4a61"
ADDED = {"sync_closure"}


def _columns(url: str) -> set[str]:
    """Return the ``investments`` column names."""
    engine = sa.create_engine(url)
    try:
        return {c["name"] for c in sa.inspect(engine).get_columns("investments")}
    finally:
        engine.dispose()


class TestAddSyncClosure:
    """The column is added once, keeps existing rows, and downgrades cleanly."""

    def test_upgrade_twice_then_downgrade(self, tmp_path, monkeypatch):
        """An existing investment survives with no closure recorded."""
        url = f"sqlite:///{tmp_path / 'investments.db'}"
        engine = sa.create_engine(url)
        with engine.begin() as conn:
            conn.exec_driver_sql(
                "CREATE TABLE investments (id INTEGER PRIMARY KEY, name VARCHAR)"
            )
            conn.exec_driver_sql("INSERT INTO investments VALUES (1, 'Fund')")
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
                [row] = conn.exec_driver_sql("SELECT * FROM investments").fetchall()
        finally:
            engine.dispose()
        assert tuple(row) == (1, "Fund", None)

        command.downgrade(cfg, BEFORE)
        assert _columns(url) == {"id", "name"}
