"""Tests for the migration repairing ``retirement_goals``' missing columns.

Two earlier revisions guarded on ``retirement_goal`` (singular) while the
table is ``retirement_goals``, so both silently took their "table absent"
branch and were stamped as applied without adding anything. Every database
created before them is missing four columns the ORM maps, which makes
``GET /api/retirement/goal`` and ``/api/retirement/projections`` 500 with
``no such column: retirement_goals.monthly_income``.
"""

import pytest
import sqlalchemy as sa
from alembic import command

from tests.backend.migrations.alembic_helpers import (
    column_names,
    execute,
    query,
    upgrade_from,
)

PREV_REVISION = "c5b7e9d1f3a8"
REVISION = "e7a9c1b3d5f8"

REPAIRED_COLUMNS = {
    "monthly_income",
    "net_worth_override",
    "monthly_expenses_override",
    "total_investments_override",
}

# The table exactly as an affected database holds it: every column the model
# declared before the two mistyped revisions, and none of the four they were
# supposed to add.
_SCHEMA = """
CREATE TABLE retirement_goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    current_age INTEGER NOT NULL,
    gender TEXT NOT NULL DEFAULT 'male',
    target_retirement_age INTEGER NOT NULL DEFAULT 50,
    life_expectancy INTEGER NOT NULL DEFAULT 90,
    monthly_expenses_in_retirement REAL NOT NULL,
    inflation_rate REAL NOT NULL DEFAULT 0.025,
    expected_return_rate REAL NOT NULL DEFAULT 0.04,
    withdrawal_rate REAL NOT NULL DEFAULT 0.035,
    pension_monthly_payout_estimate REAL NOT NULL DEFAULT 0.0,
    keren_hishtalmut_balance REAL NOT NULL DEFAULT 0.0,
    keren_hishtalmut_monthly_contribution REAL NOT NULL DEFAULT 0.0,
    bituach_leumi_eligible INTEGER NOT NULL DEFAULT 1,
    bituach_leumi_monthly_estimate REAL NOT NULL DEFAULT 2800.0,
    other_passive_income REAL NOT NULL DEFAULT 0.0,
    created_at TEXT,
    updated_at TEXT
);
"""


@pytest.fixture
def affected_db(db_url):
    """A database shaped like one the mistyped revisions skipped over."""
    execute(
        db_url,
        _SCHEMA,
        "INSERT INTO retirement_goals "
        "(current_age, monthly_expenses_in_retirement) VALUES (35, 18000.0)",
    )
    return db_url


class TestRepairRetirementGoalsColumns:
    """Tests for restoring the four columns the mistyped revisions never added."""

    def test_existing_goal_survives_the_repair(self, affected_db):
        """The table is altered, not rebuilt from scratch — the row stays."""
        upgrade_from(affected_db, PREV_REVISION, REVISION)

        assert query(
            affected_db,
            "SELECT current_age, monthly_expenses_in_retirement FROM retirement_goals",
        ) == [(35, 18000.0)]

    def test_repaired_columns_are_nullable(self, affected_db):
        """Existing rows have no value for them, so they must accept NULL."""
        upgrade_from(affected_db, PREV_REVISION, REVISION)

        engine = sa.create_engine(affected_db)
        try:
            columns = {
                c["name"]: c for c in sa.inspect(engine).get_columns("retirement_goals")
            }
        finally:
            engine.dispose()

        for name in REPAIRED_COLUMNS:
            assert columns[name]["nullable"] is True

    def test_rerunning_on_a_healthy_database_is_a_no_op(self, affected_db):
        """A fresh install already has the columns; the repair must not fail."""
        cfg = upgrade_from(affected_db, PREV_REVISION, REVISION)

        command.downgrade(cfg, PREV_REVISION)
        command.upgrade(cfg, REVISION)

        assert REPAIRED_COLUMNS <= column_names(affected_db, "retirement_goals")

    def test_missing_table_is_not_an_error(self, db_url):
        """A partial database with no such table has nothing to repair."""
        upgrade_from(db_url, PREV_REVISION, REVISION)

        assert query(
            db_url, "SELECT name FROM sqlite_master WHERE name = 'retirement_goals'"
        ) == []
