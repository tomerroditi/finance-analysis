"""Budget month override service with business logic."""

from typing import Any, Literal

import pandas as pd
from sqlalchemy.orm import Session

from backend.constants.tables import canonical_table, table_aliases
from backend.errors import EntityNotFoundException, ValidationException
from backend.models.budget_month_override import BudgetMonthOverride
from backend.repositories.budget_month_override_repository import (
    BudgetMonthOverrideRepository,
)
from backend.repositories.transactions import TransactionsRepository, TxRef


class BudgetMonthOverrideService:
    """Service for reassigning a transaction to a different month in the budget.

    A transaction always keeps its real ``date``; an override only changes
    which month the monthly budget view counts it in. Movement is capped at
    one month before or after the transaction's real month.

    Parameters
    ----------
    db : Session
        SQLAlchemy session for database operations.
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = BudgetMonthOverrideRepository(db)
        self.transactions_repo = TransactionsRepository(db)

    def _get_source_date(
        self,
        source_type: str,
        source_id: int,
        source_table: str,
    ) -> pd.Timestamp | None:
        """Resolve the real transaction date for a source.

        Parameters
        ----------
        source_type : str
            Either 'transaction' or 'split'.
        source_id : int
            unique_id for transactions, split id for splits.
        source_table : str
            Table where the source lives.

        Returns
        -------
        pd.Timestamp or None
            The transaction's real date, or None if it could not be resolved.
        """
        if source_type == "split":
            found = self.transactions_repo.get_split_with_parent(source_id)
            txn = found[1] if found else None
        else:
            txn = self.transactions_repo.get_record(
                TxRef.parse(source_table, source_id)
            )
        return pd.to_datetime(txn.date) if txn else None

    @staticmethod
    def _month_delta(
        from_year: int, from_month: int, to_year: int, to_month: int
    ) -> int:
        """Return the signed number of months from one (year, month) to another."""
        return (to_year - from_year) * 12 + (to_month - from_month)

    def set_override(
        self,
        source_type: Literal["transaction", "split"],
        source_id: int,
        source_table: str,
        override_year: int,
        override_month: int,
    ) -> dict[str, Any]:
        """Reassign a transaction to a different budget month (capped at +/- 1 month).

        If the target month equals the transaction's real month, any existing
        override is removed instead (the transaction reverts to its natural month).

        Parameters
        ----------
        source_type : str
            Either 'transaction' or 'split'.
        source_id : int
            unique_id for transactions, split id for splits.
        source_table : str
            Table where the source lives.
        override_year : int
            Target calendar year.
        override_month : int
            Target calendar month (1-12).

        Returns
        -------
        dict[str, Any]
            The resulting override record, or ``{"removed": True}`` when the
            target is the transaction's real month.

        Raises
        ------
        ValidationException
            If the month is out of range or the move exceeds one month.
        EntityNotFoundException
            If the source transaction cannot be found.
        """
        if not 1 <= override_month <= 12:
            raise ValidationException("override_month must be between 1 and 12")
        source_table = (
            TxRef.parse(source_table, source_id).table
            if source_type == "transaction"
            else canonical_table(source_table)
        )

        source_date = self._get_source_date(source_type, source_id, source_table)
        if source_date is None:
            raise EntityNotFoundException(
                f"Could not resolve {source_type} {source_id} in {source_table}"
            )

        delta = self._month_delta(
            source_date.year, source_date.month, override_year, override_month
        )
        if abs(delta) > 1:
            raise ValidationException(
                "A transaction can only be moved one month before or after "
                "its original month"
            )

        if source_type == "split":
            self._hand_down_parent_override(source_id)

        # An override stored under the table's legacy service spelling would
        # otherwise survive beside the one written now.
        legacy = [t for t in table_aliases(source_table) if t != source_table]
        self.repo.delete_for_sources(source_type, [source_id], legacy)
        # Target is the real month — clear any override so it reverts naturally.
        if delta == 0:
            self.repo.delete_for_source(source_type, source_id, source_table)
            return {"removed": True}

        override = self.repo.upsert(
            source_type=source_type,
            source_id=source_id,
            source_table=source_table,
            override_year=override_year,
            override_month=override_month,
        )
        return self._to_dict(override)

    def _hand_down_parent_override(self, split_id: int) -> None:
        """Give a split transaction's own move to its parts.

        A transaction moved before it was split moves every part (see
        :meth:`get_override_map`). Once one part is moved by itself the parts
        no longer share a month, so each gets the move as its own — otherwise
        a part could never be sent back to its real month.

        Parameters
        ----------
        split_id : int
            The part about to be moved.
        """
        found = self.transactions_repo.get_split_with_parent(split_id)
        if found is None or found[1] is None:
            return
        split, parent = found
        table = canonical_table(split.source)
        inherited = self.get_override_map()["transaction"].get(
            (table, parent.unique_id)
        )
        if inherited is None:
            return
        moved_alone = {
            row.source_id
            for row in self.repo.get_all().itertuples(index=False)
            if row.source_type == "split"
        }
        for part_id in self.transactions_repo.get_split_ids_for_transactions(
            [parent.unique_id], table
        ):
            if part_id not in moved_alone:
                self.repo.upsert("split", part_id, table, *inherited)
        self.repo.delete_for_sources(
            "transaction", [parent.unique_id], table_aliases(table)
        )

    def drop_unreachable(self, source_table: str, unique_ids: list[int]) -> None:
        """Forget the moves that a change of date has made meaningless.

        A move is at most one month away from the transaction's real month, so
        re-dating the transaction can leave its override further off than any
        move could reach — or on the very month it is now dated in.

        Parameters
        ----------
        source_table : str
            Table the re-dated transactions live in.
        unique_ids : list[int]
            unique_ids of the re-dated transactions.
        """
        overrides = self.repo.get_all()
        if overrides.empty or not unique_ids:
            return
        spellings = table_aliases(canonical_table(source_table))
        part_ids = self.transactions_repo.get_split_ids_for_transactions(
            unique_ids, source_table
        )
        for row in overrides.itertuples(index=False):
            touched = (
                row.source_id in part_ids
                if row.source_type == "split"
                else row.source_id in unique_ids and row.source_table in spellings
            )
            dated = (
                self._get_source_date(row.source_type, row.source_id, row.source_table)
                if touched
                else None
            )
            if dated is None:
                continue
            delta = self._month_delta(
                dated.year, dated.month, row.override_year, row.override_month
            )
            if delta == 0 or abs(delta) > 1:
                self.repo.delete(row.id)

    def remove_override(self, override_id: int) -> None:
        """Remove a budget month override by id.

        Parameters
        ----------
        override_id : int
            ID of the override to remove.

        Raises
        ------
        EntityNotFoundException
            If the override does not exist.
        """
        override = self.repo.get_by_id(override_id)
        if not override:
            raise EntityNotFoundException(
                f"Budget month override {override_id} not found"
            )
        self.repo.delete(override_id)

    def get_all(self) -> list[dict[str, Any]]:
        """Get all budget month overrides.

        Returns
        -------
        list[dict[str, Any]]
            List of override records.
        """
        df = self.repo.get_all()
        return df.to_dict(orient="records") if not df.empty else []

    def get_override_map(self) -> dict[str, dict[Any, tuple[int, int]]]:
        """Build lookup maps of active overrides for budget filtering.

        Returns
        -------
        dict[str, dict[Any, tuple[int, int]]]
            Dictionary with keys 'transaction' and 'split'. The 'transaction'
            map is keyed by ``(source_table, source_id)`` — ``unique_id``
            values are per-table auto-increments, so the same integer exists
            in every transaction table and the table must disambiguate. The
            'split' map is keyed by ``source_id`` alone (split ids live in a
            single table). Values are ``(override_year, override_month)``
            tuples. A transaction moved before it was split moves its parts:
            each part without a move of its own is listed with its parent's.
        """
        df = self.repo.get_all()
        if df.empty:
            return {"transaction": {}, "split": {}}

        result: dict[str, dict[Any, tuple[int, int]]] = {
            "transaction": {},
            "split": {},
        }
        for row in df.itertuples(index=False):
            bucket = result.get(row.source_type)
            if bucket is None:
                continue
            value = (int(row.override_year), int(row.override_month))
            if row.source_type == "transaction":
                bucket[(canonical_table(row.source_table), row.source_id)] = value
            else:
                bucket[row.source_id] = value

        if result["transaction"]:
            for part in self.transactions_repo.split_repo.get_data().itertuples(
                index=False
            ):
                inherited = result["transaction"].get(
                    (canonical_table(part.source), part.transaction_id)
                )
                if inherited is not None:
                    result["split"].setdefault(part.id, inherited)
        return result

    @staticmethod
    def _to_dict(override: BudgetMonthOverride) -> dict[str, Any]:
        """Serialize a BudgetMonthOverride ORM object to a plain dict."""
        return {
            "id": override.id,
            "source_type": override.source_type,
            "source_id": override.source_id,
            "source_table": override.source_table,
            "override_year": override.override_year,
            "override_month": override.override_month,
        }
