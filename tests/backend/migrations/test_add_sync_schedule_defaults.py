"""Tests for the migration that adds the default automatic-sync schedule."""

import os

import sqlalchemy as sa
from alembic import command
from alembic.config import Config

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
BEFORE = "b9e1a3c5d7f0"
AFTER = "a7c9e1b3d5f8"


def _tables(url: str) -> list[str]:
    """Return the database's table names."""
    engine = sa.create_engine(url)
    try:
        return sa.inspect(engine).get_table_names()
    finally:
        engine.dispose()


class TestAddSyncScheduleDefaults:
    """The table is added once and removed on downgrade."""

    def test_upgrade_twice_then_downgrade(self, tmp_path, monkeypatch):
        """Running the upgrade over an existing table changes nothing."""
        url = f"sqlite:///{tmp_path / 'schedules.db'}"
        monkeypatch.setattr("backend.database.get_database_url", lambda *a, **k: url)
        cfg = Config()
        cfg.set_main_option("script_location", os.path.join(PROJECT_ROOT, "backend", "alembic"))
        cfg.set_main_option("sqlalchemy.url", url)
        command.stamp(cfg, BEFORE)
        command.upgrade(cfg, AFTER)
        command.stamp(cfg, BEFORE)
        command.upgrade(cfg, AFTER)
        assert "sync_schedule_defaults" in _tables(url)

        command.downgrade(cfg, BEFORE)
        assert "sync_schedule_defaults" not in _tables(url)
