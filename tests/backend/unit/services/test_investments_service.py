"""Tests for InvestmentsService using real in-memory SQLite database."""

from datetime import date, timedelta

import pandas as pd
import pytest

from backend.errors import ValidationException
from backend.models.insurance_account import InsuranceAccount
from backend.models.investment import Investment as InvestmentModel
from backend.models.transaction import (
    BankTransaction,
    InsuranceTransaction,
    ManualInvestmentTransaction,
)
from backend.services.investments import InvestmentsService
from backend.services.transactions_service import TransactionsService


class TestInvestmentsServiceCRUD:
    """Tests for InvestmentsService CRUD operations."""

    def test_create_investment(self, db_session):
        """Verify creating an investment persists it in the database."""
        service = InvestmentsService(db_session)
        service.create_investment(
            category="Investments",
            tag="New Fund",
            type_="etf",
            name="Vanguard Total Market",
            interest_rate=5.0,
            interest_rate_type="variable",
        )

        investments = service.get_all_investments()
        assert len(investments) == 1
        created = investments[0]
        assert created["name"] == "Vanguard Total Market"
        assert created["type"] == "etf"
        assert created["category"] == "Investments"
        assert created["tag"] == "New Fund"
        assert created["interest_rate"] == 5.0

    def test_get_all_investments(self, db_session, seed_investments):
        """Verify listing investments returns dicts and excludes closed by default."""
        service = InvestmentsService(db_session)
        investments = service.get_all_investments(include_closed=False)

        # Only stock_fund is open; bond_fund is closed
        assert len(investments) == 1
        assert investments[0]["name"] == "Migdal S&P 500 Fund"

        # With include_closed=True, both should appear
        all_investments = service.get_all_investments(include_closed=True)
        assert len(all_investments) == 2

    def test_get_investment_by_id(self, db_session, seed_investments):
        """Verify retrieving a single investment by ID returns correct data."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        result = service.get_investment(stock_fund.id)

        assert result["name"] == "Migdal S&P 500 Fund"
        assert result["type"] == "mutual_fund"
        assert result["interest_rate"] == 7.5
        assert result["is_closed"] == 0

    def test_close_and_reopen(self, db_session, seed_investments):
        """Verify close sets is_closed=1 and reopen restores is_closed=0."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]

        # Close the investment
        service.close_investment(stock_fund.id, closed_date="2025-12-31")
        closed = service.get_investment(stock_fund.id)
        assert closed["is_closed"] == 1
        assert closed["closed_date"] == "2025-12-31"

        # Reopen it
        service.reopen_investment(stock_fund.id)
        reopened = service.get_investment(stock_fund.id)
        assert reopened["is_closed"] == 0
        assert reopened["closed_date"] is None

    def test_delete_investment(self, db_session, seed_investments):
        """Verify deletion removes the investment from the database."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]

        service.delete_investment(stock_fund.id)

        # Only the bond_fund should remain
        remaining = service.get_all_investments(include_closed=True)
        assert len(remaining) == 1
        assert remaining[0]["name"] == "Psagot Government Bond"


class TestInvestmentsServiceCalculations:
    """Tests for InvestmentsService calculation and analysis methods."""

    def test_calculate_current_balance(self, db_session, seed_investments):
        """Verify balance = -(sum of transactions) for an open investment.

        Stock fund has transactions: -10000 + -2000 = -12000
        Balance = -(-12000) = 12000
        """
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]

        balance = service.calculate_current_balance(stock_fund.id)
        assert balance == 12000.0

    def test_calculate_profit_loss(self, db_session, seed_investments):
        """Verify deposits, withdrawals, and ROI calculation for the bond fund.

        Bond fund (closed):
        - Deposits: abs(-5000) = 5000
        - Withdrawals: 5160
        - Profit = 5160 - 5000 = 160
        - ROI = ((5160 / 5000) - 1) * 100 = 3.2%
        """
        service = InvestmentsService(db_session)
        bond_fund = seed_investments["investments"][1]

        metrics = service.calculate_profit_loss(bond_fund.id)

        assert metrics["total_deposits"] == 5000.0
        assert metrics["total_withdrawals"] == 5160.0
        assert metrics["current_balance"] == 0.0  # closed investment
        assert metrics["absolute_profit_loss"] == pytest.approx(160.0)
        assert metrics["roi_percentage"] == pytest.approx(3.2)
        assert metrics["cagr_percentage"] == pytest.approx(3.2, abs=0.01)
        assert metrics["first_transaction_date"] == "2023-01-10"

    @pytest.mark.parametrize(
        ("held_days", "annualised"), [(0, False), (30, False), (364, False), (366, True)]
    )
    def test_cagr_needs_a_year_of_holding(self, db_session, held_days, annualised):
        """Verify a return is annualised only once it was earned over a year."""
        service = InvestmentsService(db_session)
        service.create_investment(
            category="Investments", tag="Young Fund", type_="etf", name="Young Fund"
        )
        inv_id = service.get_all_investments()[0]["id"]
        today = date.today()
        db_session.add(ManualInvestmentTransaction(
            id="young_1", date=(today - timedelta(days=held_days)).isoformat(),
            account_name="Broker", description="Deposit", amount=-1000.0,
            category="Investments", tag="Young Fund",
            source="manual_investment_transactions", type="normal",
            status="completed", provider="manual_investments",
        ))
        db_session.commit()
        service.create_balance_snapshot(inv_id, today.isoformat(), 1100.0)

        metrics = service.calculate_profit_loss(inv_id)

        assert metrics["roi_percentage"] == pytest.approx(10.0)
        if annualised:
            assert metrics["cagr_percentage"] == pytest.approx(10.0, abs=0.1)
        else:
            assert metrics["cagr_percentage"] is None

    def test_calculate_balance_over_time(self, db_session, seed_investments):
        """Verify balance series returns correct balances at key dates."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]

        history = service.calculate_balance_over_time(
            stock_fund.id,
            start_date="2023-06-14",
            end_date="2024-01-16",
        )

        assert len(history) > 0

        # Build a lookup for easy assertion
        balance_by_date = {entry["date"]: entry["balance"] for entry in history}

        # Before first deposit: balance should be 0
        assert balance_by_date["2023-06-14"] == 0.0

        # On first deposit date (-10000): balance = 10000
        assert balance_by_date["2023-06-15"] == 10000.0

        # After second deposit (-2000 on 2024-01-15): balance = 12000
        assert balance_by_date["2024-01-15"] == 12000.0
        assert balance_by_date["2024-01-16"] == 12000.0

    def test_calculate_balance_over_time_closed_stops_at_last_transaction(
        self, db_session, seed_investments
    ):
        """Verify closed investment balance history ends at last transaction date."""
        service = InvestmentsService(db_session)
        bond_fund = seed_investments["investments"][1]

        # Bond fund is closed. Last transaction is 2024-01-10.
        # Request history far beyond that — should stop at 2024-01-10.
        history = service.calculate_balance_over_time(
            bond_fund.id,
            start_date="2023-01-01",
            end_date="2025-12-31",
        )

        assert len(history) > 0
        last_date = history[-1]["date"]
        assert last_date == "2024-01-10"

    def test_get_total_values_at_dates_transaction_based(
        self, db_session, seed_investments
    ):
        """Verify batch valuation matches per-date resolution with no snapshots.

        Stock fund txns: -10000 @ 2023-06-15, -2000 @ 2024-01-15.
        Bond fund txns: -5000 @ 2023-01-10, +5160 @ 2024-01-10.
        Balance per investment is -(sum of amounts up to the date).
        """
        service = InvestmentsService(db_session)
        dates = ["2023-01-01", "2023-06-15", "2024-01-10", "2024-01-15"]

        totals = service.get_total_values_at_dates(dates)

        assert totals["2023-01-01"] == 0.0  # before any transaction
        assert totals["2023-06-15"] == 15000.0  # stock 10000 + bond 5000
        assert totals["2024-01-10"] == pytest.approx(10000.0)  # bond closed: 0
        assert totals["2024-01-15"] == pytest.approx(12000.0)

        # A single-date call must agree with the batch call, entry for entry.
        for d in dates:
            assert service.get_total_values_at_dates([d])[d] == pytest.approx(totals[d])

    def test_get_total_values_at_dates_snapshot_first(
        self, db_session, seed_investments
    ):
        """Verify batch valuation carries a snapshot forward over later deposits.

        A snapshot on 2023-12-31 replaces the stock fund's transaction-based
        balance and is then carried forward by the transactions recorded
        after it; dates before the snapshot still fall back to the
        transaction calculation.
        """
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.snapshots_repo.upsert_snapshot(
            stock_fund.id, date="2023-12-31", balance=11000.0, source="manual"
        )

        totals = service.get_total_values_at_dates(
            ["2023-06-15", "2023-12-31", "2024-01-15"]
        )

        # Before the snapshot: transaction-based (stock 10000 + bond 5000).
        assert totals["2023-06-15"] == 15000.0
        # On the snapshot date: stock snapshot 11000 + bond txns 5000.
        assert totals["2023-12-31"] == pytest.approx(16000.0)
        # After the snapshot: stock snapshot 11000 carried forward over the
        # 2024-01-15 deposit of 2000; the bond fund closed at zero.
        assert totals["2024-01-15"] == pytest.approx(13000.0)

    def test_get_total_values_at_dates_empty_inputs(self, db_session):
        """Verify empty date list and empty portfolio both return safe defaults."""
        service = InvestmentsService(db_session)
        assert service.get_total_values_at_dates([]) == {}
        assert service.get_total_values_at_dates(["2024-01-01"]) == {"2024-01-01": 0.0}

    def test_get_portfolio_overview(self, db_session, seed_investments):
        """Verify portfolio totals reflect open only; allocation includes all, with sparkline data."""
        service = InvestmentsService(db_session)

        overview = service.get_portfolio_overview()

        # Only stock_fund is open with balance 12000
        assert overview["total_value"] == 12000.0

        # total_deposits for stock fund = 12000, total_withdrawals = 0
        # total_profit = 12000 - (12000 - 0) = 0
        assert overview["total_profit"] == 0.0

        # ROI = ((12000 / 12000) - 1) * 100 = 0%
        assert overview["portfolio_roi"] == pytest.approx(0.0)

        # Allocation includes both open and closed investments
        assert len(overview["allocation"]) == 2
        stock = next(a for a in overview["allocation"] if a["name"] == "Migdal S&P 500 Fund")
        assert stock["balance"] == 12000.0
        assert stock["type"] == "mutual_fund"
        assert stock["id"] == seed_investments["investments"][0].id
        assert stock["total_deposits"] == 12000.0
        assert stock["total_withdrawals"] == 0.0
        assert isinstance(stock["history"], list)
        assert len(stock["history"]) > 0

    def test_get_portfolio_overview_empty(self, db_session):
        """Verify empty portfolio returns zeros and empty allocation."""
        service = InvestmentsService(db_session)

        overview = service.get_portfolio_overview()

        assert overview["total_value"] == 0.0
        assert overview["total_profit"] == 0.0
        assert overview["portfolio_roi"] == 0.0
        assert overview["allocation"] == []

    def test_get_portfolio_overview_roi_counts_withdrawals_as_returned(self, db_session):
        """Verify partial withdrawals from an open investment don't read as a loss.

        Deposit 1000, withdraw 400, 600 left: nothing gained or lost, so the
        portfolio ROI is 0% — matching the investment's own ROI — not
        600 / 1000 - 1 = -40%.
        """
        service = InvestmentsService(db_session)
        service.create_investment(
            category="Investments",
            tag="Broker",
            type_="brokerage_account",
            name="Broker",
            interest_rate_type="variable",
        )
        for i, (day, amount) in enumerate([("2024-01-01", -1000.0), ("2024-06-01", 400.0)]):
            db_session.add(ManualInvestmentTransaction(
                id=f"roi_txn_{i}",
                date=day,
                provider="manual_investments",
                account_name="Broker",
                description="flow",
                amount=amount,
                category="Investments",
                tag="Broker",
                source="manual_investment_transactions",
                type="normal",
            ))
        db_session.commit()

        overview = service.get_portfolio_overview()

        assert overview["total_value"] == 600.0
        assert overview["total_profit"] == 0.0
        assert overview["portfolio_roi"] == pytest.approx(0.0)
        assert overview["allocation"][0]["roi"] == pytest.approx(0.0)

    def test_get_portfolio_balance_history_active_only(
        self, db_session, seed_investments
    ):
        """Verify portfolio balance history returns series and total for active investments."""
        service = InvestmentsService(db_session)

        result = service.get_portfolio_balance_history(include_closed=False)

        assert "series" in result
        assert "total" in result
        # Only stock_fund is open
        assert len(result["series"]) == 1
        assert result["series"][0]["name"] == "Migdal S&P 500 Fund"
        assert len(result["series"][0]["data"]) > 0

        # Total should have entries and match stock fund (only 1 investment)
        assert len(result["total"]) > 0

    def test_get_portfolio_balance_history_include_closed(
        self, db_session, seed_investments
    ):
        """Verify include_closed adds closed series, each with a unique int id, and a non-negative total."""
        service = InvestmentsService(db_session)

        result = service.get_portfolio_balance_history(include_closed=True)

        # Both stock_fund and bond_fund
        assert len(result["series"]) == 2
        names = {s["name"] for s in result["series"]}
        assert "Migdal S&P 500 Fund" in names
        assert "Psagot Government Bond" in names

        ids = [s["id"] for s in result["series"]]
        assert len(ids) == len(set(ids))
        assert all(isinstance(i, int) for i in ids)
        assert result["total"] and all(p["balance"] >= 0 for p in result["total"])

    def test_get_portfolio_balance_history_duplicate_names_stay_distinct(
        self, db_session, seed_investments
    ):
        """Verify same-named investments get distinct ids so series can't collide.

        Several real accounts share one display name (three Keren Hishtalmut
        accounts, for example). Consumers key the chart series by ``id``; if the
        payload only carried ``name`` they would merge into a single line that
        alternates between accounts.
        """
        service = InvestmentsService(db_session)
        for tag in ("KH Account A", "KH Account B"):
            service.create_investment(
                category="Investments",
                tag=tag,
                type_="keren_hishtalmut",
                name="קרן השתלמות",
                interest_rate=4.0,
                interest_rate_type="variable",
            )
        db_session.add_all(
            ManualInvestmentTransaction(
                id=f"kh_txn_{tag}",
                date=date,
                provider="manual_investments",
                account_name="KH",
                description="deposit",
                amount=amount,
                category="Investments",
                tag=tag,
                source="manual_investment_transactions",
                type="normal",
                status="completed",
            )
            for tag, date, amount in (
                ("KH Account A", "2024-03-05", -1000.0),
                ("KH Account B", "2024-03-19", -7000.0),
            )
        )
        db_session.commit()

        result = service.get_portfolio_balance_history(include_closed=True)

        duplicates = [s for s in result["series"] if s["name"] == "קרן השתלמות"]
        assert len(duplicates) == 2
        assert len({s["id"] for s in duplicates}) == 2
        assert {s["tag"] for s in duplicates} == {"KH Account A", "KH Account B"}
        # Each series keeps its own balances rather than overwriting the other.
        by_tag = {s["tag"]: [p["balance"] for p in s["data"]] for s in duplicates}
        assert max(by_tag["KH Account A"]) == 1000.0
        assert max(by_tag["KH Account B"]) == 7000.0

    def test_get_portfolio_balance_history_empty(self, db_session):
        """Verify empty portfolio returns empty series and total."""
        service = InvestmentsService(db_session)

        result = service.get_portfolio_balance_history()

        assert result["series"] == []
        assert result["total"] == []

    def test_get_all_investments_includes_first_transaction_date(
        self, db_session, seed_investments
    ):
        """Verify get_all_investments enriches records with first_transaction_date."""
        service = InvestmentsService(db_session)

        investments = service.get_all_investments(include_closed=True)

        for inv in investments:
            assert "first_transaction_date" in inv

        # Stock fund first transaction is 2023-06-15
        stock = next(i for i in investments if i["name"] == "Migdal S&P 500 Fund")
        assert stock["first_transaction_date"] == "2023-06-15"

        # Bond fund first transaction is 2023-01-10
        bond = next(i for i in investments if i["name"] == "Psagot Government Bond")
        assert bond["first_transaction_date"] == "2023-01-10"


class TestInvestmentsServicePriorWealth:
    """Tests for prior wealth calculation and storage."""

    def test_recalculate_prior_wealth_sums_transactions(self, db_session, seed_investments):
        """Verify recalculate_prior_wealth stores -(sum of all txns) on Investment."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]

        # stock_fund txns: -10000, -2000 → prior_wealth = -(-12000) = 12000
        service.recalculate_prior_wealth(stock_fund.id)

        db_session.refresh(stock_fund)
        assert stock_fund.prior_wealth_amount == pytest.approx(12000.0)

    def test_recalculate_prior_wealth_handles_no_transactions(self, db_session):
        """Verify prior_wealth_amount is 0 when the investments table is empty."""
        inv = InvestmentModel(
            category="Investments",
            tag="Empty Fund",
            type="etf",
            name="Empty",
            created_date="2024-01-01",
        )
        db_session.add(inv)
        db_session.commit()
        db_session.refresh(inv)

        service = InvestmentsService(db_session)
        service.recalculate_prior_wealth(inv.id)

        db_session.refresh(inv)
        assert inv.prior_wealth_amount == 0.0

    def test_creating_an_investment_counts_its_earlier_transactions(self, db_session):
        """Verify manual deposits recorded before the investment set its prior wealth."""
        db_session.add(ManualInvestmentTransaction(
            id="early_1", date="2024-01-01", account_name="Broker",
            description="Deposit", amount=-5000.0, category="Investments",
            tag="Early Fund", source="manual_investment_transactions",
            type="normal", status="completed", provider="manual_investments",
        ))
        db_session.commit()
        service = InvestmentsService(db_session)

        service.create_investment(
            category="Investments", tag="Early Fund", type_="etf", name="Early Fund"
        )

        assert service.get_all_investments()[0]["prior_wealth_amount"] == 5000.0
        assert service.get_total_prior_wealth() == 5000.0

    def test_get_total_prior_wealth_sums_all_investments(self, db_session, seed_investments):
        """Verify get_total_prior_wealth sums prior_wealth_amount for all investments."""
        stock_fund, bond_fund = seed_investments["investments"]
        stock_fund.prior_wealth_amount = 12000.0   # open
        bond_fund.prior_wealth_amount = 100.0     # closed — still included
        db_session.commit()

        service = InvestmentsService(db_session)
        total = service.get_total_prior_wealth()

        assert total == pytest.approx(12100.0)

    def test_get_total_prior_wealth_returns_zero_when_empty(self, db_session):
        """Verify get_total_prior_wealth returns 0.0 when no investments exist."""
        service = InvestmentsService(db_session)
        assert service.get_total_prior_wealth() == 0.0

    def test_recalculate_prior_wealth_by_tag_no_op_when_no_matching_investment(
        self, db_session
    ):
        """Verify recalculate_prior_wealth_by_tag does nothing when no investment matches category/tag."""
        service = InvestmentsService(db_session)
        # Should not raise — silent no-op when investment does not exist
        service.recalculate_prior_wealth_by_tag("Investments", "Nonexistent Fund")

        # The no-op created nothing.
        assert db_session.query(InvestmentModel).count() == 0


class TestInvestmentsServiceEdgeCases:
    """Tests for edge cases and early exits in InvestmentsService."""

    def test_get_investment_analysis_default_dates(self, db_session, seed_investments):
        """Verify get_investment_analysis defaults to first_transaction_date when start_date not provided."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]

        result = service.get_investment_analysis(stock_fund.id)

        assert "metrics" in result
        assert "history" in result
        assert len(result["history"]) > 0
        assert result["metrics"]["total_deposits"] == 12000.0

    def test_close_investment_no_transactions(self, db_session):
        """Verify close_investment uses closure date when investment has no transactions."""
        inv = InvestmentModel(
            category="Investments", tag="Empty Fund", type="etf",
            name="Empty Investment", created_date="2024-01-01",
        )
        db_session.add(inv)
        db_session.commit()
        db_session.refresh(inv)

        service = InvestmentsService(db_session)
        service.close_investment(inv.id, closed_date="2025-01-15")

        closed = service.get_investment(inv.id)
        assert closed["is_closed"] == 1

    def test_update_balance_snapshot(self, db_session, seed_investments):
        """Verify update_balance_snapshot delegates to repository."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]

        service.create_balance_snapshot(stock_fund.id, "2024-06-01", 15000.0)
        snapshots = service.get_balance_snapshots(stock_fund.id)
        snap_id = snapshots[0]["id"]

        service.update_balance_snapshot(snap_id, balance=16000.0)

        updated = service.get_balance_snapshots(stock_fund.id)
        assert updated[0]["balance"] == 16000.0

    def test_calculate_fixed_rate_non_fixed_exits_early(self, db_session):
        """Verify calculate_fixed_rate_snapshots exits early for non-fixed rate investments."""
        inv = InvestmentModel(
            category="Investments", tag="Variable Fund", type="etf",
            name="Variable Rate", created_date="2024-01-01",
            interest_rate=5.0, interest_rate_type="variable",
        )
        db_session.add(inv)
        db_session.commit()
        db_session.refresh(inv)

        service = InvestmentsService(db_session)
        service.calculate_fixed_rate_snapshots(inv.id)  # Should not raise

        # Early exit: no calculated snapshots were generated.
        assert service.get_balance_snapshots(inv.id) == []

    def test_calculate_fixed_rate_no_transactions_exits_early(self, db_session):
        """Verify calculate_fixed_rate_snapshots exits early when no transactions exist."""
        inv = InvestmentModel(
            category="Investments", tag="Fixed Empty", type="savings_account",
            name="Fixed Empty", created_date="2024-01-01",
            interest_rate=5.0, interest_rate_type="fixed",
        )
        db_session.add(inv)
        db_session.commit()
        db_session.refresh(inv)

        service = InvestmentsService(db_session)
        service.calculate_fixed_rate_snapshots(inv.id)  # Should not raise

        # Early exit: no snapshots without transactions to anchor them.
        assert service.get_balance_snapshots(inv.id) == []

    def test_recalculate_prior_wealth_no_matching_transactions(self, db_session):
        """Verify prior_wealth set to 0 when investment has no matching manual_investment txns."""
        inv = InvestmentModel(
            category="Investments", tag="Orphan Fund", type="etf",
            name="Orphan", created_date="2024-01-01",
        )
        # Add a manual_investment transaction for a DIFFERENT tag
        txn = ManualInvestmentTransaction(
            id="inv_orphan_1", date="2024-01-01", account_name="Broker",
            description="Deposit", amount=-1000.0, category="Investments",
            tag="Other Fund", source="manual_investment_transactions",
            type="deposit", status="completed", provider="manual",
        )
        db_session.add_all([inv, txn])
        db_session.commit()
        db_session.refresh(inv)

        service = InvestmentsService(db_session)
        service.recalculate_prior_wealth(inv.id)

        db_session.refresh(inv)
        assert inv.prior_wealth_amount == 0.0

    def test_calculate_current_balance_nonexistent(self, db_session):
        """Verify calculate_current_balance raises EntityNotFoundException for nonexistent investment."""
        from backend.errors import EntityNotFoundException

        service = InvestmentsService(db_session)
        with pytest.raises(EntityNotFoundException):
            service.calculate_current_balance(99999)

    def test_calculate_current_balance_closed(self, db_session, seed_investments):
        """Verify calculate_current_balance returns 0 for closed investment."""
        service = InvestmentsService(db_session)
        bond_fund = seed_investments["investments"][1]
        assert service.calculate_current_balance(bond_fund.id) == 0.0

    def test_calculate_balance_over_time_nonexistent(self, db_session):
        """Verify calculate_balance_over_time raises EntityNotFoundException for nonexistent investment."""
        from backend.errors import EntityNotFoundException

        service = InvestmentsService(db_session)
        with pytest.raises(EntityNotFoundException):
            service.calculate_balance_over_time(99999, "2024-01-01", "2024-12-31")

    def test_calculate_balance_over_time_no_transactions(self, db_session):
        """Verify calculate_balance_over_time returns empty when no transactions exist."""
        inv = InvestmentModel(
            category="Investments", tag="Empty Fund2", type="etf",
            name="Empty Fund2", created_date="2024-01-01",
        )
        db_session.add(inv)
        db_session.commit()
        db_session.refresh(inv)

        service = InvestmentsService(db_session)
        result = service.calculate_balance_over_time(inv.id, "2024-01-01", "2024-12-31")
        assert result == []

    def test_calculate_profit_loss_empty(self, db_session):
        """Verify calculate_profit_loss returns zero metrics for investment with no transactions."""
        inv = InvestmentModel(
            category="Investments", tag="No Txns Fund", type="etf",
            name="No Txns", created_date="2024-01-01",
        )
        db_session.add(inv)
        db_session.commit()
        db_session.refresh(inv)

        service = InvestmentsService(db_session)
        metrics = service.calculate_profit_loss(inv.id)

        assert metrics["total_deposits"] == 0.0
        assert metrics["total_withdrawals"] == 0.0
        assert metrics["current_balance"] == 0.0
        assert metrics["roi_percentage"] == 0.0


class TestSyncFromInsurance:
    """Tests for syncing investments from scraped insurance data."""

    def _make_hishtalmut_meta(self, **overrides):
        """Build a minimal hishtalmut insurance metadata dict."""
        meta = {
            "policy_id": "POL-HST-001",
            "policy_type": "hishtalmut",
            "provider": "hafenix",
            "account_name": "קרן השתלמות כלשהי",
            "balance": 150000.0,
            "balance_date": "2025-06-15",
            "commission_deposits_pct": 1.0,
            "commission_savings_pct": 0.5,
            "liquidity_date": "2029-05-31",
        }
        meta.update(overrides)
        return meta

    def test_creates_investment_on_first_sync(self, db_session):
        """Verify first sync creates a new Investment record with correct fields."""
        service = InvestmentsService(db_session)
        meta = self._make_hishtalmut_meta()

        service.sync_from_insurance(meta)

        investments = service.get_all_investments()
        assert len(investments) == 1
        inv = investments[0]
        assert inv["insurance_policy_id"] == "POL-HST-001"
        assert inv["type"] == "hishtalmut"
        assert inv["category"] == "Investments"
        assert inv["tag"] == "Keren Hishtalmut - hafenix (POL-HST-001)"
        assert inv["name"] == "קרן השתלמות כלשהי"
        assert inv["commission_deposit"] == 1.0
        assert inv["commission_management"] == 0.5
        assert inv["liquidity_date"] == "2029-05-31"
        assert inv["interest_rate_type"] == "variable"

    def test_creates_balance_snapshot_on_first_sync(self, db_session):
        """Verify first sync creates a scraped balance snapshot."""
        service = InvestmentsService(db_session)
        meta = self._make_hishtalmut_meta()

        service.sync_from_insurance(meta)

        investments = service.get_all_investments()
        snapshots = service.get_balance_snapshots(investments[0]["id"])
        assert len(snapshots) == 1
        assert snapshots[0]["balance"] == 150000.0
        assert snapshots[0]["date"] == "2025-06-15"
        assert snapshots[0]["source"] == "scraped"

    def test_updates_existing_investment_on_resync(self, db_session):
        """Verify subsequent sync updates metadata without creating duplicates."""
        service = InvestmentsService(db_session)
        meta = self._make_hishtalmut_meta()
        service.sync_from_insurance(meta)

        updated_meta = self._make_hishtalmut_meta(
            account_name="קרן השתלמות מעודכנת",
            commission_deposits_pct=0.8,
            commission_savings_pct=0.4,
            liquidity_date="2030-01-01",
            balance=160000.0,
            balance_date="2025-07-15",
        )
        service.sync_from_insurance(updated_meta)

        investments = service.get_all_investments()
        assert len(investments) == 1
        inv = investments[0]
        assert inv["name"] == "קרן השתלמות מעודכנת"
        assert inv["commission_deposit"] == 0.8
        assert inv["commission_management"] == 0.4
        assert inv["liquidity_date"] == "2030-01-01"

    def test_skips_pension_policies(self, db_session):
        """Verify pension policies are ignored by sync."""
        service = InvestmentsService(db_session)
        meta = self._make_hishtalmut_meta(policy_type="pension")

        service.sync_from_insurance(meta)

        investments = service.get_all_investments()
        assert len(investments) == 0

    def test_does_not_overwrite_manual_snapshot(self, db_session):
        """Verify scraped snapshot skips dates with existing manual snapshots."""
        service = InvestmentsService(db_session)
        meta = self._make_hishtalmut_meta()
        service.sync_from_insurance(meta)

        inv_id = service.get_all_investments()[0]["id"]
        # Overwrite the scraped snapshot with a manual one on the same date
        service.create_balance_snapshot(inv_id, "2025-06-15", 999999.0, source="manual")

        # Re-sync with different balance on same date
        meta["balance"] = 160000.0
        service.sync_from_insurance(meta)

        snapshots = service.get_balance_snapshots(inv_id)
        snapshot_on_date = [s for s in snapshots if s["date"] == "2025-06-15"]
        assert len(snapshot_on_date) == 1
        assert snapshot_on_date[0]["balance"] == 999999.0
        assert snapshot_on_date[0]["source"] == "manual"

    def test_updates_existing_scraped_snapshot_on_same_date(self, db_session):
        """Verify re-scraping the same date updates the scraped snapshot balance."""
        service = InvestmentsService(db_session)
        meta = self._make_hishtalmut_meta()
        service.sync_from_insurance(meta)

        meta["balance"] = 155000.0
        service.sync_from_insurance(meta)

        inv_id = service.get_all_investments()[0]["id"]
        snapshots = service.get_balance_snapshots(inv_id)
        assert len(snapshots) == 1
        assert snapshots[0]["balance"] == 155000.0

    def test_skips_snapshot_when_no_balance(self, db_session):
        """Verify no snapshot is created when balance data is missing."""
        service = InvestmentsService(db_session)
        meta = self._make_hishtalmut_meta(balance=None, balance_date=None)

        service.sync_from_insurance(meta)

        investments = service.get_all_investments()
        assert len(investments) == 1
        snapshots = service.get_balance_snapshots(investments[0]["id"])
        assert len(snapshots) == 0

    def test_create_path_writes_policy_id_atomically(self, db_session):
        """Verify insurance_policy_id is set as part of the initial insert, not a follow-up update."""
        service = InvestmentsService(db_session)
        service.sync_from_insurance(self._make_hishtalmut_meta())

        row = db_session.query(InvestmentModel).one()
        assert row.insurance_policy_id == "POL-HST-001"

    def test_links_legacy_investment_when_no_policy_id(self, db_session):
        """Verify an existing unlinked investment with the legacy tag gets linked instead of duplicated."""
        service = InvestmentsService(db_session)
        service.create_investment(
            category="Investments",
            tag="Keren Hishtalmut - hafenix",
            type_="hishtalmut",
            name="Legacy Hishtalmut",
            interest_rate_type="variable",
        )

        service.sync_from_insurance(self._make_hishtalmut_meta())

        investments = service.get_all_investments()
        assert len(investments) == 1
        assert investments[0]["insurance_policy_id"] == "POL-HST-001"
        assert investments[0]["tag"] == "Keren Hishtalmut - hafenix (POL-HST-001)"


class TestBackfillFromInsuranceAccounts:
    """Tests for the hishtalmut backfill service method."""

    def _seed_insurance_account(self, db, **fields):
        """Insert an InsuranceAccount row, filling required defaults."""
        defaults = {
            "provider": "hafenix",
            "policy_id": "POL-HST-100",
            "policy_type": "hishtalmut",
            "account_name": "Backfill Fund",
            "balance": 75000.0,
            "balance_date": "2025-05-01",
            "commission_deposits_pct": 1.0,
            "commission_savings_pct": 0.3,
            "liquidity_date": "2028-01-01",
        }
        defaults.update(fields)
        db.add(InsuranceAccount(**defaults))
        db.commit()

    def test_backfill_processes_only_hishtalmut(self, db_session):
        """Verify pension rows are skipped and hishtalmut rows are synced."""
        self._seed_insurance_account(db_session, policy_id="HST-1")
        self._seed_insurance_account(
            db_session, policy_id="PEN-1", policy_type="pension"
        )

        service = InvestmentsService(db_session)
        processed = service.backfill_from_insurance_accounts()

        assert processed == 1
        investments = service.get_all_investments()
        assert len(investments) == 1
        assert investments[0]["insurance_policy_id"] == "HST-1"

    def test_backfill_is_idempotent(self, db_session):
        """Verify re-running backfill does not create duplicates."""
        self._seed_insurance_account(db_session, policy_id="HST-2")
        service = InvestmentsService(db_session)

        service.backfill_from_insurance_accounts()
        service.backfill_from_insurance_accounts()

        assert len(service.get_all_investments()) == 1


class TestInsuranceLinkedTransactions:
    """Tests for merging insurance transactions into investment calculations."""

    def _seed_linked_investment(self, service, policy_id="POL-INS-1"):
        meta = {
            "policy_id": policy_id,
            "policy_type": "hishtalmut",
            "provider": "hafenix",
            "account_name": "Linked Fund",
            "balance": None,
            "balance_date": None,
            "commission_deposits_pct": 1.0,
            "commission_savings_pct": 0.5,
            "liquidity_date": "2030-01-01",
        }
        service.sync_from_insurance(meta)
        return service.get_all_investments()[0]["id"]

    def test_insurance_deposits_included_in_profit_loss(self, db_session):
        """Verify insurance deposits are negated and counted as deposits in P/L."""
        service = InvestmentsService(db_session)
        inv_id = self._seed_linked_investment(service, policy_id="POL-PL")

        db_session.add(InsuranceTransaction(
            id="ins-1",
            date="2025-01-15",
            provider="hafenix",
            account_name="Linked Fund",
            account_number="POL-PL",
            description="Monthly deposit",
            amount=1000.0,
            source="insurance_transactions",
        ))
        db_session.commit()

        metrics = service.calculate_profit_loss(inv_id)
        assert metrics["total_deposits"] == 1000.0
        assert metrics["total_withdrawals"] == 0.0
        assert metrics["first_transaction_date"] == "2025-01-15"

    def test_unlinked_investment_ignores_insurance_transactions(self, db_session):
        """Verify insurance transactions do not leak into investments without a policy link."""
        service = InvestmentsService(db_session)
        service.create_investment(
            category="Investments",
            tag="Standalone",
            type_="etf",
            name="Standalone ETF",
            interest_rate_type="variable",
        )
        inv_id = service.get_all_investments()[0]["id"]

        db_session.add(InsuranceTransaction(
            id="ins-unrelated",
            date="2025-02-01",
            provider="hafenix",
            account_name="Other",
            account_number="POL-OTHER",
            description="Not mine",
            amount=500.0,
            source="insurance_transactions",
        ))
        db_session.commit()

        metrics = service.calculate_profit_loss(inv_id)
        assert metrics["total_deposits"] == 0.0


class TestInsuranceOpeningBalance:
    """Tests for the capital a provider's truncated deposit history leaves unexplained."""

    def _seed(self, db_session, deposits, snapshots, policy_id="POL-OPEN"):
        service = InvestmentsService(db_session)
        service.sync_from_insurance({
            "policy_id": policy_id,
            "policy_type": "hishtalmut",
            "provider": "hafenix",
            "account_name": "KH",
            "balance": None,
            "balance_date": None,
        })
        inv_id = service.get_all_investments()[0]["id"]
        for i, (day, amount) in enumerate(deposits):
            db_session.add(InsuranceTransaction(
                id=f"{policy_id}-{i}",
                date=day,
                provider="hafenix",
                account_name="KH",
                account_number=policy_id,
                description="הפקדה",
                amount=amount,
                source="insurance_transactions",
            ))
        db_session.commit()
        for day, balance in snapshots:
            service.create_balance_snapshot(inv_id, day, balance, source="scraped")
        return service, inv_id

    def test_profit_loss_counts_pre_window_capital_as_invested(self, db_session):
        """Verify money the deposits cannot explain is cost basis, not profit."""
        service, inv_id = self._seed(
            db_session,
            deposits=[("2025-01-15", 1000.0), ("2025-02-15", 1000.0)],
            snapshots=[("2025-03-01", 5000.0), ("2025-06-01", 5500.0)],
        )

        metrics = service.calculate_profit_loss(inv_id)

        assert metrics["total_deposits"] == 2000.0
        assert metrics["opening_balance"] == 3000.0
        assert metrics["net_invested"] == 5000.0
        assert metrics["current_balance"] == 5500.0
        assert metrics["absolute_profit_loss"] == 500.0
        assert metrics["roi_percentage"] == pytest.approx(10.0)
        assert metrics["first_transaction_date"] == "2025-01-14"

    def test_balance_history_has_no_jump_at_first_snapshot(self, db_session):
        """Verify pre-snapshot history starts from the opening balance and meets the snapshot."""
        service, inv_id = self._seed(
            db_session,
            deposits=[("2025-01-15", 1000.0), ("2025-02-15", 1000.0)],
            snapshots=[("2025-03-01", 5000.0)],
        )

        history = {
            point["date"]: point["balance"]
            for point in service.calculate_balance_over_time(inv_id, "2025-01-14", "2025-03-01")
        }

        assert history["2025-01-14"] == 3000.0
        assert history["2025-01-15"] == 4000.0
        assert history["2025-02-15"] == 5000.0
        assert history["2025-03-01"] == 5000.0

    def test_policy_without_scraped_deposits_opens_at_first_snapshot(self, db_session):
        """Verify a policy whose deposits all predate the window reports growth, not its whole balance."""
        service, inv_id = self._seed(
            db_session,
            deposits=[],
            snapshots=[("2026-03-02", 1813.0), ("2026-09-15", 1985.0)],
        )

        metrics = service.calculate_profit_loss(inv_id)

        assert metrics["total_deposits"] == 0.0
        assert metrics["opening_balance"] == 1813.0
        assert metrics["absolute_profit_loss"] == 172.0
        assert metrics["first_transaction_date"] == "2026-03-01"

    def test_deposits_covering_first_snapshot_add_no_opening(self, db_session):
        """Verify a policy fully inside the deposit window gets no opening balance."""
        service, inv_id = self._seed(
            db_session,
            deposits=[("2026-01-08", 628.48), ("2026-02-09", 1571.2)],
            snapshots=[("2026-03-02", 2140.0)],
        )

        metrics = service.calculate_profit_loss(inv_id)

        assert metrics["opening_balance"] == 0.0
        assert metrics["total_deposits"] == pytest.approx(2199.68)

    def test_manual_investment_with_snapshot_gets_no_opening(self, db_session, seed_investments):
        """Verify only insurance-linked investments synthesize an opening balance."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.create_balance_snapshot(stock_fund.id, "2024-03-01", 1_000_000.0)

        metrics = service.calculate_profit_loss(stock_fund.id)

        assert metrics["opening_balance"] == 0.0

    def test_analysis_flows_list_insurance_deposits_by_date(self, db_session):
        """Verify analysis flows carry the scraped deposits per date and omit the opening balance."""
        service, inv_id = self._seed(
            db_session,
            deposits=[("2025-08-05", 1571.2), ("2025-09-08", 1571.2)],
            snapshots=[("2025-08-04", 10848.0), ("2025-08-18", 12300.0)],
        )

        flows = service.get_investment_analysis(inv_id)["flows"]

        assert flows == [
            {"date": "2025-08-05", "deposits": 1571.2, "withdrawals": 0.0},
            {"date": "2025-09-08", "deposits": 1571.2, "withdrawals": 0.0},
        ]

    def test_portfolio_roi_includes_opening_in_cost_basis(self, db_session):
        """Verify the portfolio totals treat the opening balance as invested money."""
        service, _ = self._seed(
            db_session,
            deposits=[("2025-01-15", 1000.0)],
            snapshots=[("2025-03-01", 4000.0), ("2025-06-01", 4400.0)],
        )

        overview = service.get_portfolio_overview()

        assert overview["allocation"][0]["opening_balance"] == 3000.0
        assert overview["total_profit"] == 400.0
        assert overview["portfolio_roi"] == pytest.approx(10.0)


class TestScrapedInvestmentTypeGuard:
    """Insurance-linked investments must keep the type sync gave them."""

    def test_rejects_type_change_on_insurance_linked_investment(self, db_session):
        """Verify reclassifying a scraped KH investment raises ValidationException."""
        service = InvestmentsService(db_session)
        inv_id = service.investments_repo.create_investment(
            category="Investments",
            tag="Keren Hishtalmut - hafenix (007-916-407357)",
            type_="hishtalmut",
            name="Scraped KH",
            insurance_policy_id="007-916-407357",
        )

        with pytest.raises(ValidationException):
            service.update_investment(inv_id, type="stocks")

    def test_allows_other_updates_on_insurance_linked_investment(self, db_session):
        """Verify non-type updates still succeed on a scraped investment."""
        service = InvestmentsService(db_session)
        inv_id = service.investments_repo.create_investment(
            category="Investments",
            tag="Keren Hishtalmut - hafenix (007-916-407357)",
            type_="hishtalmut",
            name="Scraped KH",
            insurance_policy_id="007-916-407357",
        )

        service.update_investment(inv_id, notes="reviewed")

        assert service.investments_repo.get_by_id(inv_id).iloc[0]["notes"] == "reviewed"

    def test_allows_type_change_on_manual_investment(self, db_session):
        """Verify a manually-created investment can be reclassified as KH."""
        service = InvestmentsService(db_session)
        inv_id = service.investments_repo.create_investment(
            category="Investments",
            tag="Old Fund",
            type_="other",
            name="Manual Fund",
        )

        service.update_investment(inv_id, type="hishtalmut")

        assert service.investments_repo.get_by_id(inv_id).iloc[0]["type"] == "hishtalmut"


class TestBalanceOverTimeSnapshotEdges:
    """Edge cases of snapshot-aware balance history."""

    def test_dates_before_first_snapshot_fall_back_to_transactions(self, db_session, seed_investments):
        """Before any snapshot exists the balance is rebuilt from transactions."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.create_balance_snapshot(stock_fund.id, "2023-09-01", 12000.0)

        history = service.calculate_balance_over_time(stock_fund.id, "2023-06-15", "2023-09-01")
        balance_by_date = {e["date"]: e["balance"] for e in history}

        # Only the 10,000 deposit has happened by mid-June/July.
        assert balance_by_date["2023-06-15"] == 10000.0
        assert balance_by_date["2023-07-01"] == 10000.0
        assert balance_by_date["2023-09-01"] == 12000.0

    def test_dates_after_last_snapshot_hold_the_last_snapshot(self, db_session, seed_investments):
        """Past the newest snapshot the balance is carried forward flat, not re-derived."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.create_balance_snapshot(stock_fund.id, "2023-07-01", 10500.0)

        history = service.calculate_balance_over_time(stock_fund.id, "2023-07-01", "2023-10-01")
        balances = [e["balance"] for e in history]

        assert balances and all(b == 10500.0 for b in balances)

    def test_sample_on_a_snapshot_date_returns_it_exactly(self, db_session, seed_investments):
        """A sample that coincides with a snapshot reads that snapshot, no interpolation."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.create_balance_snapshot(stock_fund.id, "2023-07-01", 10500.0)
        service.create_balance_snapshot(stock_fund.id, "2023-08-01", 11000.0)
        service.create_balance_snapshot(stock_fund.id, "2023-09-01", 11500.0)

        history = service.calculate_balance_over_time(stock_fund.id, "2023-06-01", "2023-10-01")
        balance_by_date = {e["date"]: e["balance"] for e in history}

        assert balance_by_date["2023-08-01"] == 11000.0
        assert balance_by_date["2023-09-01"] == 11500.0

    def test_the_closing_date_is_sampled_once(self, db_session, seed_investments):
        """The closing zero, on the last transaction's date, is sampled once."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.close_investment(stock_fund.id, closed_date="2024-01-20")

        history = service.calculate_balance_over_time(stock_fund.id, "2023-06-01", "2024-02-01")
        dates = [e["date"] for e in history]

        assert dates.count("2024-01-15") == 1

def _closing_dates(db_session, investment_id: int) -> list[str]:
    """Dates of the derived closing zero in an investment's snapshot list."""
    snapshots = InvestmentsService(db_session).get_balance_snapshots(investment_id)
    return [s["date"] for s in snapshots if s["source"] == "closed"]


def _bank_row(db_session, day: str, amount: float, description: str) -> BankTransaction:
    """Insert one untagged bank transaction and return it."""
    row = BankTransaction(
        id=f"bank-{day}-{amount}", date=day, provider="hapoalim",
        account_name="Main", description=description, amount=amount,
        source="bank_transactions", type="normal", status="completed",
    )
    db_session.add(row)
    db_session.commit()
    db_session.refresh(row)
    return row


class TestDerivedClosingZero:
    """A closed investment's zero follows its last transaction.

    The zero is derived on every read, not stored, so a transaction that lands
    after the close — the transfer settling a sale days after it, a scraped row
    re-dated, a row tagged onto the investment after it closed — moves it, and
    is never carried past it to value the closed fund below zero.
    """

    def test_withdrawal_recorded_after_close_moves_the_zero(self, db_session, seed_investments):
        """A manual withdrawal dated after the close drags the zero onto its date."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.close_investment(stock_fund.id, closed_date="2024-01-20")
        assert _closing_dates(db_session, stock_fund.id) == ["2024-01-15"]

        TransactionsService(db_session).create_transaction(
            {
                "date": date(2024, 2, 1),
                "account_name": "Investment Account",
                "provider": "manual_investments",
                "description": "Sale proceeds",
                "amount": 12500.0,
                "category": "Investments",
                "tag": "Stock Fund",
            },
            "manual_investments",
        )

        assert _closing_dates(db_session, stock_fund.id) == ["2024-02-01"]
        totals = service.get_total_values_at_dates(["2024-02-29"])
        assert totals["2024-02-29"] == 0.0

    def test_tagging_a_later_bank_row_onto_a_closed_investment_moves_the_zero(
        self, db_session, seed_investments
    ):
        """Retagging a scraped withdrawal onto a closed investment moves its zero."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.close_investment(stock_fund.id, closed_date="2024-01-20")
        proceeds = _bank_row(db_session, "2024-03-01", 12500.0, "Stock sale")

        TransactionsService(db_session).update_transaction(
            proceeds.unique_id,
            "bank_transactions",
            {"category": "Investments", "tag": "Stock Fund"},
        )

        assert _closing_dates(db_session, stock_fund.id) == ["2024-03-01"]

    def test_removing_the_last_transaction_moves_the_zero_back(self, db_session, seed_investments):
        """Deleting the transaction the zero sat on returns it to the one before."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        transactions = TransactionsService(db_session)
        transactions.create_transaction(
            {
                "date": date(2024, 2, 1),
                "account_name": "Investment Account",
                "provider": "manual_investments",
                "description": "Sale proceeds",
                "amount": 12500.0,
                "category": "Investments",
                "tag": "Stock Fund",
            },
            "manual_investments",
        )
        service.close_investment(stock_fund.id, closed_date="2024-02-01")
        assert _closing_dates(db_session, stock_fund.id) == ["2024-02-01"]
        proceeds = db_session.query(ManualInvestmentTransaction).filter_by(
            description="Sale proceeds"
        ).one()

        transactions.delete_transaction(proceeds.unique_id, "manual_investment_transactions")

        assert _closing_dates(db_session, stock_fund.id) == ["2024-01-15"]

    def test_open_investments_have_no_closing_zero(self, db_session, seed_investments):
        """An open fund's snapshot list is exactly what is stored."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.create_balance_snapshot(stock_fund.id, "2023-12-31", 0.0)
        _bank_row(db_session, "2024-03-01", -500.0, "Top up")

        snapshots = service.get_balance_snapshots(stock_fund.id)

        assert [(s["date"], s["source"]) for s in snapshots] == [("2023-12-31", "manual")]

    def test_closing_writes_no_snapshot(self, db_session, seed_investments):
        """Closing stores nothing; the zero is listed read-only with no id."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]

        service.close_investment(stock_fund.id, closed_date="2024-01-20")

        assert service.snapshots_repo.get_snapshots_for_investment(stock_fund.id).empty
        assert service.get_balance_snapshots(stock_fund.id) == [
            {
                "id": None,
                "investment_id": stock_fund.id,
                "date": "2024-01-15",
                "balance": 0.0,
                "source": "closed",
            }
        ]

    def test_zero_shadows_a_stored_snapshot_on_its_date(self, db_session, seed_investments):
        """A stored snapshot on the closing date is replaced by the zero."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.create_balance_snapshot(stock_fund.id, "2024-01-01", 9000.0)
        service.create_balance_snapshot(stock_fund.id, "2024-01-15", 9999.0)

        service.close_investment(stock_fund.id, closed_date="2024-01-20")

        snapshots = service.get_balance_snapshots(stock_fund.id)
        assert [(s["date"], s["balance"]) for s in snapshots] == [
            ("2024-01-01", 9000.0),
            ("2024-01-15", 0.0),
        ]
        assert service.calculate_current_balance(stock_fund.id) == 0.0

    def test_reopening_drops_the_zero(self, db_session, seed_investments):
        """A reopened fund is valued from its transactions again."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.close_investment(stock_fund.id, closed_date="2024-01-20")

        service.reopen_investment(stock_fund.id)

        assert _closing_dates(db_session, stock_fund.id) == []
        assert service.calculate_current_balance(stock_fund.id) > 0


class TestProfitLossWithoutTransactions:
    """An investment that only has a snapshot (e.g. freshly synced from insurance)."""

    def test_open_investment_reports_snapshot_as_current_balance(self, db_session):
        """With no transactions the latest snapshot is the balance and P/L equals it."""
        service = InvestmentsService(db_session)
        service.create_investment(category="Investments", tag="Snapshot Only", type_="hishtalmut", name="KH")
        inv_id = service.get_all_investments()[0]["id"]
        service.create_balance_snapshot(inv_id, "2025-01-01", 4321.0)

        metrics = service.calculate_profit_loss(inv_id)

        assert metrics["total_deposits"] == 0.0
        assert metrics["total_withdrawals"] == 0.0
        assert metrics["net_invested"] == 0.0
        assert metrics["current_balance"] == 4321.0
        assert metrics["cagr_percentage"] is None
        assert metrics["first_transaction_date"] is None

    def test_portfolio_reads_on_a_leap_day(self, db_session, monkeypatch):
        """The default one-year history opens on a real date on 29 February too."""

        class LeapDay(date):
            """A ``date`` whose today is a leap day."""

            @classmethod
            def today(cls):
                """Return 2028-02-29."""
                return cls(2028, 2, 29)

        monkeypatch.setattr("backend.services.investments.valuation.date", LeapDay)
        service = InvestmentsService(db_session)
        service.create_investment(category="Investments", tag="Empty", type_="etf", name="Empty")

        assert service._default_history_start({}) == "2027-03-01"
        assert [i["name"] for i in service.get_portfolio_overview()["allocation"]] == ["Empty"]

class TestInsuranceAndManualTransactionMerge:
    """Insurance deposits are merged with manual rows for a linked investment."""

    def _seed_linked_investment(self, service, policy_id):
        service.sync_from_insurance({
            "policy_id": policy_id,
            "policy_type": "hishtalmut",
            "provider": "hafenix",
            "account_name": "Linked Fund",
            "balance": None,
            "balance_date": None,
            "commission_deposits_pct": 1.0,
            "commission_savings_pct": 0.5,
            "liquidity_date": "2030-01-01",
        })
        return service.get_all_investments()[0]

    def test_manual_and_insurance_rows_are_both_counted(self, db_session):
        """Manual deposits and negated insurance deposits stack into one history."""
        service = InvestmentsService(db_session)
        inv = self._seed_linked_investment(service, "POL-MERGE")
        db_session.add_all([
            ManualInvestmentTransaction(
                id="manual-1", date="2025-01-10", provider="manual", account_name="Investment Account",
                description="Manual top-up", amount=-500.0, category=inv["category"], tag=inv["tag"],
                source="manual_investment_transactions", type="normal", status="completed",
            ),
            InsuranceTransaction(
                id="ins-merge", date="2025-02-15", provider="hafenix", account_name="Linked Fund",
                account_number="POL-MERGE", description="Employer deposit", amount=1000.0,
                source="insurance_transactions",
            ),
        ])
        db_session.commit()

        txns = service._get_all_transactions_for_investment(inv["category"], inv["tag"], investment_id=inv["id"])
        metrics = service.calculate_profit_loss(inv["id"])

        assert len(txns) == 2
        assert sorted(txns["amount"].tolist()) == [-1000.0, -500.0]
        assert metrics["total_deposits"] == 1500.0
        assert metrics["first_transaction_date"] == "2025-01-10"

    def test_linked_investment_with_no_insurance_rows_uses_manual_only(self, db_session):
        """A policy link with no insurance transactions yet falls back to manual rows."""
        service = InvestmentsService(db_session)
        inv = self._seed_linked_investment(service, "POL-EMPTY")
        db_session.add(
            ManualInvestmentTransaction(
                id="manual-only", date="2025-01-10", provider="manual", account_name="Investment Account",
                description="Manual", amount=-250.0, category=inv["category"], tag=inv["tag"],
                source="manual_investment_transactions", type="normal", status="completed",
            )
        )
        db_session.commit()

        txns = service._get_all_transactions_for_investment(inv["category"], inv["tag"], investment_id=inv["id"])

        assert txns["amount"].tolist() == [-250.0]


class TestBalanceOverTimeSnapshotBracketing:
    """`calculate_balance_over_time` brackets each date by binary search.

    It used to filter the whole snapshot frame twice per sample date, and to
    re-parse the transactions for every date on top. Interpolation between
    snapshots, the carry-forward past the last one, and the transaction-only
    fallback before the first one are all easy to get off by one when that
    becomes a `searchsorted`, so each branch is pinned here or, for the
    pre-first-snapshot fallback, in `TestBalanceOverTimeSnapshotEdges`.
    """

    @staticmethod
    def _series(service, investment_id, start, end):
        """Return ``{date: balance}`` for a balance-over-time call."""
        return {
            row["date"]: row["balance"]
            for row in service.calculate_balance_over_time(investment_id, start, end)
        }

    def test_interpolates_between_two_snapshots(self, db_session, seed_investments):
        """A date between snapshots lands proportionally between them."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.snapshots_repo.upsert_snapshot(
            stock_fund.id, date="2024-01-01", balance=1000.0, source="manual"
        )
        service.snapshots_repo.upsert_snapshot(
            stock_fund.id, date="2024-03-01", balance=3000.0, source="manual"
        )

        series = self._series(service, stock_fund.id, "2024-01-01", "2024-03-01")

        assert series["2024-02-01"] == pytest.approx(1000.0 + 2000.0 * 31 / 60)

    def test_lands_exactly_on_a_snapshot_date(self, db_session, seed_investments):
        """A sample date equal to a snapshot takes that snapshot's value.

        The bracket collapses to one row here — the case where a `side=`
        mistake on either search silently interpolates against itself.
        """
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        service.snapshots_repo.upsert_snapshot(
            stock_fund.id, date="2024-01-01", balance=1000.0, source="manual"
        )
        service.snapshots_repo.upsert_snapshot(
            stock_fund.id, date="2024-03-01", balance=3000.0, source="manual"
        )

        series = self._series(service, stock_fund.id, "2024-01-01", "2024-03-01")

        assert series["2024-01-01"] == pytest.approx(1000.0)
        assert series["2024-03-01"] == pytest.approx(3000.0)

    def test_carries_the_last_snapshot_forward_over_later_transactions(
        self, db_session, seed_investments
    ):
        """Past the newest snapshot, later deposits still move the line."""
        service = InvestmentsService(db_session)
        stock_fund = seed_investments["investments"][0]
        # Stock fund deposits -2000 on 2024-01-15; a snapshot the day before
        # must be carried over it rather than flattening the line.
        service.snapshots_repo.upsert_snapshot(
            stock_fund.id, date="2024-01-14", balance=11000.0, source="manual"
        )

        series = self._series(service, stock_fund.id, "2024-01-14", "2024-01-20")

        assert series["2024-01-14"] == pytest.approx(11000.0)
        assert series["2024-01-20"] == pytest.approx(13000.0)

    def test_matches_the_single_date_resolver(self, db_session, seed_investments):
        """The series agrees with a single-date portfolio valuation."""
        service = InvestmentsService(db_session)
        bond_fund = seed_investments["investments"][1]
        service.delete_investment(seed_investments["investments"][0].id)

        series = self._series(service, bond_fund.id, "2023-01-01", "2024-01-10")

        for day in ("2023-01-01", "2023-01-10", "2024-01-10"):
            assert series[day] == pytest.approx(
                service.get_total_values_at_dates([day])[day]
            )
