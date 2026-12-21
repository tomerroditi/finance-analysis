"""Transaction inputs of the savings-goal service.

Provides ``InputsMixin``: the goals in list order, and everything the
service reads off transactions (the *context*) — each month's realized
surplus for the yearly savings figure, the dated income and spending each
goal's rules and links claim, and the money moving through the bank and cash
accounts that free cash is measured against. Mixed into
``SavingsGoalService`` (see ``core.py``).
"""

from typing import Any

import pandas as pd

from backend.constants.categories import PRIOR_WEALTH_TAG
from backend.constants.tables import TransactionsTableFields, canonical_table
from backend.models.savings_goal import (
    LINK_CONTRIBUTION,
    LINK_UTILIZATION,
    SavingsGoal,
)
from backend.repositories.pending_refunds_repository import PendingRefundsRepository
from backend.services.bank_balance_service import BankBalanceService
from backend.services.cash_balance_service import CashBalanceService
from backend.services.savings_goals.claims import (
    claim_span,
    goals_owning_income,
    in_span,
    rule_mask,
)
from backend.services.transaction_views import INVESTMENT, TransactionViews
from backend.utils import data_cache

# Rows synthesised from prior-wealth balances are opening capital, not income.
# Counting them would hand one month an enormous phantom surplus.
_PRIOR_WEALTH_SOURCES = {"bank_balances", "investments"}

# Insurance rows are not cash flow. Same exclusion the cashflow analysis applies.
_CREDIT_CARD_SOURCE = "credit_card_transactions"
_SURPLUS_EXCLUDED_SOURCES = {"insurance_transactions"}

#: The accounts whose money goals and free cash divide between them.
_LIQUID_SOURCES = {"bank_transactions", "cash_transactions"}

#: ``(source_table, unique_id, split_id)`` — identifies one analysis row.
_RowKey = tuple[Any, Any, int | None]

#: What a stored link points at: ``(source_table, unique_id)`` for a whole
#: transaction, ``("split", split_id)`` for one of its parts.
_SourceRef = tuple[str, int]
_SPLIT = "split"

#: ``(goal_id, link_type)`` — how one row counts toward a goal.
_GoalLink = tuple[int, str]


def _source_ref(source_type: str, source_table: str, source_id: int) -> _SourceRef:
    """Return what a stored ``(source_type, source_table, source_id)`` points at."""
    if source_type == _SPLIT:
        return _SPLIT, int(source_id)
    return canonical_table(source_table), int(source_id)


def _row_ref(key: _RowKey) -> _SourceRef:
    """Return the reference that names exactly the row behind ``key``."""
    table, unique_id, split_id = key
    return (_SPLIT, split_id) if split_id is not None else (table, int(unique_id))


class InputsMixin:
    """Goal order and transaction inputs for ``SavingsGoalService``."""

    def _goals_in_order(self) -> list[SavingsGoal]:
        """Return every goal (active and closed) in list order."""
        return self.repo.get_all_ordered()

    def _opening_liquid(self) -> float:
        """Return the bank and cash money that predates every tracked transaction.

        Each account stores ``current balance - sum(its tracked
        transactions)`` as its prior wealth, so this plus every bank and cash
        transaction up to a date is what the accounts held on that date.

        Returns
        -------
        float
            Combined bank and cash prior wealth, ``0.0`` when none is set up.
        """
        bank = BankBalanceService(self.db).get_total_prior_wealth()
        cash = CashBalanceService(self.db).get_total_prior_wealth()
        return float(bank) + float(cash)

    def _build_context(self) -> dict[str, Any]:
        """Read everything the service needs off transactions, memoised.

        Returns
        -------
        dict
            ``surplus`` — ``{(year, month): float}``, income less spending and
            investing of the rows no goal claims; ``direct`` (income a goal
            claims) and ``utilized`` (spending paid out of a goal, refunds
            netted — see :meth:`_refunds_no_goal_claims`) —
            ``{(year, month): {goal_id: amount}}``; ``invested`` —
            ``{(year, month): float}``, the net money moved into investments
            outside any goal (withdrawals negative), which the surplus already
            took out; ``events`` — ``[(date, goal_id, link_type, amount)]``,
            the dated rows behind ``direct`` and ``utilized``; and ``liquid``
            — ``{(year, month): float}``, the net of every bank and cash
            transaction that month.

        Notes
        -----
        The context is a pure function of the stored rows (it reads no clock),
        so it is shared across requests through ``data_cache`` and rebuilt
        only after a write: the goal list, the yearly figure and every
        ``/budget/analysis`` month all read it. The value is shared — callers
        must treat it as read-only. It sits above the transaction reads in
        the cache's lock order (it calls them; they never call it).
        """
        if self._context_cache is None:
            self._context_cache = data_cache.cached(
                self.db, ("savings_goals.context",), self._compute_context
            )
        return self._context_cache

    def _goals_owning_income(self) -> set[int]:
        """Return the goals with income of their own (see ``claims``)."""
        claimed = ((gid, kind) for _, gid, kind, _ in self._build_context()["events"])
        return goals_owning_income(self._goals_in_order(), claimed)

    def _compute_context(self) -> dict[str, Any]:
        """Do the actual transaction scan behind :meth:`_build_context`."""
        df = self.transactions_service.get_data_for_analysis()
        empty: dict[str, Any] = {
            "surplus": {},
            "direct": {},
            "utilized": {},
            "invested": {},
            "events": [],
            "liquid": {},
        }
        if df.empty:
            return empty

        source_col = TransactionsTableFields.SOURCE.value
        date_col = TransactionsTableFields.DATE.value
        amount_col = TransactionsTableFields.AMOUNT.value
        tag_col = TransactionsTableFields.TAG.value

        df = df[~df[source_col].isin(_SURPLUS_EXCLUDED_SOURCES | _PRIOR_WEALTH_SOURCES)]
        if df.empty:
            return empty

        df = df.copy()
        parsed = pd.to_datetime(df[date_col], errors="coerce")
        df = df[parsed.notna()]
        if df.empty:
            return empty
        parsed = parsed[parsed.notna()]
        df["_year"] = parsed.dt.year.astype(int)
        df["_month"] = parsed.dt.month.astype(int)
        df["_date"] = parsed.dt.strftime("%Y-%m-%d")

        # Every row counts here, opening capital tagged as such included: the
        # account's stored prior wealth was derived net of all of them.
        liquid_rows = df[df[source_col].isin(_LIQUID_SOURCES)]
        liquid = {
            (int(y), int(m)): float(v)
            for (y, m), v in liquid_rows.groupby(["_year", "_month"])[amount_col]
            .sum()
            .items()
        }

        if tag_col in df.columns:
            df = df[df[tag_col] != PRIOR_WEALTH_TAG]
        if df.empty:
            return {**empty, "liquid": liquid}

        keys = self._row_keys(df)
        goal_of = self._goal_by_transaction(df, keys)
        refunded = self._refunds_no_goal_claims(keys, goal_of)
        df["_goal_id"] = [goal_of.get(k, (None, None))[0] for k in keys]
        df["_link_type"] = [goal_of.get(k, (None, None))[1] for k in keys]
        df["_refunded"] = [refunded.get(_row_ref(k), 0.0) for k in keys]

        # A card row only reaches a goal as money spent out of it.
        is_card = df[source_col] == _CREDIT_CARD_SOURCE
        card_income = is_card & (df["_link_type"] == LINK_CONTRIBUTION)
        linked = df[df["_goal_id"].notna() & ~card_income]

        # The surplus measures a month the way the Income & Expenses card
        # does — the spending view, card purchases on the day they were made
        # and a matched refund in its purchase's month — less what the goals
        # claim for themselves.
        surplus: dict[tuple[int, int], float] = {}
        invested: dict[tuple[int, int], float] = {}
        spending = TransactionViews(self.db).spending(exclude_pending_refunds=False)
        unlinked = spending.rows[
            [k not in goal_of for k in self._row_keys(spending.rows)]
        ]
        if not unlinked.empty:
            parsed_unlinked = pd.to_datetime(unlinked[date_col])
            unlinked = unlinked.assign(
                _ym=list(
                    zip(parsed_unlinked.dt.year, parsed_unlinked.dt.month, strict=True)
                )
            )
            # Expenses and investments are negative in the raw convention, so
            # summing every kind straight through already nets them out.
            combined = unlinked.groupby("_ym")[amount_col].sum()
            investments = (
                unlinked[unlinked["kind"] == INVESTMENT]
                .groupby("_ym")[amount_col]
                .sum()
            )
            surplus = {(int(y), int(m)): float(v) for (y, m), v in combined.items()}
            invested = {
                (int(y), int(m)): -float(v) for (y, m), v in investments.items()
            }

        direct: dict[tuple[int, int], dict[int, float]] = {}
        utilized: dict[tuple[int, int], dict[int, float]] = {}
        events: list[tuple[str, int, str, float]] = []
        for _, row in linked.iterrows():
            key = (int(row["_year"]), int(row["_month"]))
            goal_id = int(row["_goal_id"])
            raw = float(row[amount_col])
            # Income counts as it arrives and spending by what it cost, so a
            # refund nets against the purchase it repays.
            if row["_link_type"] == LINK_CONTRIBUTION:
                bucket, amount = direct, raw
            elif raw < 0:
                bucket, amount = utilized, max(0.0, -raw - row["_refunded"])
            else:
                bucket, amount = utilized, -raw
            bucket.setdefault(key, {})
            bucket[key][goal_id] = bucket[key].get(goal_id, 0.0) + amount
            events.append((row["_date"], goal_id, row["_link_type"], amount))

        return {
            "surplus": surplus,
            "direct": direct,
            "utilized": utilized,
            "invested": invested,
            "events": events,
            "liquid": liquid,
        }

    @staticmethod
    def _row_keys(df: pd.DataFrame) -> list[_RowKey]:
        """Build ``(source_table, unique_id, split_id)`` keys for each row.

        ``unique_id`` is a per-table auto-increment, so it only identifies a
        transaction when paired with its table — see
        ``.claude/rules/backend_repositories.md``.
        """
        source_col = TransactionsTableFields.SOURCE.value
        uid_col = TransactionsTableFields.UNIQUE_ID.value
        split_col = TransactionsTableFields.SPLIT_ID.value
        splits = (
            df[split_col] if split_col in df.columns else pd.Series([None] * len(df))
        )
        return [
            (src, uid, None if pd.isna(sid) else int(sid))
            for src, uid, sid in zip(df[source_col], df[uid_col], splits, strict=True)
        ]

    def _refunds_no_goal_claims(
        self, keys: list[_RowKey], goal_of: dict[_RowKey, _GoalLink]
    ) -> dict[_SourceRef, float]:
        """Return what came back on each purchase through refunds no goal claims.

        A refund linked to its purchase cancels it in the purchase's month, so
        a goal that paid for the purchase paid only what never came back. A
        refund some goal claims already counts there as it arrives; taking it
        off the purchase as well would return the money twice.

        Parameters
        ----------
        keys : list
            :meth:`_row_keys` of the analysis rows.
        goal_of : dict
            :meth:`_goal_by_transaction` of the same rows.

        Returns
        -------
        dict
            Purchase -> amount refunded.
        """
        refunds = PendingRefundsRepository(self.db)
        pending = refunds.get_all_pending_refunds()
        links = refunds.get_all_links()
        if pending.empty or links.empty:
            return {}
        purchases = {
            int(row.id): _source_ref(row.source_type, row.source_table, row.source_id)
            for row in pending.itertuples()
        }
        unclaimed = {_row_ref(key) for key in keys if key not in goal_of}
        refunded: dict[_SourceRef, float] = {}
        for link in links.itertuples():
            refund = (
                (_SPLIT, int(link.refund_split_id))
                if pd.notna(link.refund_split_id)
                else (
                    canonical_table(link.refund_source),
                    int(link.refund_transaction_id),
                )
            )
            purchase = purchases.get(int(link.pending_refund_id))
            if purchase is not None and refund in unclaimed:
                refunded[purchase] = refunded.get(purchase, 0.0) + float(link.amount)
        return refunded

    @staticmethod
    def _rows_by_source(
        df: pd.DataFrame, keys: list[_RowKey]
    ) -> dict[_SourceRef, list[_RowKey]]:
        """Index the rows by everything a link can point at to reach them.

        A split part answers to its own id and to the transaction it was cut
        from, whose own row leaves the analysis once it is split.
        """
        rows: dict[_SourceRef, list[_RowKey]] = {}
        for key in keys:
            rows.setdefault(_row_ref(key), []).append(key)
        if "parent_unique_id" in df.columns:
            for key, parent in zip(keys, df["parent_unique_id"], strict=True):
                if pd.notna(parent):
                    rows.setdefault((key[0], int(parent)), []).append(key)
        return rows

    def _goal_by_transaction(
        self, df: pd.DataFrame, keys: list[_RowKey]
    ) -> dict[_RowKey, _GoalLink]:
        """Map each linked transaction key to its ``(goal_id, link_type)``.

        Explicit per-transaction links win over both category/tag rules, so a
        single correction on one transaction always beats the broad rule, and
        a utilization rule wins over a contribution rule on the same row. A
        link on a transaction that was split since reaches every part of it,
        except a part with a link of its own.

        Rules claim rows from the goal's start month through the month it
        closed in (a closed goal's rules stop there). Spending that predates
        the goal was never paid for out of it, so it stays an ordinary expense
        of the month it happened in. When two goals' rules match one row, the
        goal higher in the list takes it.

        Parameters
        ----------
        df : pd.DataFrame
            Analysis rows.
        keys : list
            :meth:`_row_keys` of ``df``, positionally aligned with it.

        Returns
        -------
        dict
            Row key -> ``(goal_id, link_type)`` for every linked row.
        """
        mapping: dict[_RowKey, _GoalLink] = {}
        goals = self._goals_in_order()
        spans = {g.id: claim_span(g) for g in goals}
        row_months = list(zip(df["_year"], df["_month"], strict=True))

        def claim(goal: SavingsGoal, category: str, tags: str | None) -> list[_RowKey]:
            matches = rule_mask(df, category, tags)
            return [
                key
                for key, matched, row_month in zip(
                    keys, matches, row_months, strict=True
                )
                if matched and in_span(row_month, spans[goal.id])
            ]

        for goal in goals:
            if goal.contribution_category:
                for key in claim(
                    goal, goal.contribution_category, goal.contribution_tags
                ):
                    mapping.setdefault(key, (goal.id, LINK_CONTRIBUTION))

        # Walked bottom-up so the goal higher in the list writes last.
        for goal in reversed(goals):
            if goal.utilization_category:
                for key in claim(
                    goal, goal.utilization_category, goal.utilization_tags
                ):
                    mapping[key] = (goal.id, LINK_UTILIZATION)

        links = self.repo.get_links().to_dict("records")
        if links:
            month_of = dict(zip(keys, row_months, strict=True))
            rows_by_source = self._rows_by_source(df, keys)
            # Split links go last, so a part's own link beats its parent's.
            for link in sorted(links, key=lambda row: row["source_type"] == _SPLIT):
                goal_id = int(link["goal_id"])
                span = spans.get(goal_id, (None, None))
                source = _source_ref(
                    link["source_type"], link["source_table"], link["source_id"]
                )
                for key in rows_by_source.get(source, []):
                    if in_span(month_of[key], span):
                        mapping[key] = (goal_id, link["link_type"])
        return mapping
