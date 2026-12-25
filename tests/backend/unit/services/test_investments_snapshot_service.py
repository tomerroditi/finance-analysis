"""
Unit tests for InvestmentsService snapshot-related methods.
"""

from unittest.mock import MagicMock

import pandas as pd
import pytest
from sqlalchemy.orm import Session

from backend.errors import EntityNotFoundException
from backend.models.investment import Investment
from backend.repositories.investment_snapshots_repository import (
    InvestmentSnapshotsRepository,
)
from backend.repositories.investments_repository import InvestmentsRepository
from backend.services.investments import InvestmentsService


def _create_investment(db_session: Session, tag: str = "Test Fund", **kwargs) -> int:
    """Helper to create an investment and return its ID."""
    inv = Investment(
        category="Investments",
        tag=tag,
        type="etf",
        name=kwargs.get("name", "Test"),
        interest_rate=kwargs.get("interest_rate"),
        interest_rate_type=kwargs.get("interest_rate_type", "fixed"),
        created_date="2024-01-01",
    )
    db_session.add(inv)
    db_session.commit()
    db_session.refresh(inv)
    return inv.id


def _make_service(db_session: Session, transactions_df: pd.DataFrame | None = None) -> InvestmentsService:
    """Create an InvestmentsService, optionally mocking transaction data."""
    service = InvestmentsService(db_session)
    if transactions_df is not None:
        mock_txn_service = MagicMock()
        mock_txn_service.get_transactions_by_tag.return_value = transactions_df
        service.transactions_service = mock_txn_service
    return service


class TestSnapshotCRUD:
    """Tests for snapshot create/read/delete via the service layer."""

    def test_create_snapshot(self, db_session: Session):
        """Verify a created snapshot reads back as a JSON-safe dict."""
        inv_id = _create_investment(db_session)
        service = _make_service(db_session)

        service.create_balance_snapshot(inv_id, "2025-01-15", 50000.0)

        snapshots = service.get_balance_snapshots(inv_id)
        assert len(snapshots) == 1
        assert isinstance(snapshots[0], dict)
        assert snapshots[0]["balance"] == 50000.0
        assert snapshots[0]["source"] == "manual"

    def test_delete_snapshot(self, db_session: Session):
        """Verify deleting a snapshot by ID."""
        inv_id = _create_investment(db_session)
        service = _make_service(db_session)

        service.create_balance_snapshot(inv_id, "2025-01-15", 50000.0)
        snapshots = service.get_balance_snapshots(inv_id)
        snapshot_id = snapshots[0]["id"]

        service.delete_balance_snapshot(inv_id, snapshot_id)

        remaining = service.get_balance_snapshots(inv_id)
        assert len(remaining) == 0

    def test_create_snapshot_for_a_missing_investment(self, db_session: Session):
        """Verify a balance cannot be stored for an investment that does not exist."""
        service = _make_service(db_session)

        with pytest.raises(EntityNotFoundException):
            service.create_balance_snapshot(99999, "2025-01-15", 50000.0)

        assert service.snapshots_repo.get_snapshots_for_investment(99999).empty

    def test_update_without_fields_leaves_the_snapshot_as_is(self, db_session: Session):
        """Verify an empty update does not claim a scraped balance as manual."""
        inv_id = _create_investment(db_session)
        service = _make_service(db_session)
        service.create_balance_snapshot(
            inv_id, "2025-01-15", 50000.0, source="scraped"
        )
        snapshot_id = service.get_balance_snapshots(inv_id)[0]["id"]

        service.update_balance_snapshot(inv_id, snapshot_id)

        assert service.get_balance_snapshots(inv_id)[0]["source"] == "scraped"

    def test_update_of_a_missing_snapshot_without_fields(self, db_session: Session):
        """Verify an empty update of a snapshot that does not exist is refused."""
        inv_id = _create_investment(db_session)
        service = _make_service(db_session)

        with pytest.raises(EntityNotFoundException):
            service.update_balance_snapshot(inv_id, 99999)

    def test_snapshot_of_another_investment_is_not_reachable(
        self, db_session: Session
    ):
        """Verify a snapshot is only edited or deleted through its own investment."""
        inv_id = _create_investment(db_session)
        other_id = _create_investment(db_session, tag="Other Fund")
        service = _make_service(db_session)
        service.create_balance_snapshot(other_id, "2025-01-15", 50000.0)
        snapshot_id = service.get_balance_snapshots(other_id)[0]["id"]

        with pytest.raises(EntityNotFoundException):
            service.update_balance_snapshot(inv_id, snapshot_id, balance=1.0)
        with pytest.raises(EntityNotFoundException):
            service.delete_balance_snapshot(inv_id, snapshot_id)

        assert service.get_balance_snapshots(other_id)[0]["balance"] == 50000.0


class TestSnapshotAwareBalance:
    """Tests for snapshot-aware balance resolution."""

    def test_current_balance_uses_latest_snapshot(self, db_session: Session):
        """Verify current balance returns latest snapshot value when available."""
        inv_id = _create_investment(db_session)
        service = _make_service(db_session)

        service.create_balance_snapshot(inv_id, "2025-06-01", 75000.0)

        balance = service.calculate_current_balance(inv_id)
        assert balance == 75000.0

    def test_current_balance_falls_back_to_transactions(self, db_session: Session):
        """Verify current balance falls back to transaction-based when no snapshots."""
        inv_id = _create_investment(db_session)
        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -10000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)

        balance = service.calculate_current_balance(inv_id)
        assert balance == 10000.0


class TestFixedRateCalculation:
    """Tests for fixed-rate auto-calculation of snapshots."""

    def test_calculate_fixed_rate_snapshots(self, db_session: Session):
        """Verify fixed-rate calculation generates correct daily-compounded snapshots."""
        inv_id = _create_investment(
            db_session,
            tag="Savings",
            interest_rate=10.0,
            interest_rate_type="fixed",
        )
        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -100000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)

        service.calculate_fixed_rate_snapshots(inv_id, end_date="2026-01-01")

        snapshots = service.get_balance_snapshots(inv_id)
        assert len(snapshots) > 0
        last_snapshot = snapshots[-1]
        assert abs(last_snapshot["balance"] - 110000) < 500

    def test_calculate_fixed_rate_handles_withdrawal(self, db_session: Session):
        """Verify fixed-rate calculation correctly handles partial withdrawal."""
        inv_id = _create_investment(
            db_session,
            tag="Savings2",
            interest_rate=10.0,
            interest_rate_type="fixed",
        )
        txn_df = pd.DataFrame([
            {"date": "2025-01-01", "amount": -100000, "description": "Deposit"},
            {"date": "2025-07-01", "amount": 50000, "description": "Withdrawal"},
        ])
        service = _make_service(db_session, transactions_df=txn_df)

        service.calculate_fixed_rate_snapshots(inv_id, end_date="2026-01-01")

        snapshots = service.get_balance_snapshots(inv_id)
        last_snapshot = snapshots[-1]
        assert last_snapshot["balance"] < 80000

    def test_manual_snapshots_not_overwritten_by_calculation(self, db_session: Session):
        """Verify manual snapshots are preserved when calculating fixed-rate snapshots."""
        inv_id = _create_investment(
            db_session,
            tag="Savings3",
            interest_rate=10.0,
            interest_rate_type="fixed",
        )
        service = _make_service(db_session)

        service.create_balance_snapshot(inv_id, "2025-06-01", 99999.0)

        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -100000, "description": "Deposit"}]
        )
        service.transactions_service = MagicMock()
        service.transactions_service.get_transactions_by_tag.return_value = txn_df

        service.calculate_fixed_rate_snapshots(inv_id, end_date="2026-01-01")

        snapshots = service.get_balance_snapshots(inv_id)
        manual_snapshots = [s for s in snapshots if s["source"] == "manual"]
        assert len(manual_snapshots) == 1
        assert manual_snapshots[0]["balance"] == 99999.0

    def test_edited_calculated_snapshot_survives_recalculation(
        self, db_session: Session
    ):
        """Verify a balance the user corrected is not computed over again."""
        inv_id = _create_investment(
            db_session,
            tag="Savings4",
            interest_rate=10.0,
            interest_rate_type="fixed",
        )
        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -100000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)
        service.calculate_fixed_rate_snapshots(inv_id, end_date="2026-01-01")
        june = next(
            s
            for s in service.get_balance_snapshots(inv_id)
            if s["date"] == "2025-06-01"
        )

        service.update_balance_snapshot(inv_id, june["id"], balance=1234.0)
        service.calculate_fixed_rate_snapshots(inv_id, end_date="2026-01-01")

        snapshots = {s["date"]: s for s in service.get_balance_snapshots(inv_id)}
        assert snapshots["2025-06-01"]["balance"] == 1234.0
        assert snapshots["2025-06-01"]["source"] == "manual"
        assert snapshots["2025-07-01"]["source"] == "calculated"

    def test_recalculation_replaces_the_previous_run(self, db_session: Session):
        """Verify a shorter second run leaves no balances behind from the first."""
        inv_id = _create_investment(
            db_session,
            tag="Savings5",
            interest_rate=10.0,
            interest_rate_type="fixed",
        )
        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -100000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)
        service.calculate_fixed_rate_snapshots(inv_id, end_date="2026-01-01")

        service.calculate_fixed_rate_snapshots(inv_id, end_date="2025-03-15")

        assert [s["date"] for s in service.get_balance_snapshots(inv_id)] == [
            "2025-01-01",
            "2025-02-01",
            "2025-03-01",
            "2025-03-15",
        ]


class TestSnapshotAwareProfitLoss:
    """Tests for profit/loss calculations using snapshot data."""

    def test_profit_loss_uses_snapshot_balance(self, db_session: Session):
        """Verify profit/loss uses snapshot balance instead of transaction-based."""
        inv_id = _create_investment(db_session)
        txn_df = pd.DataFrame(
            [{"date": "2024-01-01", "amount": -100000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)

        service.create_balance_snapshot(inv_id, "2025-06-01", 120000.0)

        metrics = service.calculate_profit_loss(inv_id)
        assert metrics["current_balance"] == 120000.0
        assert metrics["absolute_profit_loss"] == 20000.0
        assert metrics["total_deposits"] == 100000.0

    def test_profit_loss_without_snapshots_uses_transactions(self, db_session: Session):
        """Verify profit/loss falls back to transaction-based when no snapshots."""
        inv_id = _create_investment(db_session)
        txn_df = pd.DataFrame(
            [{"date": "2024-01-01", "amount": -100000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)

        metrics = service.calculate_profit_loss(inv_id)
        assert metrics["current_balance"] == 100000.0
        assert metrics["absolute_profit_loss"] == 0.0


class TestPrimeLinkedCalculation:
    """Tests for prime-linked auto-calculation of snapshots."""

    @staticmethod
    def _seed_rates(db_session, points):
        """Insert BoI rate points so ensure_seeded skips the bundled YAML."""
        from backend.repositories.interest_rates_repository import (
            InterestRatesRepository,
        )

        InterestRatesRepository(db_session).upsert_points(
            "boi_rate", points, source="seed"
        )

    def test_prime_linked_follows_rate_steps(self, db_session: Session):
        """Verify prime-linked balances compound at prime + spread and pick up rate steps."""
        # BoI 3.0 (prime 4.5) until Jul 2025, then BoI 8.5 (prime 10.0)
        self._seed_rates(
            db_session,
            [
                {"date": "2024-01-01", "value": 3.0},
                {"date": "2025-07-01", "value": 8.5},
            ],
        )
        inv_id = _create_investment(
            db_session,
            tag="Prime Savings",
            interest_rate_type="prime_linked",
        )
        # Effective rate: prime - 1.5 => 3.0% first half, 8.5% second half
        db_session.get(Investment, inv_id).rate_spread = -1.5
        db_session.commit()

        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -100000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)

        service.calculate_fixed_rate_snapshots(inv_id, end_date="2026-01-01")

        snapshots = service.get_balance_snapshots(inv_id)
        assert len(snapshots) > 0

        # Mid-year snapshot grew at ~3% only (half a year: ~1.49%)
        mid = next(s for s in snapshots if s["date"] == "2025-07-01")
        assert 101_200 < mid["balance"] < 101_800

        # Final balance sits between flat-3% and flat-8.5% full-year growth
        last = snapshots[-1]
        assert 103_000 < last["balance"] < 108_500
        # And clearly above what flat 3% alone would produce
        assert last["balance"] > 105_000

    def test_prime_linked_falls_back_to_flat_rate_without_series(
        self, db_session: Session
    ):
        """Verify an empty rate series falls back to the stored flat interest_rate."""
        from unittest.mock import patch

        inv_id = _create_investment(
            db_session,
            tag="Prime No Series",
            interest_rate=10.0,
            interest_rate_type="prime_linked",
        )
        db_session.get(Investment, inv_id).rate_spread = -1.5
        db_session.commit()

        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -100000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)

        with patch(
            "backend.services.rates_service.RatesService.get_prime_steps",
            return_value=[],
        ):
            service.calculate_fixed_rate_snapshots(inv_id, end_date="2026-01-01")

        snapshots = service.get_balance_snapshots(inv_id)
        # Flat 10% fallback, same expectation as the fixed-rate test
        assert abs(snapshots[-1]["balance"] - 110000) < 500

    def test_prime_linked_without_spread_exits_early(self, db_session: Session):
        """Verify a prime-linked investment with no spread generates nothing."""
        inv_id = _create_investment(
            db_session,
            tag="Prime Missing Spread",
            interest_rate_type="prime_linked",
        )
        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -100000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)

        service.calculate_fixed_rate_snapshots(inv_id, end_date="2026-01-01")

        assert service.get_balance_snapshots(inv_id) == []

    def test_recalculate_prime_linked_targets_only_prime_investments(
        self, db_session: Session
    ):
        """Verify the bulk recalc touches prime-linked investments only."""
        self._seed_rates(db_session, [{"date": "2024-01-01", "value": 4.0}])
        fixed_id = _create_investment(
            db_session, tag="Fixed A", interest_rate=5.0, interest_rate_type="fixed"
        )
        prime_id = _create_investment(
            db_session, tag="Prime B", interest_rate_type="prime_linked"
        )
        db_session.get(Investment, prime_id).rate_spread = -1.5
        db_session.commit()

        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -1000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)

        count = service.recalculate_prime_linked_snapshots()

        assert count == 1
        assert len(service.get_balance_snapshots(prime_id)) > 0
        assert service.get_balance_snapshots(fixed_id) == []

    def test_a_recorded_balance_restarts_the_compounding(self, db_session: Session):
        """Verify the months after a recorded balance grow from it, not past it."""
        inv_id = _create_investment(db_session, tag="Anchored", interest_rate=10.0)
        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -1000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)
        service.create_balance_snapshot(inv_id, "2025-06-01", 5000.0)

        service.calculate_fixed_rate_snapshots(inv_id, end_date="2025-07-01")

        balances = {s["date"]: s for s in service.get_balance_snapshots(inv_id)}
        assert balances["2025-06-01"]["source"] == "manual"
        assert 5000 < balances["2025-07-01"]["balance"] < 5060

    def test_balances_follow_the_rate_terms_on_save(self, db_session: Session):
        """Verify starting to follow prime fills the balances, and stopping drops them."""
        self._seed_rates(db_session, [{"date": "2024-01-01", "value": 4.0}])
        inv_id = _create_investment(
            db_session, tag="Pakam", interest_rate_type="variable"
        )
        txn_df = pd.DataFrame(
            [{"date": "2025-01-01", "amount": -1000, "description": "Deposit"}]
        )
        service = _make_service(db_session, transactions_df=txn_df)

        service.update_investment(
            inv_id, interest_rate_type="prime_linked", rate_spread=-1.5
        )
        at_first = service.get_balance_snapshots(inv_id)[-1]["balance"]
        service.update_investment(inv_id, rate_spread=1.0)
        assert service.get_balance_snapshots(inv_id)[-1]["balance"] > at_first > 1000

        service.update_investment(inv_id, interest_rate_type="variable")
        assert service.get_balance_snapshots(inv_id) == []


class TestOrphanSnapshots:
    """Snapshots must not survive their investment.

    SQLite runs with ``PRAGMA foreign_keys`` off, so the model's
    ``ondelete="CASCADE"`` does not fire and rowids are reused.
    """

    def test_snapshots_deleted_with_investment(self, db_session):
        """Deleting an investment removes its balance snapshots."""
        repo = InvestmentsRepository(db_session)
        snaps = InvestmentSnapshotsRepository(db_session)
        repo.create_investment(
            category="Investments", tag="Fund A", type_="stocks", name="Fund A")
        inv_id = int(repo.get_all_investments(include_closed=True).iloc[0]["id"])
        snaps.upsert_snapshot(inv_id, "2024-06-30", 250000.0)

        repo.delete_investment(inv_id)
        left = snaps.get_snapshots_for_investment(inv_id)
        assert left.empty, "snapshot outlived its investment"

    def test_new_investment_does_not_inherit_balance(self, db_session):
        """A brand-new investment reusing the rowid has no phantom balance."""
        repo = InvestmentsRepository(db_session)
        snaps = InvestmentSnapshotsRepository(db_session)
        repo.create_investment(
            category="Investments", tag="Fund A", type_="stocks", name="Fund A")
        old_id = int(repo.get_all_investments(include_closed=True).iloc[0]["id"])
        snaps.upsert_snapshot(old_id, "2024-06-30", 250000.0)
        repo.delete_investment(old_id)

        repo.create_investment(
            category="Investments", tag="Fund B", type_="stocks", name="Fund B")
        new_id = int(repo.get_all_investments(include_closed=True).iloc[0]["id"])
        metrics = InvestmentsService(db_session).calculate_profit_loss(new_id)
        assert metrics["current_balance"] == 0.0
