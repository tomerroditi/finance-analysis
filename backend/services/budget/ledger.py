"""
Budget claim ledger.

Decides, once for every expense row, which budget pool owns it and in which
month — the one answer the Monthly, Yearly and Project tabs, the Overview, the
trend and the insights strip all read, so no two of them can disagree about
where a shekel went.

Each row gets:

- ``budget_year`` / ``budget_month`` — its budget month override when it has
  one, else the month of its date. Every pool reads this, yearly included: a
  purchase moved into January belongs to January's year.
- ``claim_kind`` — exactly one of ``project`` / ``yearly`` / ``monthly`` /
  ``other``. A project category is the project's whatever its tag; then a
  yearly rule of the row's budget year; then a monthly rule of its budget
  month; anything no rule claims is ``other`` — whether or not the month has
  any rules, so the pools always add up to everything spent.
- ``claim_rule_id`` — the rule that claimed it. Within a kind the most
  specific rule claims first (see :func:`claim_order`). A project row names
  its most specific per-tag rule, never the all-tags anchor, which is the
  project's total; a row no per-tag rule names carries no id.

The module is pure: it takes the rows, the rules and the override map and
touches no database, so its rules are tested on hand-built frames.
"""

from typing import Any

import numpy as np
import pandas as pd

from backend.constants.budget import (
    ALL_TAGS,
    CATEGORY,
    ID,
    MONTH,
    PERIOD_MONTHLY,
    PERIOD_PROJECT,
    PERIOD_TYPE,
    PERIOD_YEARLY,
    TAGS,
    TOTAL_BUDGET,
    YEAR,
)
from backend.constants.tables import TransactionsTableFields
from backend.services.pending_refunds_service import (
    GROSS_AMOUNT_COLUMN,
    restore_gross_amounts,
)

BUDGET_YEAR = "budget_year"
BUDGET_MONTH = "budget_month"
CLAIM_KIND = "claim_kind"
CLAIM_RULE_ID = "claim_rule_id"
NET_AMOUNT = "net_amount"

KIND_PROJECT = "project"
KIND_YEARLY = "yearly"
KIND_MONTHLY = "monthly"
KIND_OTHER = "other"

#: The kinds that make up a month's monthly pool — what its Total Budget caps.
MONTHLY_POOL = (KIND_MONTHLY, KIND_OTHER)


def is_all_tags(tags: list[str] | str | None) -> bool:
    """Return whether a tag list is the all-tags sentinel (case-insensitive).

    The single comparison point for the sentinel — legacy rows stored
    ``"All Tags"`` in mixed case, so exact matches against ``ALL_TAGS``
    silently miss them. Accepts the raw semicolon string too.
    """
    if isinstance(tags, str):
        tags = tags.split(";")
    if not tags:
        return False
    return [str(t).lower() for t in tags] == [ALL_TAGS.lower()]


def claim_order(rules: pd.DataFrame) -> list[int]:
    """Return positions of ``rules`` in the order they claim transactions.

    The most specific rule claims first: a rule naming fewer tags beats one
    naming more, and all-tags goes last so it covers only what no sibling
    tag rule claimed. Ties keep the rules' own order.
    """
    rule_tags = rules[TAGS].tolist()

    def priority(position: int) -> tuple[bool, int, int]:
        """Sort key: all-tags last, then fewer tags first, then position."""
        tags = rule_tags[position]
        return is_all_tags(tags), len(tags), position

    return sorted(range(len(rules)), key=priority)


def budget_months(
    expenses: pd.DataFrame, overrides: dict[str, dict[Any, tuple[int, int]]]
) -> tuple[pd.Series, pd.Series]:
    """Return each row's ``(budget_year, budget_month)``: its override, else its date.

    Parameters
    ----------
    expenses : pd.DataFrame
        Rows carrying ``date``, ``source`` and ``unique_id`` (``split_id``
        for split children).
    overrides : dict
        ``{"transaction": {(table, unique_id): (y, m)}, "split": {split_id:
        (y, m)}}`` as :meth:`BudgetMonthOverrideService.get_override_map`
        builds it.

    Returns
    -------
    tuple[pd.Series, pd.Series]
        Integer year and month series aligned to ``expenses``.
    """
    dates = pd.to_datetime(expenses[TransactionsTableFields.DATE.value])
    year = dates.dt.year
    month = dates.dt.month

    tx_map = overrides.get("transaction") or {}
    if tx_map:
        # `unique_id` is a per-table auto-increment, so it only identifies a
        # row alongside its source table.
        keys = pd.Series(
            list(
                zip(
                    expenses[TransactionsTableFields.SOURCE.value],
                    expenses[TransactionsTableFields.UNIQUE_ID.value],
                    strict=True,
                )
            ),
            index=expenses.index,
            dtype=object,
        )
        year = keys.map({k: v[0] for k, v in tx_map.items()}).fillna(year)
        month = keys.map({k: v[1] for k, v in tx_map.items()}).fillna(month)

    split_map = overrides.get("split") or {}
    split_col = TransactionsTableFields.SPLIT_ID.value
    if split_map and split_col in expenses.columns:
        split_ids = expenses[split_col]
        year = split_ids.map({k: v[0] for k, v in split_map.items()}).fillna(year)
        month = split_ids.map({k: v[1] for k, v in split_map.items()}).fillna(month)

    return year.astype(int), month.astype(int)


def assign_claims(
    expenses: pd.DataFrame,
    rules: pd.DataFrame,
    overrides: dict[str, dict[Any, tuple[int, int]]],
) -> pd.DataFrame:
    """Give every expense row its budget month and the one pool that owns it.

    Parameters
    ----------
    expenses : pd.DataFrame
        Expense rows (non-expense categories and split parents already out),
        with ``date``, ``category``, ``tag``, ``source``, ``unique_id`` and
        ``amount``.
    rules : pd.DataFrame
        Every budget rule, ``tags`` parsed into lists.
    overrides : dict
        The budget month override map (see :func:`budget_months`).

    Returns
    -------
    pd.DataFrame
        A copy of ``expenses`` with :data:`BUDGET_YEAR`, :data:`BUDGET_MONTH`,
        :data:`CLAIM_KIND` and :data:`CLAIM_RULE_ID` added.
    """
    claims = expenses.copy()
    if claims.empty:
        for column in (BUDGET_YEAR, BUDGET_MONTH, CLAIM_KIND, CLAIM_RULE_ID):
            claims[column] = pd.Series(dtype=object)
        return claims

    claims[BUDGET_YEAR], claims[BUDGET_MONTH] = budget_months(claims, overrides)
    # What claims a row depends only on its category, tag and budget month, and
    # a long history repeats few of those. Resolving each distinct combination
    # once keeps the cost from growing as rows x rules: comparing whole columns
    # per rule took seconds on a decade of rules.
    # A missing value factorizes to -1, a code no rule's category or tag has.
    category_codes, categories = pd.factorize(
        claims[TransactionsTableFields.CATEGORY.value]
    )
    tag_codes, tags = pd.factorize(claims[TransactionsTableFields.TAG.value])
    combinations = pd.MultiIndex.from_arrays(
        [category_codes, tag_codes, claims[BUDGET_YEAR], claims[BUDGET_MONTH]]
    )
    row_combination, distinct = combinations.factorize()
    claimants = _Claimants(rules)
    kinds: list[str] = []
    rule_ids: list[Any] = []
    for category_code, tag_code, year, month in distinct:
        kind, rule_id = claimants.owner(
            categories[category_code] if category_code >= 0 else None,
            tags[tag_code] if tag_code >= 0 else None,
            year,
            month,
        )
        kinds.append(kind)
        rule_ids.append(pd.NA if rule_id is None else rule_id)
    claims[CLAIM_KIND] = pd.array(kinds, dtype="str").take(row_combination)
    claims[CLAIM_RULE_ID] = pd.array(rule_ids, dtype="Int64").take(row_combination)
    return claims


class _Claimants:
    """Every rule that can claim a row, looked up by what it claims.

    Each list holds one category's rules in claiming order (see
    :func:`claim_order`), as ``(tags, rule_id)`` with ``tags`` ``None`` for an
    all-tags rule.

    Parameters
    ----------
    rules : pd.DataFrame
        Every budget rule, ``tags`` parsed into lists.
    """

    def __init__(self, rules: pd.DataFrame) -> None:
        self._projects: dict[str, list[tuple[frozenset[str] | None, int]]] = {}
        self._pools: dict[tuple[Any, ...], list[tuple[frozenset[str] | None, int]]] = {}
        if rules.empty:
            return
        columns = [ID, CATEGORY, TAGS, PERIOD_TYPE, YEAR, MONTH]
        records = list(zip(*(rules[c].tolist() for c in columns), strict=True))
        for position in claim_order(rules):
            rule_id, category, tags, period, year, month = records[position]
            if pd.isna(category):
                continue
            all_tags = is_all_tags(tags)
            entry = (None if all_tags else frozenset(tags), int(rule_id))
            if period == PERIOD_PROJECT:
                per_tag = self._projects.setdefault(category, [])
                # The all-tags anchor is the project's total, never a claimant.
                if not all_tags:
                    per_tag.append(entry)
            elif period == PERIOD_YEARLY and pd.notna(year):
                self._pools.setdefault((category, int(year)), []).append(entry)
            elif (
                period == PERIOD_MONTHLY
                and category != TOTAL_BUDGET
                and pd.notna(year)
                and pd.notna(month)
            ):
                key = (category, int(year), int(month))
                self._pools.setdefault(key, []).append(entry)

    def owner(
        self, category: str | None, tag: str | None, year: int, month: int
    ) -> tuple[str, int | None]:
        """Return the kind and rule id that own a row with these values."""
        if category in self._projects:
            return KIND_PROJECT, self._first(self._projects[category], tag)
        for kind, key in (
            (KIND_YEARLY, (category, year)),
            (KIND_MONTHLY, (category, year, month)),
        ):
            rule_id = self._first(self._pools.get(key, []), tag)
            if rule_id is not None:
                return kind, rule_id
        return KIND_OTHER, None

    @staticmethod
    def _first(
        claimants: list[tuple[frozenset[str] | None, int]], tag: str | None
    ) -> int | None:
        """Return the first rule that covers ``tag``, or ``None``."""
        for tags, rule_id in claimants:
            if tags is None or tag in tags:
                return rule_id
        return None


def in_budget_month(claims: pd.DataFrame, year: int, month: int) -> pd.DataFrame:
    """Return the rows whose budget month is ``year``/``month``."""
    if claims.empty:
        return claims
    return claims.loc[(claims[BUDGET_YEAR] == year) & (claims[BUDGET_MONTH] == month)]


def of_kind(claims: pd.DataFrame, *kinds: str) -> pd.DataFrame:
    """Return the rows claimed by any of ``kinds``."""
    if claims.empty:
        return claims
    return claims.loc[claims[CLAIM_KIND].isin(kinds)]


def of_rule(claims: pd.DataFrame, rule_id: int) -> pd.DataFrame:
    """Return the rows rule ``rule_id`` claimed."""
    if claims.empty:
        return claims
    return claims.loc[claims[CLAIM_RULE_ID].eq(int(rule_id)).fillna(False)]


def spent(rows: pd.DataFrame) -> float:
    """Return what ``rows`` cost, as a positive expense figure."""
    if rows is None or rows.empty:
        return 0.0
    return float(rows[TransactionsTableFields.AMOUNT.value].sum() * -1)


def category_breakdown(rows: pd.DataFrame) -> list[dict[str, Any]]:
    """Return what ``rows`` cost per category, largest first.

    Each entry is ``{"category", "amount", "count"}``: ``amount`` is net of
    refunds like :func:`spent`, so the entries sum to the pool's total, and an
    uncategorized row is grouped under ``category = None``.
    """
    if rows is None or rows.empty:
        return []
    category = TransactionsTableFields.CATEGORY.value
    amount = TransactionsTableFields.AMOUNT.value
    names = rows[category].replace("", np.nan)
    grouped = (
        rows[amount].groupby(names, dropna=False, sort=False).agg(["sum", "count"])
    )
    breakdown = [
        {
            "category": None if pd.isna(name) else str(name),
            "amount": float(-total),
            "count": int(count),
        }
        for name, (total, count) in grouped.iterrows()
    ]
    return sorted(breakdown, key=lambda entry: entry["amount"], reverse=True)


def transaction_records(rows: pd.DataFrame) -> list[dict[str, Any]]:
    """Return ``rows`` as the transaction dicts a view lists: gross amounts, no claim columns.

    A pool totals what its rows *cost*, net of refunds, but the list under it
    shows the real transactions the user can act on (see
    :func:`restore_gross_amounts`). A row a refund reduced also carries
    ``net_amount`` — what it counts for in the pool — so the list can say so:
    without it a refund landing in a later month was netted into the purchase's
    month while nothing listed there explained the smaller total. Every other
    row carries ``net_amount = None``.

    Dates go out as plain ``YYYY-MM-DD``: the ledger parses them for month
    arithmetic, and a timestamp is neither what the other transaction lists
    serve nor something a date input or the edit endpoint accepts.
    """
    listed = rows.drop(columns=[CLAIM_KIND, CLAIM_RULE_ID], errors="ignore")
    amount = TransactionsTableFields.AMOUNT.value
    net = None
    if GROSS_AMOUNT_COLUMN in listed.columns:
        reduced = ~np.isclose(listed[amount], listed[GROSS_AMOUNT_COLUMN])
        net = listed[amount].astype(object).where(reduced, None)
    listed = restore_gross_amounts(listed)
    listed[NET_AMOUNT] = net
    date = TransactionsTableFields.DATE.value
    if date in listed.columns:
        listed[date] = pd.to_datetime(listed[date]).dt.strftime("%Y-%m-%d")
    # Cast first: ``where`` alone keeps NaN in a numeric column.
    listed = listed.astype(object).where(listed.notna(), None)
    return listed.to_dict(orient="records")
