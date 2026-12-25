"""
Balance-snapshot operations for the investments service.

Provides the ``SnapshotsMixin`` with snapshot CRUD and the fixed-rate
snapshot generator (daily compounding). Mixed into ``InvestmentsService``
(see ``core.py``).
"""

from datetime import date, datetime, timedelta
from typing import Any

import numpy as np
import pandas as pd

from backend.services.investments.timeline import CLOSED_SOURCE


class SnapshotsMixin:
    """Balance-snapshot methods for ``InvestmentsService``."""

    def create_balance_snapshot(
        self,
        investment_id: int,
        date: str,
        balance: float,
        source: str = "manual",
    ) -> None:
        """Create or update a balance snapshot for an investment.

        Parameters
        ----------
        investment_id : int
            ID of the investment.
        date : str
            Snapshot date in ``YYYY-MM-DD`` format.
        balance : float
            Market value on this date.
        source : str
            Origin: ``"manual"``, ``"scraped"`` or ``"calculated"``.

        Raises
        ------
        EntityNotFoundException
            If no investment with ``investment_id`` exists.
        """
        self.investments_repo.get_by_id(investment_id)
        self.snapshots_repo.upsert_snapshot(investment_id, date, balance, source)

    def get_balance_snapshots(self, investment_id: int) -> list[dict[str, Any]]:
        """Get all balance snapshots for an investment.

        Parameters
        ----------
        investment_id : int
            ID of the investment.

        Returns
        -------
        list[dict]
            Snapshot records ordered by date, with ``NaN`` replaced by ``None``.
            A closed investment's list ends with its derived zero
            (``id=None``, ``source="closed"``): it is what valuation reads, so
            it is shown, but it is not stored and cannot be edited. A stored
            snapshot on that date is shadowed by it and left out.

        Raises
        ------
        EntityNotFoundException
            If no investment with ``investment_id`` exists.
        """
        inv = self.investments_repo.get_by_id(investment_id).iloc[0]
        df = self.snapshots_repo.get_snapshots_for_investment(investment_id)
        records = [] if df.empty else df.replace({np.nan: None}).to_dict("records")
        closing_date = self._timeline(inv).closing_date
        if closing_date is None:
            return records
        return [r for r in records if r["date"] != closing_date] + [
            {
                "id": None,
                "investment_id": investment_id,
                "date": closing_date,
                "balance": 0.0,
                "source": CLOSED_SOURCE,
            }
        ]

    def update_balance_snapshot(
        self, investment_id: int, snapshot_id: int, **fields: Any
    ) -> None:
        """Update a balance snapshot, making it the user's own.

        The edited snapshot becomes ``"manual"``: one still marked
        ``"calculated"`` or ``"scraped"`` is replaced by the next
        recalculation or sync, and the edit with it.

        Parameters
        ----------
        investment_id : int
            ID of the investment the snapshot belongs to.
        snapshot_id : int
            ID of the snapshot to update.
        **fields
            Column names and new values. Nothing is written when empty.

        Raises
        ------
        EntityNotFoundException
            If the investment has no snapshot with ``snapshot_id``.
        EntityAlreadyExistsException
            If the new date already holds another snapshot of the investment.
        """
        self.snapshots_repo.require_snapshot(investment_id, snapshot_id)
        if not fields:
            return
        self.snapshots_repo.update_snapshot(
            snapshot_id, **{**fields, "source": "manual"}
        )

    def delete_balance_snapshot(self, investment_id: int, snapshot_id: int) -> None:
        """Delete one of an investment's balance snapshots.

        Parameters
        ----------
        investment_id : int
            ID of the investment the snapshot belongs to.
        snapshot_id : int
            ID of the snapshot to delete.

        Raises
        ------
        EntityNotFoundException
            If the investment has no snapshot with ``snapshot_id``.
        """
        self.snapshots_repo.require_snapshot(investment_id, snapshot_id)
        self.snapshots_repo.delete_snapshot(snapshot_id)

    def calculate_fixed_rate_snapshots(
        self,
        investment_id: int,
        end_date: str | None = None,
    ) -> None:
        """Generate calculated balance snapshots for a rate-bearing investment.

        Replays the transaction timeline with daily compounding to produce
        monthly snapshots, which replace the existing ``"calculated"`` ones in a
        single commit; manual/scraped snapshots are preserved, and compounding
        carries on from them: what the bank said beats what was worked out. The
        replayed balance never drops below zero — an over-withdrawal empties the holding
        instead of producing negative snapshots.

        Supports two rate types:

        - ``fixed`` — constant ``interest_rate`` for the whole timeline.
        - ``prime_linked`` — the rate is the Israeli prime rate plus
          ``rate_spread`` and follows every Bank of Israel decision; the
          daily rate is re-derived whenever the walk crosses a rate step.
          Falls back to the flat ``interest_rate`` when the rate series
          is empty.

        Parameters
        ----------
        investment_id : int
            ID of the investment (``interest_rate_type == "fixed"`` with a
            non-null ``interest_rate``, or ``"prime_linked"`` with a
            non-null ``rate_spread``).
        end_date : str, optional
            End date for calculation in ``YYYY-MM-DD`` format.
            Defaults to today.
        """
        investment = self.investments_repo.get_by_id(investment_id)
        inv = investment.iloc[0]

        rate_type = inv.get("interest_rate_type")
        spread = inv.get("rate_spread")
        spread = None if pd.isna(spread) else float(spread)
        is_fixed = rate_type == "fixed" and bool(inv.get("interest_rate"))
        is_prime = rate_type == "prime_linked" and spread is not None
        if not is_fixed and not is_prime:
            return

        transactions_df = self._fetch_transactions_for_investment(
            inv["category"], inv["tag"], investment_id=investment_id
        )
        if transactions_df.empty:
            return

        transactions_df = transactions_df.copy()
        transactions_df["date"] = pd.to_datetime(transactions_df["date"])
        transactions_df["amount"] = pd.to_numeric(
            transactions_df["amount"], errors="coerce"
        ).fillna(0.0)
        transactions_df = transactions_df.sort_values("date")

        start = transactions_df["date"].min().date()
        end = (
            datetime.strptime(end_date, "%Y-%m-%d").date() if end_date else date.today()
        )

        # Piecewise-constant daily-rate curve: [(effective_date, daily_rate)],
        # ascending. Fixed investments get a single step; prime-linked ones
        # get one step per Bank of Israel decision (prime + spread).
        def _daily(annual_pct: float) -> float:
            """Convert an annual percentage rate to a daily compounding rate."""
            return (1 + annual_pct / 100.0) ** (1 / 365) - 1

        rate_curve: list[tuple[date, float]] = []
        if is_prime:
            from backend.services.rates_service import RatesService

            prime_steps = RatesService(self.db).get_prime_steps(
                start.strftime("%Y-%m-%d")
            )
            rate_curve = [
                (
                    datetime.strptime(s["date"], "%Y-%m-%d").date(),
                    _daily(s["value"] + spread),
                )
                for s in prime_steps
            ]
        if not rate_curve:
            # Fixed rate, or prime-linked with an empty rate series.
            flat_rate = inv.get("interest_rate")
            if not flat_rate:
                return
            rate_curve = [(start, _daily(float(flat_rate)))]

        txn_by_date = (
            transactions_df.groupby(transactions_df["date"].dt.date)["amount"]
            .sum()
            .to_dict()
        )

        known_balances: dict[str, float] = {}
        snapshots = self.snapshots_repo.get_snapshots_for_investment(investment_id)
        if not snapshots.empty:
            real = snapshots[snapshots["source"] != "calculated"]
            known_balances = dict(zip(real["date"], real["balance"], strict=True))

        # Simulate daily compounding, advancing along the rate curve
        calculated: dict[str, float] = {}
        balance = 0.0
        current = start
        daily_rate = rate_curve[0][1]
        next_step = 1

        while current <= end:
            # Pick up rate steps that have come into effect
            while next_step < len(rate_curve) and rate_curve[next_step][0] <= current:
                daily_rate = rate_curve[next_step][1]
                next_step += 1

            # Apply transactions for this day (negative = deposit adds to balance).
            # A withdrawal larger than the holding empties it; the excess is a
            # data-entry error, not a debt, so the balance floors at zero
            # rather than persisting negative snapshots.
            if current in txn_by_date:
                balance = max(balance - txn_by_date[current], 0.0)

            if balance > 0:
                balance *= 1 + daily_rate

            # A recorded balance already includes its day's flows and interest.
            balance = known_balances.get(current.isoformat(), balance)

            # Monthly snapshots: first of each month, plus the end date.
            if current.day == 1 or current == end:
                calculated[current.strftime("%Y-%m-%d")] = round(balance, 2)

            current += timedelta(days=1)

        self.snapshots_repo.replace_snapshots_from_source(
            investment_id, "calculated", calculated
        )

    def recalculate_prime_linked_snapshots(self) -> int:
        """Regenerate calculated snapshots for every open prime-linked investment.

        Run daily with the Bank of Israel rate check, so the balances keep
        growing and pick up new deposits and rate decisions on their own.

        Returns
        -------
        int
            Number of investments recalculated.
        """
        df = self.investments_repo.get_all_investments(include_closed=False)
        if df.empty or "interest_rate_type" not in df.columns:
            return 0

        prime_linked = df[df["interest_rate_type"] == "prime_linked"]
        for _, row in prime_linked.iterrows():
            self.calculate_fixed_rate_snapshots(int(row["id"]))
        return len(prime_linked)
