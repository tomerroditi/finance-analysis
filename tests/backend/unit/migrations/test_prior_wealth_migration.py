"""Tests for the seed-investment-prior-wealth migration (b8d0f2a4c6e8)."""

from tests.backend.unit.migrations.migration_helpers import run_upgrade

MIGRATION = "b8d0f2a4c6e8_seed_investment_prior_wealth"


class TestPriorWealthMigration:
    """The prior-wealth seed migration is correct and idempotent."""

    def test_seeds_prior_wealth_and_drops_offset_rows(self, db_session):
        """Verify seeding from transactions, offset-row cleanup, and idempotency."""
        from backend.models.investment import Investment
        from backend.models.transaction import ManualInvestmentTransaction

        inv = Investment(
            name="Stocks", category="Investments", tag="Stocks", type="stocks",
            created_date="2024-01-01", is_closed=False, prior_wealth_amount=0.0,
        )
        db_session.add(inv)
        db_session.add(ManualInvestmentTransaction(
            id="1", date="2024-01-01", amount=-1000.0, description="Deposit",
            account_name="Stocks", provider="manual",
            source="manual_investment_transactions",
            category="Investments", tag="Stocks",
        ))
        # Legacy consolidated offset row that must be deleted.
        db_session.add(ManualInvestmentTransaction(
            id="2", date="2024-01-01", amount=1000.0, description="Prior Wealth",
            account_name="Prior Wealth", provider="manual",
            source="manual_investment_transactions",
            category="Other Income", tag="Prior Wealth",
        ))
        db_session.commit()

        # The second run must be a no-op, not an error.
        run_upgrade(db_session.connection(), MIGRATION, times=2)

        db_session.expire_all()
        refreshed = db_session.query(Investment).one()
        assert refreshed.prior_wealth_amount == 1000.0

        remaining = db_session.query(ManualInvestmentTransaction).all()
        assert [t.id for t in remaining] == ["1"]
