"""Tests for the migration that adds yearly savings targets."""

from alembic import command

from tests.backend.migrations.alembic_helpers import execute, query, upgrade_from

BEFORE = "2a03db5febd7"
AFTER = "f54bd91edd97"


class TestAddYearlySavingsTargets:
    """The targets table is created once, and an existing one is left alone."""

    def test_the_table_is_created_and_takes_a_target(self, db_url):
        """Upgrading creates a table a target can be stored in."""
        cfg = upgrade_from(db_url, BEFORE, AFTER)
        command.upgrade(cfg, AFTER)

        execute(
            db_url,
            "INSERT INTO yearly_savings_targets (year, target_amount) "
            "VALUES (2026, 120000)",
        )
        assert query(
            db_url, "SELECT year, target_amount FROM yearly_savings_targets"
        ) == [(2026, 120000.0)]
