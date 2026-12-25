"""
Scraped-transaction ingestion for the aggregating transactions repository.

Provides the ``IngestionMixin`` with ``add_scraped_transactions`` (dedup
insert of scraped rows) and its pending-row reconciliation helpers. Mixed
into ``TransactionsRepository`` (see ``core.py``).
"""

import re
from collections import defaultdict
from dataclasses import dataclass
from typing import Any

import pandas as pd
from sqlalchemy import null, select, update

from backend.constants.tables import table_aliases
from backend.models.pending_refund import PendingRefund, RefundLink
from backend.models.transaction import TransactionBase
from backend.repositories.budget_month_override_repository import (
    BudgetMonthOverrideRepository,
)
from backend.repositories.pending_refunds_repository import PendingRefundsRepository
from backend.repositories.savings_goal_repository import SavingsGoalRepository
from backend.repositories.transactions.service_repositories import ServiceRepository

#: Composite key of a row, its columns rendered as strings.
_RowKey = tuple[str, ...]


@dataclass(frozen=True)
class _StoredRow:
    """The identity of one stored transaction, as dedup compares it.

    Attributes
    ----------
    unique_id : int
        The row's id in its table.
    account_name : str or None
        The user's label of the login the row was scraped through.
    account_number : str
        Digits of the provider's account number; empty when unknown.
    billing_date : str or None
        The day a card charged the row to the bank; ``None`` when unknown, and
        for every table that keeps no such day.
    """

    unique_id: int
    account_name: str | None
    account_number: str
    billing_date: str | None = None


def _digits(account_number: Any) -> str:
    """Reduce an account number to its digits, so styling never tells two apart."""
    if account_number is None or pd.isna(account_number):
        return ""
    return re.sub(r"\D", "", str(account_number))


def _value(row: dict[str, Any], column: str, default: Any = None) -> Any:
    """Read a scraped value, with a missing or NaN one as ``default``."""
    value = row.get(column)
    return default if value is None or pd.isna(value) else value


class IngestionMixin:
    """Scraped-data ingestion methods for ``TransactionsRepository``."""

    def add_scraped_transactions(
        self,
        df: pd.DataFrame,
        table_name: str,
        scrape_start_date: str | None = None,
        *,
        provider: str | None = None,
        account_name: str | None = None,
        reconcile_pending: bool = True,
    ) -> None:
        """Persist scraped transactions, skipping rows that already exist.

        Parameters
        ----------
        df : pd.DataFrame
            DataFrame of scraped transactions to insert.  Must contain columns:
            id, provider, date, amount plus any other transaction fields.
        table_name : str
            Target table name; must be one of the five transaction tables.
        scrape_start_date : str, optional
            Start of the scraped window (``YYYY-MM-DD``). When provided,
            existing ``pending`` rows for the scraped provider/account from
            this date onward are reconciled (see Notes). Falls back to the
            earliest date in ``df``.
        provider, account_name : str, optional
            The login that was scraped. Needed for a scrape that returned no
            rows, which still settles the window's pending ones; read from
            ``df`` when omitted.
        reconcile_pending : bool, optional
            ``False`` when the scrape could not read the provider's pending
            list, so a missing pending row says nothing.

        Raises
        ------
        ValueError
            If ``table_name`` is not in the list of supported tables.

        Notes
        -----
        Deduplication is based on the target table's composite key —
        (id, provider, date, amount), or (id, date, amount) for insurance,
        whose policies two providers can report. A match stored through
        *another* login counts only when it is the same account: two people at
        one bank can both be charged the same fee under the same reference on
        the same day. A row dated before ``scrape_start_date`` is a charge that
        posted late, and is matched without its amount, which a foreign
        purchase can still change until it is billed.

        Pending reconciliation: a transaction scraped while still pending can
        settle with a different date or amount (FX conversion, card holds), so
        the settled row fails the duplicate check and BOTH rows persist,
        double-counting the spend. The scrape is authoritative for its window:
        a pending row it reports again is updated in place — keeping its id,
        and with it the tag, note, budget month and savings goal the user gave
        it — and one it no longer reports is deleted. Split parents and rows
        referenced by pending refunds are never deleted.
        """
        if table_name not in self.tables:
            raise ValueError(f"table_name should be one of {self.tables}")

        repo = self.repo_for(table_name)

        # A batch of whole amounts arrives as integers, whose "-200" would
        # never match the "-200.0" the database gives back.
        df = df.assign(amount=df["amount"].astype(float))
        rows = df.to_dict("records")

        settled_ids: set[int] = set()
        if reconcile_pending:
            rows, settled_ids = self._reconcile_pending_rows(
                repo, rows, scrape_start_date, provider, account_name
            )
        rows = self._unseen_rows(repo, rows, scrape_start_date, settled_ids)

        self.db.add_all(repo.model(**self._column_values(repo, row)) for row in rows)
        self.db.commit()

    @staticmethod
    def _column_values(repo: ServiceRepository, row: dict[str, Any]) -> dict[str, Any]:
        """Map a scraped row onto the columns of the table it is stored in."""
        model_columns = {c.name for c in repo.model.__table__.columns}
        values = {
            "id": str(row["id"]),
            "date": str(row["date"]),
            "provider": str(row["provider"]),
            "account_name": row["account_name"],
            "account_number": _value(row, "account_number"),
            "description": _value(row, "description"),
            "amount": float(row["amount"]),
            "category": _value(row, "category"),
            "tag": _value(row, "tag"),
            "source": _value(row, "source", repo.table),
            "type": _value(row, "type", "normal"),
            "status": _value(row, "status", "completed"),
            "note": _value(row, "note"),
        }
        for column in model_columns - TransactionBase.BASE_COLUMN_NAMES:
            if column in row:
                values[column] = _value(row, column)
        return values

    @staticmethod
    def _row_key(row: dict[str, Any], columns: list[str]) -> _RowKey:
        """Render a row's key columns as strings, so DB and scraped types align."""
        return tuple(str(row[column]) for column in columns)

    def _stored_rows(
        self,
        repo: ServiceRepository,
        rows: list[dict[str, Any]],
        columns: list[str],
        exclude: set[int] | None = None,
    ) -> dict[_RowKey, list[_StoredRow]]:
        """Index the stored rows dated like the scraped ones by composite key.

        Read through the session's own connection, so the pending rows the
        reconciliation has just deleted or updated are seen as they now are.
        """
        model = repo.model
        dates = [str(row["date"]) for row in rows]
        stored = self.db.execute(
            select(
                model.unique_id,
                model.id,
                model.provider,
                model.date,
                model.amount,
                model.account_name,
                model.account_number,
                getattr(model, "billing_date", null()).label("billing_date"),
            ).where(model.date >= min(dates), model.date <= max(dates))
        ).mappings()
        index: dict[_RowKey, list[_StoredRow]] = defaultdict(list)
        for row in stored:
            if exclude and row["unique_id"] in exclude:
                continue
            index[self._row_key(dict(row), columns)].append(
                _StoredRow(
                    unique_id=row["unique_id"],
                    account_name=row["account_name"],
                    account_number=_digits(row["account_number"]),
                    billing_date=row["billing_date"],
                )
            )
        return index

    def _unseen_rows(
        self,
        repo: ServiceRepository,
        rows: list[dict[str, Any]],
        scrape_start_date: str | None,
        settled_ids: set[int],
    ) -> list[dict[str, Any]]:
        """Drop the scraped rows that are already stored.

        ``settled_ids`` are the pending rows this scrape has just updated. Each
        already stands for one scraped row, so it is no match for another: two
        identical charges in one scrape are two charges.

        A stored card row takes the billing date it is reported with now: the
        site can move a recent purchase to another bill, and a row stored
        before the date was kept has none.
        """
        if not rows:
            return []
        columns = repo.unique_columns
        late_columns = [c for c in columns if c != "amount"]
        stored = self._stored_rows(repo, rows, columns, settled_ids)
        stored_late = (
            self._stored_rows(repo, rows, late_columns, settled_ids)
            if scrape_start_date
            else {}
        )

        unseen = []
        for row in rows:
            is_late = bool(scrape_start_date) and str(row["date"]) < scrape_start_date
            matches = (
                stored_late.get(self._row_key(row, late_columns), [])
                if is_late
                else stored.get(self._row_key(row, columns), [])
            )
            match = next((m for m in matches if self._same_account(repo, row, m)), None)
            if match is None:
                unseen.append(row)
                continue
            billing_date = _value(row, "billing_date")
            if billing_date and billing_date != match.billing_date:
                self.db.execute(
                    update(repo.model)
                    .where(repo.model.unique_id == match.unique_id)
                    .values(billing_date=billing_date)
                )
        return unseen

    @staticmethod
    def _same_account(
        repo: ServiceRepository, row: dict[str, Any], stored: _StoredRow
    ) -> bool:
        """Whether a stored row with the same key belongs to the same account.

        Within one login the key alone decides, as it always has: a provider
        can move a charge to a replacement card's number. Across logins the
        account number does — the same one is a joint account both people
        track, a different one is another person's charge. A row stored
        without an account number matches either way.
        """
        if not repo.dedup_by_account or stored.account_name == row["account_name"]:
            return True
        scraped = _digits(row.get("account_number"))
        return not (scraped and stored.account_number) or (
            scraped == stored.account_number
        )

    def _reconcile_pending_rows(
        self,
        repo: ServiceRepository,
        rows: list[dict[str, Any]],
        scrape_start_date: str | None,
        provider: str | None,
        account_name: str | None,
    ) -> tuple[list[dict[str, Any]], set[int]]:
        """Settle the window's stored pending rows against a re-scrape of it.

        Changes are flushed but not committed — the caller commits them
        together with the inserted rows so the reconcile is atomic.

        Parameters
        ----------
        repo : ServiceRepository
            Sub-repository whose model/table is being written to.
        rows : list[dict]
            Incoming scraped transactions.
        scrape_start_date : str or None
            Start of the scraped window; falls back to the earliest scraped
            date.
        provider, account_name : str or None
            The login that was scraped; read from ``rows`` when omitted.

        Returns
        -------
        tuple[list[dict], set[int]]
            The scraped rows that did not land on a stored pending one, and
            the ``unique_id`` of every pending row one did land on.
        """
        providers = {provider} if provider else {str(r["provider"]) for r in rows}
        accounts = {account_name} if account_name else {r["account_name"] for r in rows}
        window_start = scrape_start_date or min(
            (str(r["date"]) for r in rows), default=None
        )
        if not window_start or not providers or not accounts:
            return rows, set()

        model = repo.model
        pending = (
            self.db.execute(
                select(model)
                .where(
                    model.status == "pending",
                    model.provider.in_(providers),
                    model.account_name.in_(accounts),
                    model.date >= window_start,
                )
                .order_by(model.unique_id)
            )
            .scalars()
            .all()
        )
        if not pending:
            return rows, set()

        locked = self._undeletable_ids(repo, pending)
        # When two stored rows share a key and only one is reported again, keep
        # the one that carries something.
        pending = sorted(
            pending,
            key=lambda p: (p.unique_id not in locked, not (p.category or p.note)),
        )
        landed = self._land_on_pending(repo, rows, pending)
        settled_ids = set(landed.values())

        deleted = [
            p
            for p in pending
            if p.unique_id not in settled_ids and p.unique_id not in locked
        ]
        for row in deleted:
            self.db.delete(row)
        self._delete_pointers(repo, [p.unique_id for p in deleted])
        self.db.flush()
        remaining = [r for position, r in enumerate(rows) if position not in landed]
        return remaining, settled_ids

    def _land_on_pending(
        self,
        repo: ServiceRepository,
        rows: list[dict[str, Any]],
        pending: list[TransactionBase],
    ) -> dict[int, int]:
        """Update each stored pending row the scrape reports again.

        A scraped row lands on one pending row at most. One that is already
        stored settled is left for the duplicate check instead, so its stale
        pending twin is deleted rather than turned into a second copy.

        Returns
        -------
        dict[int, int]
            Position of each scraped row that landed, mapped to the
            ``unique_id`` it landed on.
        """
        if not rows:
            return {}
        columns = repo.unique_columns
        positions: dict[_RowKey, list[int]] = defaultdict(list)
        for position, row in enumerate(rows):
            positions[self._row_key(row, columns)].append(position)

        pending_ids = {p.unique_id for p in pending}
        for key, stored in self._stored_rows(repo, rows, columns).items():
            if key not in positions:
                continue
            settled = [s for s in stored if s.unique_id not in pending_ids]
            for match in settled:
                taken = next(
                    (
                        position
                        for position in positions[key]
                        if self._same_account(repo, rows[position], match)
                    ),
                    None,
                )
                if taken is not None:
                    positions[key].remove(taken)

        landed: dict[int, int] = {}
        for stored_row in pending:
            key = tuple(str(getattr(stored_row, column)) for column in columns)
            if not positions.get(key):
                continue
            position = positions[key].pop(0)
            landed[position] = stored_row.unique_id
            values = self._column_values(repo, rows[position])
            for column in ("category", "tag", "note"):
                values.pop(column)
            if stored_row.type == "split_parent":
                values.pop("type")
            for column, value in values.items():
                setattr(stored_row, column, value)
        return landed

    def _undeletable_ids(
        self, repo: ServiceRepository, pending: list[TransactionBase]
    ) -> set[int]:
        """Return the pending rows whose id something the user made depends on.

        Splits hang off their parent, and a refund record would be orphaned in
        two directions: the row may BE the expense awaiting a refund, or it may
        be the incoming transaction that FUNDS someone else's refund.
        """
        # Legacy rows may store the service name ("banks") rather than the
        # table name ("bank_transactions"), so both spellings are accepted.
        aliases = table_aliases(repo.table)
        locked = {p.unique_id for p in pending if p.type == "split_parent"}
        locked.update(
            self.db.execute(
                select(PendingRefund.source_id).where(
                    PendingRefund.source_type == "transaction",
                    PendingRefund.source_table.in_(aliases),
                )
            ).scalars()
        )
        locked.update(
            self.db.execute(
                select(RefundLink.refund_transaction_id).where(
                    RefundLink.refund_source.in_(aliases)
                )
            ).scalars()
        )
        return locked

    def _delete_pointers(self, repo: ServiceRepository, unique_ids: list[int]) -> None:
        """Delete what points at deleted rows, without committing.

        SQLite hands a freed ``unique_id`` to the next row inserted, which
        would inherit the budget month or savings goal of the row it replaced.
        """
        if not unique_ids:
            return
        aliases = sorted(table_aliases(repo.table))
        BudgetMonthOverrideRepository(self.db).delete_for_sources(
            "transaction", unique_ids, aliases, commit=False
        )
        SavingsGoalRepository(self.db).delete_links_for_sources(
            "transaction", unique_ids, aliases, commit=False
        )
        PendingRefundsRepository(self.db).delete_leftover_dismissals(
            aliases, unique_ids, commit=False
        )
