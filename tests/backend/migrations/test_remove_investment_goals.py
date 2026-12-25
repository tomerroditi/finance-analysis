"""Tests for the migration that removes investment goals.

Savings goals became cash only. Investment goals are deleted with their links
and allocations, the ``kind`` / ``funding_*`` columns are dropped, cash goals
survive untouched, and so does their ledger: a later revision turns it into
goal entries.
"""

import pytest

from tests.backend.migrations.alembic_helpers import execute, query, upgrade_from

PREV_REVISION = "ee9bb63e5eaf"
REVISION = "2a03db5febd7"

_SCHEMA = (
    "CREATE TABLE savings_goals (id INTEGER PRIMARY KEY, name TEXT, status TEXT, "
    "contribution_category TEXT, contribution_tags TEXT, kind TEXT, "
    "funding_category TEXT, funding_tags TEXT)",
    "CREATE TABLE savings_goal_allocations ("
    "id INTEGER PRIMARY KEY, goal_id INTEGER, year INTEGER, month INTEGER, "
    "amount REAL, source TEXT)",
    "CREATE TABLE savings_goal_links (id INTEGER PRIMARY KEY, goal_id INTEGER, "
    "source_type TEXT, source_id TEXT, source_table TEXT, link_type TEXT)",
)


@pytest.fixture
def goals_db(db_url):
    """Two cash goals (one closed) and two investment goals, one with funding."""
    execute(
        db_url,
        *_SCHEMA,
        "INSERT INTO savings_goals VALUES "
        "(1, 'Trip', 'active', NULL, NULL, 'cash', NULL, NULL), "
        "(2, 'Done', 'closed', NULL, NULL, NULL, NULL, NULL), "
        "(3, 'Yearly', 'active', 'Investments', NULL, 'investment', NULL, NULL), "
        "(4, 'Kickstart', 'active', 'Investments', NULL, 'investment', "
        "'Other Income', 'Kickstart')",
        "INSERT INTO savings_goal_allocations (goal_id, year, month, amount, source) "
        "VALUES (1, 2026, 1, 500, 'auto'), (2, 2025, 6, 300, 'auto'), "
        "(3, 2026, 1, 900, 'auto')",
        "INSERT INTO savings_goal_links (goal_id, source_type, source_id, "
        "source_table, link_type) VALUES "
        "(1, 'transaction', '7', 'bank_transactions', 'utilization'), "
        "(4, 'transaction', '8', 'bank_transactions', 'contribution')",
    )
    return db_url


class TestRemoveInvestmentGoals:
    """Investment goals go, cash goals stay, and the columns are dropped."""

    def test_investment_goals_are_deleted_with_their_rows(self, goals_db):
        """Both investment goals, funded or not, leave with links and allocations."""
        upgrade_from(goals_db, PREV_REVISION, REVISION)

        assert query(goals_db, "SELECT id FROM savings_goals ORDER BY id") == [(1,), (2,)]
        assert query(goals_db, "SELECT goal_id FROM savings_goal_links") == [(1,)]
        assert query(
            goals_db, "SELECT goal_id FROM savings_goal_allocations ORDER BY goal_id"
        ) == [(1,), (2,)]

    def test_the_investment_columns_are_dropped(self, goals_db):
        """``kind`` and the funding rule columns no longer exist."""
        upgrade_from(goals_db, PREV_REVISION, REVISION)

        columns = {row[1] for row in query(goals_db, "PRAGMA table_info(savings_goals)")}
        assert not columns & {"kind", "funding_category", "funding_tags"}
        assert {"name", "contribution_category", "contribution_tags"} <= columns

    def test_a_database_without_the_tables_is_left_alone(self, db_url):
        """A database that never had savings goals upgrades without error."""
        upgrade_from(db_url, PREV_REVISION, REVISION)
