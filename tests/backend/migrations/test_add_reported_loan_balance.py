"""Tests for the migration that keeps a loan's provider-reported balance."""

from alembic import command

from tests.backend.migrations.alembic_helpers import (
    column_names,
    execute,
    query,
    upgrade_from,
)

BEFORE = "e5f7a9b1c3d6"
AFTER = "8c5e1f7a3d29"
ADDED = {"reported_balance", "reported_balance_date"}


class TestAddReportedLoanBalance:
    """The columns are added once, keep existing loans, and downgrade cleanly."""

    def test_upgrade_twice_then_downgrade(self, db_url):
        """An existing loan survives with no reported balance."""
        execute(
            db_url,
            "CREATE TABLE liabilities (id INTEGER PRIMARY KEY, name VARCHAR)",
            "INSERT INTO liabilities VALUES (1, 'Car')",
        )

        upgrade_from(db_url, BEFORE, AFTER)
        cfg = upgrade_from(db_url, BEFORE, AFTER)

        assert column_names(db_url, "liabilities") == {"id", "name"} | ADDED
        assert query(db_url, "SELECT * FROM liabilities") == [(1, "Car", None, None)]

        command.downgrade(cfg, BEFORE)
        assert column_names(db_url, "liabilities") == {"id", "name"}
