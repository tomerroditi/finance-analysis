"""Pending refunds repository with SQLAlchemy ORM."""

from collections.abc import Collection

import pandas as pd
from sqlalchemy import ColumnElement, Select, delete, select, update
from sqlalchemy.orm import Session

from backend.models.pending_refund import (
    PendingRefund,
    RefundLeftoverDismissal,
    RefundLink,
)
from backend.repositories._sql import chunked


def _read_links(db: Session, stmt: Select) -> pd.DataFrame:
    """Read refund links, with a missing ``refund_split_id`` as ``None``.

    pandas reads a nullable integer column holding any null as floats with
    ``NaN``, which neither compares to a split id nor serializes to JSON.
    """
    links = pd.read_sql(stmt, db.bind)
    if "refund_split_id" in links.columns:
        links["refund_split_id"] = [
            None if pd.isna(v) else int(v) for v in links["refund_split_id"]
        ]
    return links


class PendingRefundsRepository:
    """
    Repository for managing pending refund records using ORM.

    Handles CRUD operations for pending refunds and refund links.
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    def create_pending_refund(
        self,
        source_type: str,
        source_id: int,
        source_table: str,
        expected_amount: float,
        notes: str | None = None,
    ) -> PendingRefund:
        """
        Create a new pending refund record.

        Parameters
        ----------
        source_type : str
            Type of source: 'transaction' or 'split'.
        source_id : int
            ID of the source transaction/split.
        source_table : str
            Canonical table where the source lives (e.g. 'bank_transactions').
        expected_amount : float
            Amount expected to be refunded.
        notes : str, optional
            User notes about this pending refund.

        Returns
        -------
        PendingRefund
            The newly created pending refund record.
        """
        pending = PendingRefund(
            source_type=source_type,
            source_id=source_id,
            source_table=source_table,
            expected_amount=expected_amount,
            notes=notes,
        )
        self.db.add(pending)
        self.db.commit()
        self.db.refresh(pending)
        return pending

    def get_all_pending_refunds(
        self, status: str | Collection[str] | None = None
    ) -> pd.DataFrame:
        """
        Get all pending refunds, optionally filtered by status.

        Parameters
        ----------
        status : str or collection of str, optional
            Filter by status ('pending', 'partial', 'resolved', or 'closed'),
            or by any of several.

        Returns
        -------
        pd.DataFrame
            DataFrame of pending refund records.
        """
        stmt = select(PendingRefund)
        if status:
            wanted = [status] if isinstance(status, str) else list(status)
            stmt = stmt.where(PendingRefund.status.in_(wanted))
        return pd.read_sql(stmt, self.db.bind)

    def get_by_id(self, pending_id: int) -> PendingRefund | None:
        """
        Get a pending refund by ID.

        Parameters
        ----------
        pending_id : int
            ID of the pending refund.

        Returns
        -------
        PendingRefund or None
            The pending refund record, or None if not found.
        """
        return self.db.get(PendingRefund, pending_id)

    def get_pending_for_source(
        self,
        source_type: str,
        source_id: int,
        source_table: str,
    ) -> PendingRefund | None:
        """
        Get pending refund for a specific source.

        Parameters
        ----------
        source_type : str
            Type of source: 'transaction' or 'split'.
        source_id : int
            ID of the source.
        source_table : str
            Table where source lives.

        Returns
        -------
        PendingRefund or None
            The pending refund if exists, None otherwise.
        """
        stmt = (
            select(PendingRefund)
            .where(PendingRefund.source_type == source_type)
            .where(PendingRefund.source_id == source_id)
            .where(PendingRefund.source_table == source_table)
            .order_by(PendingRefund.id.asc())
        )
        # Lowest id wins rather than raising — see the note in
        # BudgetMonthOverrideRepository.get_for_source.
        return self.db.execute(stmt).scalars().first()

    def add_refund_link(
        self,
        pending_refund_id: int,
        refund_transaction_id: int,
        refund_source: str,
        amount: float,
        refund_split_id: int | None = None,
    ) -> RefundLink:
        """
        Link a refund transaction to a pending refund.

        Parameters
        ----------
        pending_refund_id : int
            ID of the pending refund.
        refund_transaction_id : int
            unique_id of the refund transaction.
        refund_source : str
            Table where refund lives.
        amount : float
            Amount this refund covers.
        refund_split_id : int or None, optional
            Split part of the refund transaction the link covers; ``None``
            links the whole transaction.

        Returns
        -------
        RefundLink
            The newly created link.
        """
        link = RefundLink(
            pending_refund_id=pending_refund_id,
            refund_transaction_id=refund_transaction_id,
            refund_source=refund_source,
            amount=amount,
            refund_split_id=refund_split_id,
        )
        self.db.add(link)
        self.db.commit()
        self.db.refresh(link)
        return link

    def get_links_for_pending(self, pending_id: int) -> pd.DataFrame:
        """
        Get all refund links for a pending refund.

        Parameters
        ----------
        pending_id : int
            ID of the pending refund.

        Returns
        -------
        pd.DataFrame
            DataFrame of refund links.
        """
        stmt = select(RefundLink).where(RefundLink.pending_refund_id == pending_id)
        return _read_links(self.db, stmt)

    def get_links_for_pendings(self, pending_ids: list[int]) -> pd.DataFrame:
        """
        Get all refund links for a batch of pending refunds in one query.

        Parameters
        ----------
        pending_ids : list[int]
            IDs of the pending refunds.

        Returns
        -------
        pd.DataFrame
            All matching refund links (with ``pending_refund_id`` column for
            grouping); empty when ``pending_ids`` is empty.
        """
        if not pending_ids:
            return pd.DataFrame()
        stmt = select(RefundLink).where(RefundLink.pending_refund_id.in_(pending_ids))
        return _read_links(self.db, stmt)

    def get_all_links(self) -> pd.DataFrame:
        """
        Get every refund link in the system.

        Returns
        -------
        pd.DataFrame
            All refund link records; empty when none exist.
        """
        return _read_links(self.db, select(RefundLink))

    def update_notes(self, pending_id: int, notes: str | None) -> None:
        """
        Update the notes of a pending refund.

        Parameters
        ----------
        pending_id : int
            ID of the pending refund.
        notes : str or None
            New note text; None or empty clears the note.
        """
        pending = self.db.get(PendingRefund, pending_id)
        if pending:
            pending.notes = notes or None
            self.db.commit()

    def get_leftover_dismissals(self) -> set[tuple[str, int]]:
        """
        Get every refund source whose unlinked remainder was dismissed.

        Returns
        -------
        set[tuple[str, int]]
            ``(refund_source, refund_transaction_id)`` of each dismissal.
        """
        rows = self.db.execute(
            select(
                RefundLeftoverDismissal.refund_source,
                RefundLeftoverDismissal.refund_transaction_id,
            )
        ).all()
        return {(source, int(txn_id)) for source, txn_id in rows}

    def set_leftover_dismissed(
        self, refund_source: str, refund_transaction_id: int, dismissed: bool
    ) -> None:
        """
        Record or withdraw the dismissal of a refund source's remainder.

        Idempotent either way: dismissing twice keeps one row, and restoring
        a remainder that was never dismissed does nothing.

        Parameters
        ----------
        refund_source : str
            Canonical table where the transaction lives.
        refund_transaction_id : int
            unique_id of the transaction.
        dismissed : bool
            True to dismiss the remainder, False to offer it again.
        """
        existing = (
            self.db.execute(
                select(RefundLeftoverDismissal)
                .where(RefundLeftoverDismissal.refund_source == refund_source)
                .where(
                    RefundLeftoverDismissal.refund_transaction_id
                    == refund_transaction_id
                )
            )
            .scalars()
            .all()
        )
        if dismissed and not existing:
            self.db.add(
                RefundLeftoverDismissal(
                    refund_source=refund_source,
                    refund_transaction_id=refund_transaction_id,
                )
            )
        elif not dismissed:
            for record in existing:
                self.db.delete(record)
        self.db.commit()

    def update_status(self, pending_id: int, status: str) -> None:
        """
        Update the status of a pending refund.

        Parameters
        ----------
        pending_id : int
            ID of the pending refund.
        status : str
            New status ('pending', 'partial', 'resolved', or 'closed').
        """
        pending = self.db.get(PendingRefund, pending_id)
        if pending:
            pending.status = status
            self.db.commit()

    def update_expected_amount(
        self, pending_id: int, expected_amount: float, status: str
    ) -> None:
        """
        Update what a pending refund expects back, and the status that follows.

        Parameters
        ----------
        pending_id : int
            ID of the pending refund.
        expected_amount : float
            Positive amount expected to be refunded.
        status : str
            Status under the new amount.
        """
        pending = self.db.get(PendingRefund, pending_id)
        if pending:
            pending.expected_amount = expected_amount
            pending.status = status
            self.db.commit()

    def delete_pending_refund(self, pending_id: int) -> None:
        """
        Delete a pending refund and all its links.

        Parameters
        ----------
        pending_id : int
            ID of the pending refund to delete.
        """
        # Delete all links in a single bulk DELETE instead of fetching each
        # RefundLink and deleting it in a loop (N+1).
        self.db.execute(
            delete(RefundLink).where(RefundLink.pending_refund_id == pending_id)
        )

        pending = self.db.get(PendingRefund, pending_id)
        if pending:
            self.db.delete(pending)
        self.db.commit()

    def delete_for_transactions(
        self, source_tables: list[str], unique_ids: list[int]
    ) -> set[int]:
        """
        Purge every refund record tied to a deleted transaction.

        Removes pending refunds sourced from the transaction (plus their
        links), links that used it as the refund source, and any leftover
        dismissal attached to it. Left behind, these rows are silently
        re-adopted by
        the next transaction that reuses the rowid — ``unique_id`` is a
        per-table auto-increment and SQLite recycles ids.

        Parameters
        ----------
        source_tables : list[str]
            Every accepted spelling of the source table (e.g. both
            ``"cash"`` and ``"cash_transactions"``), since older rows may
            store the service name rather than the table name.
        unique_ids : list[int]
            unique_ids of the deleted transactions.

        Returns
        -------
        set[int]
            Surviving pending refunds that lost a link, whose status no longer
            reflects what came back.
        """
        if not unique_ids:
            return set()

        unfunded: set[int] = set()
        for chunk in chunked(unique_ids):
            self._purge_pending(
                PendingRefund.source_type == "transaction",
                PendingRefund.source_id.in_(chunk),
                PendingRefund.source_table.in_(source_tables),
            )

            # A transaction may also have funded someone else's refund.
            funded = (
                RefundLink.refund_transaction_id.in_(chunk),
                RefundLink.refund_source.in_(source_tables),
            )
            unfunded.update(
                self.db.execute(
                    select(RefundLink.pending_refund_id).where(*funded)
                ).scalars()
            )
            self.db.execute(delete(RefundLink).where(*funded))
        self.delete_leftover_dismissals(source_tables, unique_ids, commit=False)
        self.db.commit()
        return unfunded

    def delete_leftover_dismissals(
        self, source_tables: list[str], unique_ids: list[int], *, commit: bool = True
    ) -> None:
        """
        Forget that the remainders of these transactions were dismissed.

        Parameters
        ----------
        source_tables : list[str]
            Every accepted spelling of the source table.
        unique_ids : list[int]
            unique_ids of the transactions.
        commit : bool, optional
            ``False`` leaves the deletes to the caller's own commit.
        """
        for chunk in chunked(unique_ids):
            self.db.execute(
                delete(RefundLeftoverDismissal).where(
                    RefundLeftoverDismissal.refund_transaction_id.in_(chunk),
                    RefundLeftoverDismissal.refund_source.in_(source_tables),
                )
            )
        if commit:
            self.db.commit()

    def delete_for_splits(self, split_ids: list[int]) -> None:
        """
        Purge every pending refund that was marked on a split slice.

        Split ids are globally unique (``split_transactions`` is one table),
        so no source-table filter is needed. Left behind after the slice is
        deleted or re-split, the refund would be re-adopted by the next slice
        SQLite hands the same id to.

        Parameters
        ----------
        split_ids : list[int]
            Primary keys of the deleted ``split_transactions`` rows.
        """
        if not split_ids:
            return

        for chunk in chunked(split_ids):
            self._purge_pending(
                PendingRefund.source_type == "split",
                PendingRefund.source_id.in_(chunk),
            )
        self.db.commit()

    def _purge_pending(self, *criteria: ColumnElement[bool]) -> None:
        """Delete pending refunds matching ``criteria`` and their links (no commit)."""
        orphan_ids = list(
            self.db.execute(select(PendingRefund.id).where(*criteria)).scalars()
        )
        if orphan_ids:
            self.db.execute(
                delete(RefundLink).where(RefundLink.pending_refund_id.in_(orphan_ids))
            )
            self.db.execute(
                delete(PendingRefund).where(PendingRefund.id.in_(orphan_ids))
            )

    def delete_refund_link(self, link_id: int) -> RefundLink | None:
        """
        Delete a specific refund link.

        Parameters
        ----------
        link_id : int
            ID of the link to delete.

        Returns
        -------
        RefundLink or None
            The deleted link if found, None otherwise.
        """
        link = self.db.get(RefundLink, link_id)
        if link:
            self.db.delete(link)
            self.db.commit()
        return link

    def get_link_by_id(self, link_id: int) -> RefundLink | None:
        """
        Get a refund link by ID.

        Parameters
        ----------
        link_id : int
            ID of the link.

        Returns
        -------
        RefundLink or None
            The link if found, None otherwise.
        """
        return self.db.get(RefundLink, link_id)

    def set_link_split(self, link_id: int, refund_split_id: int | None) -> None:
        """
        Point a link at a split part of its refund transaction, or at all of it.

        Parameters
        ----------
        link_id : int
            ID of the link.
        refund_split_id : int or None
            Split part the link now covers; ``None`` for the whole transaction.
        """
        self.db.execute(
            update(RefundLink)
            .where(RefundLink.id == link_id)
            .values(refund_split_id=refund_split_id)
        )
        self.db.commit()

    def unpin_links_from_splits(self, split_ids: list[int]) -> None:
        """
        Re-point links at deleted split parts back to their whole transaction.

        The refund money is still there — only the parts it was carved into
        are gone (a revert or re-split) — so the link survives, and split ids
        SQLite would hand to the next part never adopt it.

        Parameters
        ----------
        split_ids : list[int]
            Primary keys of the deleted ``split_transactions`` rows.
        """
        if not split_ids:
            return
        for chunk in chunked(split_ids):
            self.db.execute(
                update(RefundLink)
                .where(RefundLink.refund_split_id.in_(chunk))
                .values(refund_split_id=None)
            )
        self.db.commit()
