"""Tests for the migration that records where a bank balance came from."""

from alembic import command

from tests.backend.migrations.alembic_helpers import execute, query, upgrade_from

BEFORE = "31ce8f3f673d"
AFTER = "7c1e9a3b5d20"

_LEGACY_TABLE = """
CREATE TABLE bank_balances (
    id INTEGER PRIMARY KEY,
    provider VARCHAR NOT NULL,
    account_name VARCHAR NOT NULL,
    balance FLOAT NOT NULL,
    prior_wealth_amount FLOAT NOT NULL,
    last_manual_update VARCHAR,
    last_scrape_update VARCHAR,
    created_at DATETIME,
    updated_at DATETIME
)
"""


class TestAddScrapedBankBalanceColumns:
    """The columns are added once, and typed balances are marked manual."""

    def test_existing_balances_keep_their_values(self, db_url):
        """Nothing about a stored balance changes but the two new columns."""
        execute(
            db_url,
            _LEGACY_TABLE,
            "INSERT INTO bank_balances (provider, account_name, balance, "
            "prior_wealth_amount, last_manual_update) VALUES "
            "('hapoalim', 'Shir', 72604.54, 19450.86, '2026-07-10'), "
            "('leumi', 'Old', 100.0, 100.0, NULL)",
        )

        cfg = upgrade_from(db_url, BEFORE, AFTER)
        command.upgrade(cfg, AFTER)

        assert query(
            db_url,
            "SELECT provider, balance, prior_wealth_amount, balance_source, "
            "last_drift FROM bank_balances ORDER BY provider",
        ) == [
            ("hapoalim", 72604.54, 19450.86, "manual", None),
            ("leumi", 100.0, 100.0, None, None),
        ]
