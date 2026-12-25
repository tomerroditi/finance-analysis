"""Tests for upgrading savings goals across several versions in one start.

The "restate the ledger" revisions emptied open goals' allocation rows for an
engine to recompute on the next read. An install that skips versions runs them
together with the revision that turns those rows into goal entries, with no
read in between, so they must leave the rows alone.

``backend.database.get_database_url`` is monkeypatched so Alembic's online
``env.py`` targets the throwaway file instead of the user's real data DB.
"""

import os

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from sqlalchemy.orm import Session

from backend.models.base import Base
from backend.services.savings_goals import SavingsGoalService

PROJECT_ROOT = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..")
)
ALEMBIC_DIR = os.path.join(PROJECT_ROOT, "backend", "alembic")

ENGINE_REVISION = "a3e5c7b9d1f4"
RESTATE_REVISIONS = (
    "1f504bcccd13",
    "6950d212e44e",
    "926a3d40c807",
    "174ab4bac7b9",
    "5741e10f9f9a",
    "bed2598a9609",
    "ee9bb63e5eaf",
    "2a03db5febd7",
)

_OLD_SCHEMA = (
    "CREATE TABLE savings_goals (id INTEGER PRIMARY KEY, name TEXT NOT NULL, "
    "target_amount REAL NOT NULL, opening_balance REAL NOT NULL DEFAULT 0, "
    "priority INTEGER NOT NULL DEFAULT 0, monthly_cap REAL, start_month TEXT, "
    "target_date TEXT, contribution_category TEXT, contribution_tags TEXT, "
    "utilization_category TEXT, utilization_tags TEXT, "
    "status TEXT NOT NULL DEFAULT 'active', closed_month TEXT, notes TEXT, "
    "created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL)",
    "CREATE TABLE savings_goal_allocations (id INTEGER PRIMARY KEY, "
    "goal_id INTEGER NOT NULL, year INTEGER NOT NULL, month INTEGER NOT NULL, "
    "amount REAL NOT NULL, source TEXT NOT NULL, "
    "created_at DATETIME, updated_at DATETIME)",
)

_NOW = "'2026-01-05 10:00:00'"

_OLD_ROWS = (
    "INSERT INTO savings_goals (id, name, target_amount, opening_balance, "
    "priority, start_month, status, closed_month, created_at, updated_at) VALUES "
    f"(1, 'Trip', 5000, 1000, 0, '2026-01', 'active', NULL, {_NOW}, {_NOW}), "
    f"(2, 'Car', 9000, 0, 1, '2025-12', 'closed', '2026-01', {_NOW}, {_NOW})",
    "INSERT INTO savings_goal_allocations (goal_id, year, month, amount, source) "
    "VALUES (1, 2026, 1, 300, 'auto'), (1, 2026, 2, -120.5, 'auto'), "
    "(2, 2025, 12, 400, 'auto')",
)

_ENTRIES_SQL = (
    "SELECT goal_id, date, amount, source FROM savings_goal_entries "
    "ORDER BY goal_id, date, amount"
)

_KEPT = [
    (1, "2026-01-01", 300.0, "migrated"),
    (1, "2026-01-01", 1000.0, "migrated"),
    (1, "2026-02-01", -120.5, "migrated"),
    (2, "2025-12-01", 400.0, "migrated"),
]


def _config(url: str) -> Config:
    """Build an Alembic Config pointed at the project's migration env."""
    cfg = Config()
    cfg.set_main_option("script_location", ALEMBIC_DIR)
    cfg.set_main_option("sqlalchemy.url", url)
    return cfg


def _query(url: str, sql: str) -> list[tuple]:
    """Run one read query against the throwaway database."""
    engine = sa.create_engine(url)
    try:
        with engine.connect() as conn:
            return [tuple(row) for row in conn.exec_driver_sql(sql).fetchall()]
    finally:
        engine.dispose()


@pytest.fixture
def old_db(tmp_path, monkeypatch):
    """An install from the allocation-engine era, after startup's ``create_all``."""
    url = f"sqlite:///{tmp_path / 'old.db'}"
    engine = sa.create_engine(url)
    with engine.begin() as conn:
        for statement in (*_OLD_SCHEMA, *_OLD_ROWS):
            conn.exec_driver_sql(statement)
    Base.metadata.create_all(engine)
    engine.dispose()
    monkeypatch.setattr("backend.database.get_database_url", lambda *a, **k: url)
    return url


class TestUpgradeAcrossTheRestatements:
    """An upgrade that skips versions keeps every goal's money."""

    @pytest.mark.parametrize("last_run", [ENGINE_REVISION, *RESTATE_REVISIONS])
    def test_goals_keep_what_they_held(self, old_db, last_run):
        """One ``upgrade head`` from any older revision keeps the stored ledger."""
        cfg = _config(old_db)
        command.stamp(cfg, last_run)
        command.upgrade(cfg, "head")

        assert _query(old_db, _ENTRIES_SQL) == _KEPT

    def test_the_app_shows_the_kept_money(self, old_db):
        """The goal service reads the same holding off the upgraded database."""
        cfg = _config(old_db)
        command.stamp(cfg, ENGINE_REVISION)
        command.upgrade(cfg, "head")

        engine = sa.create_engine(old_db)
        try:
            with Session(engine) as db:
                goals = {g["name"]: g for g in SavingsGoalService(db).get_all()}
        finally:
            engine.dispose()
        assert goals["Trip"]["available"] == 1179.5

    def test_a_database_already_past_them_is_untouched(self, old_db):
        """Starting again on an upgraded database changes no goal or entry."""
        cfg = _config(old_db)
        command.stamp(cfg, ENGINE_REVISION)
        command.upgrade(cfg, "head")
        engine = sa.create_engine(old_db)
        with engine.begin() as conn:
            conn.exec_driver_sql("DELETE FROM savings_goal_entries WHERE goal_id = 1")
        engine.dispose()
        goals = _query(old_db, "SELECT * FROM savings_goals")
        entries = _query(old_db, "SELECT * FROM savings_goal_entries")

        command.upgrade(cfg, "head")

        assert _query(old_db, "SELECT * FROM savings_goals") == goals
        assert _query(old_db, "SELECT * FROM savings_goal_entries") == entries
