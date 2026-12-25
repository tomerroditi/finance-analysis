"""Tests for the migration that adds an account's storage mode.

``backend.database.get_database_url`` is monkeypatched so Alembic's online
``env.py`` targets the throwaway file instead of the user's real data DB.
"""

import os

import sqlalchemy as sa
from alembic import command
from alembic.config import Config

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
BEFORE = "5b7d9e2c4a61"
AFTER = "6c8e0a2b4d73"
ADDED = {"storage_mode"}


def _columns(url: str) -> set[str]:
    """Return the ``credentials`` column names."""
    engine = sa.create_engine(url)
    try:
        return {c["name"] for c in sa.inspect(engine).get_columns("credentials")}
    finally:
        engine.dispose()


class TestAddStorageMode:
    """The column is added once, keeps existing rows, and downgrades cleanly."""

    def test_upgrade_twice_then_downgrade(self, tmp_path, monkeypatch):
        """An existing account survives as one that saves everything."""
        url = f"sqlite:///{tmp_path / 'credentials.db'}"
        engine = sa.create_engine(url)
        with engine.begin() as conn:
            conn.exec_driver_sql(
                "CREATE TABLE credentials (id INTEGER PRIMARY KEY, provider VARCHAR)"
            )
            conn.exec_driver_sql("INSERT INTO credentials VALUES (1, 'leumi')")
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

        assert _columns(url) == {"id", "provider"} | ADDED
        engine = sa.create_engine(url)
        try:
            with engine.begin() as conn:
                [row] = conn.exec_driver_sql("SELECT * FROM credentials").fetchall()
        finally:
            engine.dispose()
        assert tuple(row) == (1, "leumi", "all")

        command.downgrade(cfg, BEFORE)
        assert _columns(url) == {"id", "provider"}
