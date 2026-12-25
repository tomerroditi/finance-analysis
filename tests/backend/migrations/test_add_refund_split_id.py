"""Tests for the migration that lets a refund link cover one split part."""

from alembic import command

from tests.backend.migrations.alembic_helpers import (
    column_names,
    execute,
    query,
    upgrade_from,
)

BEFORE = "b7d9f1a3c5e2"
AFTER = "e3c5a7b9d1f2"


class TestAddRefundSplitId:
    """The column is added once, keeps existing links, and downgrades cleanly."""

    def test_upgrade_adds_column_and_keeps_links(self, db_url):
        """An existing link survives with no split part; a second upgrade is a no-op."""
        execute(
            db_url,
            "CREATE TABLE refund_links (id INTEGER PRIMARY KEY, pending_refund_id INTEGER, "
            "refund_transaction_id INTEGER, refund_source VARCHAR, amount FLOAT, "
            "created_at VARCHAR)",
            "INSERT INTO refund_links VALUES (1, 1, 7, 'bank_transactions', 50.0, NULL)",
        )

        upgrade_from(db_url, BEFORE, AFTER)
        cfg = upgrade_from(db_url, BEFORE, AFTER)

        assert "refund_split_id" in column_names(db_url, "refund_links")
        assert query(db_url, "SELECT id, amount, refund_split_id FROM refund_links") == [
            (1, 50.0, None)
        ]

        command.downgrade(cfg, BEFORE)
        assert "refund_split_id" not in column_names(db_url, "refund_links")
