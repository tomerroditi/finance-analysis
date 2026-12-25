"""Tests for the migration that tells apart closures a sync made."""

from alembic import command

from tests.backend.migrations.alembic_helpers import (
    column_names,
    execute,
    query,
    upgrade_from,
)

BEFORE = "8c5e1f7a3d29"
AFTER = "5b7d9e2c4a61"


class TestAddSyncClosure:
    """The column is added once, keeps existing rows, and downgrades cleanly."""

    def test_upgrade_twice_then_downgrade(self, db_url):
        """An existing investment survives with no closure recorded."""
        execute(
            db_url,
            "CREATE TABLE investments (id INTEGER PRIMARY KEY, name VARCHAR)",
            "INSERT INTO investments VALUES (1, 'Fund')",
        )

        upgrade_from(db_url, BEFORE, AFTER)
        cfg = upgrade_from(db_url, BEFORE, AFTER)

        assert column_names(db_url, "investments") == {"id", "name", "sync_closure"}
        assert query(db_url, "SELECT * FROM investments") == [(1, "Fund", None)]

        command.downgrade(cfg, BEFORE)
        assert column_names(db_url, "investments") == {"id", "name"}
