"""Pending refunds service with business logic."""

import logging
from collections.abc import Collection, Iterable
from typing import Any, Literal

import pandas as pd
from sqlalchemy.orm import Session

from backend.constants.tables import TransactionsTableFields, canonical_table
from backend.errors import EntityNotFoundException, ValidationException
from backend.repositories.pending_refunds_repository import PendingRefundsRepository
from backend.repositories.transactions import TransactionsRepository, TxRef
from backend.services.refund_tag_alignment import RefundTagAlignmentService, Tagging

logger = logging.getLogger(__name__)

#: Amounts closer than this are the same amount: money is stored as floats, so
#: 33.33 + 33.33 + 33.34 can fall a hair short of 100.
_EPS = 0.005

#: Statuses of a refund that still expects money back.
OPEN_STATUSES = ("pending", "partial")


def refund_status(expected: float, refunded: float) -> str:
    """
    Tell how far an open refund has come back.

    Parameters
    ----------
    expected : float
        Amount expected back.
    refunded : float
        Amount linked so far.

    Returns
    -------
    str
        ``"pending"``, ``"partial"`` or ``"resolved"``.
    """
    if refunded <= _EPS:
        return "pending"
    return "resolved" if refunded >= expected - _EPS else "partial"


def _remaining(expected: float, refunded: float) -> float:
    """Return what is still owed, with a rounding crumb read as nothing."""
    remaining = float(expected) - float(refunded)
    return remaining if remaining > _EPS else 0.0


class PendingRefundsService:
    """
    Service for pending refund business logic.

    Coordinates marking transactions as pending refunds,
    linking actual refunds, and calculating budget adjustments.

    Parameters
    ----------
    db : Session
        SQLAlchemy session for database operations.
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = PendingRefundsRepository(db)
        self.transactions_repo = TransactionsRepository(db)

    def mark_as_pending_refund(
        self,
        source_type: Literal["transaction", "split"],
        source_id: int,
        source_table: str,
        expected_amount: float,
        notes: str | None = None,
    ) -> dict[str, Any]:
        """
        Mark a transaction or split as expecting a refund.

        Parameters
        ----------
        source_type : str
            Either 'transaction' or 'split'.
        source_id : int
            ID of the source (unique_id for transactions, id for splits).
        source_table : str
            Table name: 'banks', 'credit_cards', or 'cash'.
        expected_amount : float
            Positive amount expected to be refunded.
        notes : str, optional
            User notes about this pending refund.

        Returns
        -------
        dict
            The created pending refund record as dict.

        Raises
        ------
        ValidationException
            If expected_amount is not positive, exceeds the source amount,
            the source transaction/split does not exist, or the source is
            already marked.
        """
        if expected_amount <= 0:
            raise ValidationException("Expected refund amount must be positive")

        # Store the canonical table name. Callers pass service names ("banks")
        # or table names ("bank_transactions") interchangeably, and the
        # re-scrape purge guard in the ingestion repository matches on the
        # table name — a row saved as "banks" left its transaction unprotected
        # and the refund orphaned when the row was re-scraped.
        source_table = canonical_table(source_table)

        # A refund can only be expected on money that was actually spent: the
        # source must resolve, and the expectation is capped at its amount.
        self._check_within_source(expected_amount, source_type, source_id, source_table)

        existing = self.repo.get_pending_for_source(
            source_type, source_id, source_table
        )
        if existing:
            raise ValidationException(
                f"This {source_type} is already marked as pending refund"
            )

        pending = self.repo.create_pending_refund(
            source_type=source_type,
            source_id=source_id,
            source_table=source_table,
            expected_amount=expected_amount,
            notes=notes,
        )

        return {
            "id": pending.id,
            "source_type": pending.source_type,
            "source_id": pending.source_id,
            "source_table": pending.source_table,
            "expected_amount": pending.expected_amount,
            "status": pending.status,
            "notes": pending.notes,
        }

    def _check_within_source(
        self,
        expected_amount: float,
        source_type: str,
        source_id: int,
        source_table: str,
    ) -> None:
        """
        Refuse an expectation larger than the purchase it is on.

        Parameters
        ----------
        expected_amount : float
            Amount expected back.
        source_type : str
            Either 'transaction' or 'split'.
        source_id : int
            unique_id for transactions, split id for splits.
        source_table : str
            Canonical table name of the transaction.

        Raises
        ------
        ValidationException
            If the source does not exist or is smaller than the expectation.
        """
        source_amount = self._resolve_source_amount(
            source_type, source_id, source_table
        )
        if expected_amount > abs(source_amount) + 1e-6:
            raise ValidationException(
                f"Expected refund amount cannot exceed the {source_type} "
                f"amount ({abs(source_amount):.2f})"
            )

    def _resolve_source_amount(
        self, source_type: str, source_id: int, source_table: str
    ) -> float:
        """
        Look up the amount of the transaction or split a refund is marked on.

        Parameters
        ----------
        source_type : str
            Either 'transaction' or 'split'.
        source_id : int
            unique_id for transactions, split id for splits.
        source_table : str
            Canonical table name of the transaction (ignored for splits,
            whose ids are global).

        Returns
        -------
        float
            The signed amount of the source row.

        Raises
        ------
        ValidationException
            If the source table is unknown or the row does not exist.
        """
        if source_type == "split":
            split = self.transactions_repo.split_repo.get_split(source_id)
            if split is None:
                raise ValidationException(f"Split {source_id} does not exist")
            return float(split.amount)

        txn = self.transactions_repo.get_record(TxRef.parse(source_table, source_id))
        if txn is None:
            raise ValidationException(
                f"Transaction {source_id} does not exist in {source_table}"
            )
        return float(txn.amount)

    def get_allocated_for_transaction(self, transaction_id: int, source: str) -> float:
        """
        Return the total amount of a refund transaction allocated to refunds.

        Sums link amounts across ALL pending refunds this transaction funds.
        Source strings are normalized (table vs service name variants), so
        links recorded as ``"banks"`` and ``"bank_transactions"`` count as
        the same transaction.

        Parameters
        ----------
        transaction_id : int
            unique_id of the refund transaction.
        source : str
            Table or service name where the transaction lives.

        Returns
        -------
        float
            Total allocated amount (0.0 when unlinked).
        """
        links = self.repo.get_all_links()
        if links.empty:
            return 0.0
        canonical = canonical_table(source)
        mask = (links["refund_transaction_id"] == transaction_id) & (
            links["refund_source"].map(canonical_table) == canonical
        )
        return float(links.loc[mask, "amount"].sum())

    def link_refund(
        self,
        pending_refund_id: int,
        refund_transaction_id: int,
        refund_source: str,
        amount: float,
        retag: bool = False,
        refund_split_id: int | None = None,
    ) -> dict[str, Any]:
        """
        Link a refund transaction to a pending refund.

        A single refund transaction may fund multiple pending refunds, as
        long as the total allocated across all of them does not exceed the
        transaction's amount. The linked amount is clamped to the pending
        refund's remaining expectation.

        The linked money must sit under the purchase's category and tag, or
        the refund would cancel the purchase in the totals but not in the
        purchase's own category. When it does not, ``retag`` moves it there
        (see :class:`RefundTagAlignmentService`); without it the link is
        refused.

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
        retag : bool, optional
            Move the linked money under the purchase's category and tag when
            it sits elsewhere — retagging it, or carving it off as a split
            part when it is only part of the refund. Default is ``False``.
        refund_split_id : int or None, optional
            The split part of the refund transaction to link, when it is
            split. Picked automatically when omitted.

        Returns
        -------
        dict
            Updated pending refund status with total refunded.

        Raises
        ------
        EntityNotFoundException
            If pending refund not found.
        ValidationException
            If the amount is not positive, ``refund_source`` is not a known
            table, the transaction is already linked to this pending refund,
            the amount exceeds what's still available on the transaction (or
            its split part), the split part is not the transaction's, or the
            refund's tag differs from the purchase's and ``retag`` is off.
        """
        pending = self.repo.get_by_id(pending_refund_id)
        if not pending:
            raise EntityNotFoundException(
                f"Pending refund {pending_refund_id} not found"
            )

        if pending.status in ("closed", "resolved"):
            raise ValidationException(
                f"Cannot link a refund to a {pending.status} record"
            )

        if amount <= 0:
            raise ValidationException("Refund amount must be positive")

        refund_ref = TxRef.parse(refund_source, refund_transaction_id)

        # The same transaction may fund several pending refunds, but only
        # once per pending refund.
        existing_links = self.repo.get_links_for_pending(pending_refund_id)
        if not existing_links.empty:
            canonical = canonical_table(refund_source)
            duplicate = (
                (existing_links["refund_transaction_id"] == refund_transaction_id)
                & (existing_links["refund_source"].map(canonical_table) == canonical)
            ).any()
            if duplicate:
                raise ValidationException(
                    "This transaction is already linked to this refund request"
                )

        alignment = RefundTagAlignmentService(self.db)
        target = alignment.purchase_tagging(pending)

        # Validate against the money still available on the transaction
        # (skipped when the transaction can't be resolved, e.g. manual data).
        txn = self.transactions_repo.get_record(refund_ref)
        current = None
        if txn is not None:
            allocated = self.get_allocated_for_transaction(
                refund_transaction_id, refund_source
            )
            available = float(txn.amount) - allocated
            if amount > available + 1e-6:
                raise ValidationException(
                    f"Only {max(0.0, available):.2f} of this transaction is still "
                    "available for refund matching"
                )
            if txn.type == "split_parent":
                refund_split_id, current = self._resolve_refund_part(
                    alignment,
                    refund_source,
                    refund_transaction_id,
                    amount,
                    target,
                    refund_split_id,
                )
            elif refund_split_id is not None:
                raise ValidationException("This transaction is not split")
            else:
                current = Tagging.of(txn.category, txn.tag)
        elif refund_split_id is not None:
            raise ValidationException("This transaction is not split")

        mismatched = target is not None and current is not None and current != target
        if mismatched and not retag:
            raise ValidationException(
                "The refund is tagged differently from the purchase it pays back; "
                "link it with retag to move it under the purchase's tag"
            )

        already_refunded = (
            existing_links["amount"].sum() if not existing_links.empty else 0
        )
        remaining = _remaining(pending.expected_amount, already_refunded)
        actual_link_amount = min(amount, remaining) if remaining > 0 else amount

        # Store the canonical table name so links of the same transaction
        # always group together.
        link = self.repo.add_refund_link(
            pending_refund_id=pending_refund_id,
            refund_transaction_id=refund_transaction_id,
            refund_source=canonical_table(refund_source),
            amount=actual_link_amount,
            refund_split_id=refund_split_id,
        )
        retagged = alignment.align_link(link.id) if mismatched else False

        links = self.repo.get_links_for_pending(pending_refund_id)
        total_refunded = links["amount"].sum() if not links.empty else 0

        new_status = refund_status(pending.expected_amount, total_refunded)
        self.repo.update_status(pending_refund_id, new_status)

        remaining = _remaining(pending.expected_amount, total_refunded)

        return {
            "id": pending_refund_id,
            "status": new_status,
            "expected_amount": pending.expected_amount,
            "total_refunded": total_refunded,
            "remaining": remaining,
            "retagged": retagged,
        }

    @staticmethod
    def _resolve_refund_part(
        alignment: RefundTagAlignmentService,
        refund_source: str,
        refund_transaction_id: int,
        amount: float,
        target: Tagging | None,
        refund_split_id: int | None,
    ) -> tuple[int, Tagging]:
        """
        Pick and validate the split part of a split refund a link covers.

        Parameters
        ----------
        alignment : RefundTagAlignmentService
            Service reading the parts and their allocations.
        refund_source : str
            Table of the refund transaction.
        refund_transaction_id : int
            unique_id of the refund transaction.
        amount : float
            Amount to link.
        target : Tagging or None
            The purchase's tagging (``None`` when the purchase is gone).
        refund_split_id : int or None
            The part the caller chose, if any.

        Returns
        -------
        tuple[int, Tagging]
            The part's split id and its current tagging.

        Raises
        ------
        ValidationException
            If the chosen part is not this transaction's, or no part has room
            for ``amount``.
        """
        if refund_split_id is None:
            picked = alignment.pick_split_part(
                refund_source,
                refund_transaction_id,
                amount,
                target or Tagging(None, None),
            )
            if picked is None:
                raise ValidationException(
                    "No part of this split refund has that much left to link"
                )
            return picked
        split = alignment.split_repo.get_split(refund_split_id)
        if (
            split is None
            or int(split.transaction_id) != int(refund_transaction_id)
            or canonical_table(split.source) != canonical_table(refund_source)
        ):
            raise ValidationException("That split part is not this transaction's")
        room = alignment.split_room(refund_split_id) or 0.0
        if amount > room + 1e-6:
            raise ValidationException(
                f"Only {max(0.0, room):.2f} of this split part is still "
                "available for refund matching"
            )
        return refund_split_id, Tagging.of(split.category, split.tag)

    def update_notes(self, pending_refund_id: int, notes: str | None) -> dict[str, Any]:
        """
        Update the note on a pending refund.

        Parameters
        ----------
        pending_refund_id : int
            ID of the pending refund.
        notes : str or None
            New note text; None or empty clears the note.

        Returns
        -------
        dict
            ``{"id": ..., "notes": ...}`` with the stored value.

        Raises
        ------
        EntityNotFoundException
            If pending refund not found.
        """
        pending = self.repo.get_by_id(pending_refund_id)
        if not pending:
            raise EntityNotFoundException(
                f"Pending refund {pending_refund_id} not found"
            )

        cleaned = (notes or "").strip() or None
        self.repo.update_notes(pending_refund_id, cleaned)
        return {"id": pending_refund_id, "notes": cleaned}

    def set_leftover_dismissed(
        self, refund_source: str, refund_transaction_id: int, dismissed: bool
    ) -> dict[str, Any]:
        """
        Dismiss, or offer again, the unlinked remainder of a refund source.

        A transaction linked for only part of its amount leaves a remainder
        the Refunds view offers for linking to another purchase. Dismissing
        says the remainder is not refund money (the rest of a salary, a
        reimbursement). It changes nothing but that offer: the transaction
        stays linkable by hand and no amount moves.

        Parameters
        ----------
        refund_source : str
            Table or service name where the transaction lives (normalized to
            the canonical table name before storing).
        refund_transaction_id : int
            unique_id of the refund transaction.
        dismissed : bool
            True to dismiss the remainder, False to offer it again.

        Returns
        -------
        dict
            ``{"refund_source", "refund_transaction_id", "leftover_dismissed"}``
            with the stored (canonicalized) values.

        Raises
        ------
        ValidationException
            If ``refund_source`` is not a known transaction table.
        """
        ref = TxRef.parse(refund_source, refund_transaction_id)
        self.repo.set_leftover_dismissed(ref.table, ref.unique_id, dismissed)
        return {
            "refund_source": ref.table,
            "refund_transaction_id": ref.unique_id,
            "leftover_dismissed": dismissed,
        }

    def cancel_pending_refund(self, pending_refund_id: int) -> None:
        """
        Cancel a pending refund (remove pending status).

        Parameters
        ----------
        pending_refund_id : int
            ID of the pending refund to cancel.

        Raises
        ------
        EntityNotFoundException
            If pending refund not found.
        """
        pending = self.repo.get_by_id(pending_refund_id)
        if not pending:
            raise EntityNotFoundException(
                f"Pending refund {pending_refund_id} not found"
            )

        self.repo.delete_pending_refund(pending_refund_id)

    def get_open(self) -> list[dict[str, Any]]:
        """
        Get the refunds still owed money: none of it back yet, or only part.

        Returns
        -------
        list[dict]
            Records as :meth:`get_all_pending` gives them; ``remaining`` is
            what each still owes.
        """
        return self.get_all_pending(status=OPEN_STATUSES)

    def awaited_by_category(self, since: Any) -> dict[str, float]:
        """
        Sum what open refunds still owe on purchases made since a date.

        Parameters
        ----------
        since : date-like
            First purchase day to count.

        Returns
        -------
        dict[str, float]
            Category of the purchase -> money still expected back on it.
        """
        start = pd.Timestamp(since)
        totals: dict[str, float] = {}
        for refund in self.get_open():
            bought = refund.get("date")
            if not bought or pd.Timestamp(bought) < start:
                continue
            category = refund.get("category") or ""
            totals[category] = totals.get(category, 0.0) + refund["remaining"]
        return totals

    def get_all_pending(
        self, status: str | Collection[str] | None = None
    ) -> list[dict[str, Any]]:
        """
        Get all pending refunds enriched with source details.

        Parameters
        ----------
        status : str or collection of str, optional
            Keep only refunds of this status, or of any of these.

        Returns
        -------
        list[dict]
            List of pending refund records with source transaction details.
        """
        df = self.repo.get_all_pending_refunds(status=status)
        pending_list = df.to_dict(orient="records") if not df.empty else []

        if not pending_list:
            return []

        trans_repo = self.transactions_repo

        # Group ids by (table, type) so each table is fetched in one query.
        sources: dict[tuple[str, str], list[int]] = {}
        for p in pending_list:
            key = (p["source_table"], p["source_type"])
            sources.setdefault(key, []).append(p["source_id"])

        details_map: dict[tuple[str, str, int], dict[str, Any]] = {}

        for (table, type_), ids in sources.items():
            if type_ == "transaction":
                try:
                    for tx in trans_repo.get_records(table, ids):
                        details_map[(table, type_, tx.unique_id)] = {
                            "date": tx.date,
                            "description": tx.description,
                            "account_name": tx.account_name,
                            "provider": tx.provider,
                            "category": tx.category,
                            "tag": tx.tag,
                            "source_amount": abs(tx.amount),
                            "original_currency": "ILS",  # Assumption
                        }
                except Exception:
                    logger.warning(
                        "Failed to enrich pending refunds from %s", table, exc_info=True
                    )
            elif type_ == "split":
                # A split's display details come from its parent transaction.
                try:
                    for split_id in ids:
                        found = trans_repo.get_split_with_parent(split_id)
                        if found is None or found[1] is None:
                            continue
                        split, parent = found
                        details_map[(table, type_, split_id)] = {
                            "date": parent.date,
                            "description": f"Split: {parent.description}",
                            "account_name": parent.account_name,
                            "provider": parent.provider,
                            "category": split.category,
                            "tag": split.tag,
                            "source_amount": abs(split.amount),
                            "original_currency": "ILS",
                        }
                except Exception:
                    logger.warning(
                        "Failed to enrich pending refund splits from %s",
                        table,
                        exc_info=True,
                    )

        for p in pending_list:
            details = details_map.get(
                (p["source_table"], p["source_type"], p["source_id"]), {}
            )
            p.update(details)

        # Fetch linked transactions details — one batched query for every
        # pending item instead of one query per item.
        missing_link_ids = [p["id"] for p in pending_list if "links" not in p]
        all_links_df = self.repo.get_links_for_pendings(missing_link_ids)
        links_by_pending: dict[int, list[dict[str, Any]]] = {}
        if not all_links_df.empty:
            for pending_id, group in all_links_df.groupby("pending_refund_id"):
                links_by_pending[int(pending_id)] = group.to_dict(orient="records")

        for p in pending_list:
            if "links" not in p:
                p["links"] = links_by_pending.get(int(p["id"]), [])

            # Normalize legacy source-name variants so the frontend can key
            # links of the same transaction consistently.
            for link in p["links"]:
                link["refund_source"] = canonical_table(link["refund_source"])

            total_refunded = sum(link["amount"] for link in p["links"])
            p["total_refunded"] = total_refunded
            p["remaining"] = _remaining(p["expected_amount"], total_refunded)

        # A link always points at a transaction (never a split).
        link_sources: dict[str, list[int]] = {}
        for p in pending_list:
            for link in p["links"]:
                link_sources.setdefault(link["refund_source"], []).append(
                    int(link["refund_transaction_id"])
                )

        link_details_map: dict[tuple[str, int], dict[str, Any]] = {}
        for table, ids in link_sources.items():
            try:
                for tx in trans_repo.get_records(table, sorted(set(ids))):
                    # NOTE: the link's own `amount` is the allocated portion —
                    # never overwrite it with the full transaction amount.
                    link_details_map[(table, tx.unique_id)] = {
                        "date": tx.date,
                        "description": tx.description,
                        "account_name": tx.account_name,
                        "provider": tx.provider,
                        "transaction_amount": tx.amount,
                        "note": tx.note,
                        "original_currency": "ILS",
                    }
            except Exception:
                logger.warning(
                    "Failed to enrich refund links from %s", table, exc_info=True
                )

        for p in pending_list:
            for link in p["links"]:
                link.update(
                    link_details_map.get(
                        (link["refund_source"], link["refund_transaction_id"]), {}
                    )
                )

        return pending_list

    def get_refund_sources(self) -> list[dict[str, Any]]:
        """
        Summarize every refund transaction used as a refund source.

        Groups all refund links by the underlying transaction and reports,
        per transaction, how much of it is allocated to which pending
        refunds and how much is still available for further matching.

        Returns
        -------
        list[dict]
            One entry per refund transaction with keys:
            ``refund_source``, ``refund_transaction_id``, ``description``,
            ``date``, ``account_name``, ``provider``, ``transaction_amount``
            (None when the transaction can't be resolved),
            ``total_allocated``, ``available`` (None when unresolvable),
            ``note`` (the transaction's own note, None when absent),
            ``leftover_dismissed`` (True when the user said the unlinked
            remainder is not refund money) and
            ``allocations`` — a list of ``{link_id, pending_refund_id,
            amount, pending_description, pending_status, pending_date,
            expected_amount}``.
        """
        pendings = self.get_all_pending()

        dismissed = self.repo.get_leftover_dismissals()

        sources: dict[tuple[str, int], dict[str, Any]] = {}
        for p in pendings:
            for link in p.get("links", []):
                key = (
                    canonical_table(link["refund_source"]),
                    int(link["refund_transaction_id"]),
                )
                entry = sources.setdefault(
                    key,
                    {
                        "refund_source": key[0],
                        "refund_transaction_id": key[1],
                        "description": link.get("description"),
                        "date": link.get("date"),
                        "account_name": link.get("account_name"),
                        "provider": link.get("provider"),
                        "transaction_amount": link.get("transaction_amount"),
                        "total_allocated": 0.0,
                        "note": link.get("note"),
                        "leftover_dismissed": key in dismissed,
                        "allocations": [],
                    },
                )
                entry["total_allocated"] += float(link["amount"])
                entry["allocations"].append(
                    {
                        "link_id": link["id"],
                        "pending_refund_id": p["id"],
                        "amount": link["amount"],
                        "pending_description": p.get("description"),
                        "pending_status": p["status"],
                        "pending_date": p.get("date"),
                        "expected_amount": p["expected_amount"],
                    }
                )

        result = []
        for entry in sources.values():
            txn_amount = entry["transaction_amount"]
            entry["available"] = (
                max(0.0, float(txn_amount) - entry["total_allocated"])
                if txn_amount is not None
                else None
            )
            result.append(entry)

        result.sort(key=lambda e: str(e["date"] or ""), reverse=True)
        return result

    def get_pending_by_id(self, pending_refund_id: int) -> dict[str, Any]:
        """
        Get a pending refund with its links.

        Parameters
        ----------
        pending_refund_id : int
            ID of the pending refund.

        Returns
        -------
        dict
            Pending refund with links and calculated totals.

        Raises
        ------
        EntityNotFoundException
            If pending refund not found.
        """
        pending = self.repo.get_by_id(pending_refund_id)
        if not pending:
            raise EntityNotFoundException(
                f"Pending refund {pending_refund_id} not found"
            )

        links_df = self.repo.get_links_for_pending(pending_refund_id)
        links = links_df.to_dict(orient="records") if not links_df.empty else []
        total_refunded = links_df["amount"].sum() if not links_df.empty else 0

        return {
            "id": pending.id,
            "source_type": pending.source_type,
            "source_id": pending.source_id,
            "source_table": pending.source_table,
            "expected_amount": pending.expected_amount,
            "status": pending.status,
            "notes": pending.notes,
            "links": links,
            "total_refunded": total_refunded,
            "remaining": _remaining(pending.expected_amount, total_refunded),
        }

    def get_budget_adjustment(self, year: int, month: int) -> float:
        """
        Calculate total amount to exclude from budget for pending refunds.

        Includes full expected_amount for pending refunds and remaining
        amount for partial refunds. Excludes resolved and closed refunds.

        Parameters
        ----------
        year : int
            Budget year (reserved for future filtering).
        month : int
            Budget month (reserved for future filtering).

        Returns
        -------
        float
            Total amount expecting refund (to exclude from budget).
        """
        pending_df = self.repo.get_all_pending_refunds(status="pending")
        pending_total = (
            pending_df["expected_amount"].sum() if not pending_df.empty else 0.0
        )

        partial_df = self.repo.get_all_pending_refunds(status="partial")
        partial_remaining = 0.0
        if not partial_df.empty:
            for _, row in partial_df.iterrows():
                links = self.repo.get_links_for_pending(int(row["id"]))
                total_refunded = links["amount"].sum() if not links.empty else 0
                partial_remaining += max(0, row["expected_amount"] - total_refunded)

        return pending_total + partial_remaining

    def close_pending_refund(self, pending_refund_id: int) -> dict[str, Any]:
        """
        Close a pending refund, accepting whatever has been refunded so far.

        Parameters
        ----------
        pending_refund_id : int
            ID of the pending refund to close.

        Returns
        -------
        dict
            Updated pending refund with closed status.

        Raises
        ------
        EntityNotFoundException
            If pending refund not found.
        ValidationException
            If refund is already resolved or closed.
        """
        pending = self.repo.get_by_id(pending_refund_id)
        if not pending:
            raise EntityNotFoundException(
                f"Pending refund {pending_refund_id} not found"
            )

        if pending.status in ("resolved", "closed"):
            raise ValidationException(
                f"Cannot close a refund that is already {pending.status}"
            )

        self.repo.update_status(pending_refund_id, "closed")

        links = self.repo.get_links_for_pending(pending_refund_id)
        total_refunded = links["amount"].sum() if not links.empty else 0

        return {
            "id": pending_refund_id,
            "status": "closed",
            "expected_amount": pending.expected_amount,
            "total_refunded": total_refunded,
            "remaining": _remaining(pending.expected_amount, total_refunded),
        }

    def reopen_pending_refund(self, pending_refund_id: int) -> dict[str, Any]:
        """
        Reopen a closed refund, so it waits for its money again.

        Whatever was linked before it was closed stays linked.

        Parameters
        ----------
        pending_refund_id : int
            ID of the closed refund.

        Returns
        -------
        dict
            Updated pending refund with the status its links give it.

        Raises
        ------
        EntityNotFoundException
            If pending refund not found.
        ValidationException
            If the refund is not closed.
        """
        pending = self.repo.get_by_id(pending_refund_id)
        if not pending:
            raise EntityNotFoundException(
                f"Pending refund {pending_refund_id} not found"
            )
        if pending.status != "closed":
            raise ValidationException("Only a closed refund can be reopened")

        refunded = self._total_refunded(pending_refund_id)
        status = refund_status(pending.expected_amount, refunded)
        self.repo.update_status(pending_refund_id, status)
        return {
            "id": pending_refund_id,
            "status": status,
            "expected_amount": pending.expected_amount,
            "total_refunded": refunded,
            "remaining": _remaining(pending.expected_amount, refunded),
        }

    def update_expected_amount(
        self, pending_refund_id: int, expected_amount: float
    ) -> dict[str, Any]:
        """
        Change how much a refund expects back.

        The status follows the new amount. A closed refund stays closed,
        unless what came back now covers all of it: then it was refunded in
        full.

        Parameters
        ----------
        pending_refund_id : int
            ID of the pending refund.
        expected_amount : float
            New positive amount expected back.

        Returns
        -------
        dict
            Updated pending refund status with recalculated totals.

        Raises
        ------
        EntityNotFoundException
            If pending refund not found.
        ValidationException
            If the amount is not positive, exceeds the purchase, or is less
            than what already came back.
        """
        pending = self.repo.get_by_id(pending_refund_id)
        if not pending:
            raise EntityNotFoundException(
                f"Pending refund {pending_refund_id} not found"
            )
        if expected_amount <= 0:
            raise ValidationException("Expected refund amount must be positive")
        self._check_within_source(
            expected_amount,
            pending.source_type,
            pending.source_id,
            canonical_table(pending.source_table),
        )
        refunded = self._total_refunded(pending_refund_id)
        if expected_amount < refunded - _EPS:
            raise ValidationException(
                "Expected refund amount cannot be less than what already came "
                f"back ({refunded:.2f})"
            )

        status = refund_status(expected_amount, refunded)
        if pending.status == "closed" and status != "resolved":
            status = "closed"
        self.repo.update_expected_amount(pending_refund_id, expected_amount, status)
        return {
            "id": pending_refund_id,
            "status": status,
            "expected_amount": expected_amount,
            "total_refunded": refunded,
            "remaining": _remaining(expected_amount, refunded),
        }

    def _total_refunded(self, pending_refund_id: int) -> float:
        """Return how much money is linked to a refund."""
        links = self.repo.get_links_for_pending(pending_refund_id)
        return float(links["amount"].sum()) if not links.empty else 0.0

    def unlink_refund(self, link_id: int) -> dict[str, Any]:
        """
        Unlink a refund transaction from its pending refund and recalculate status.

        Parameters
        ----------
        link_id : int
            ID of the refund link to remove.

        Returns
        -------
        dict
            Updated pending refund status with recalculated totals.

        Raises
        ------
        EntityNotFoundException
            If link not found.
        ValidationException
            If the pending refund is closed.
        """
        link = self.repo.get_link_by_id(link_id)
        if not link:
            raise EntityNotFoundException(f"Refund link {link_id} not found")

        pending_refund_id = link.pending_refund_id
        pending = self.repo.get_by_id(pending_refund_id)
        if not pending:
            raise EntityNotFoundException(
                f"Pending refund {pending_refund_id} not found"
            )

        if pending.status == "closed":
            raise ValidationException("Cannot unlink a refund from a closed record")

        self.repo.delete_refund_link(link_id)

        links = self.repo.get_links_for_pending(pending_refund_id)
        total_refunded = links["amount"].sum() if not links.empty else 0

        new_status = refund_status(pending.expected_amount, total_refunded)
        self.repo.update_status(pending_refund_id, new_status)

        remaining = _remaining(pending.expected_amount, total_refunded)
        return {
            "id": pending_refund_id,
            "status": new_status,
            "expected_amount": pending.expected_amount,
            "total_refunded": total_refunded,
            "remaining": remaining,
        }

    def refresh_statuses(self, pending_refund_ids: Iterable[int]) -> None:
        """
        Recompute the status of refunds whose links changed underneath them.

        Deleting the transaction that paid a refund back leaves the refund owed
        again. A closed refund stays closed: that was the user's own decision.

        Parameters
        ----------
        pending_refund_ids : iterable of int
            The refunds to recompute; ones that no longer exist are skipped.
        """
        for pending_refund_id in sorted(pending_refund_ids):
            pending = self.repo.get_by_id(pending_refund_id)
            if pending is None or pending.status == "closed":
                continue
            links = self.repo.get_links_for_pending(pending_refund_id)
            refunded = float(links["amount"].sum()) if not links.empty else 0.0
            status = refund_status(pending.expected_amount, refunded)
            if status != pending.status:
                self.repo.update_status(pending_refund_id, status)

    def get_active_pending_identifiers(self) -> dict[str, set[Any]]:
        """
        Get sets of identifiers for active pending refunds.

        Transactions are keyed by ``(canonical_table, unique_id)`` rather than
        by bare ``unique_id``: ``unique_id`` is a per-table auto-increment, so
        bank #5 and credit-card #5 are different transactions. Keying on the
        bare id would make one pending refund mask up to one transaction per
        source table.

        Splits stay keyed by bare id — ``split_transactions`` is a single
        table, so its ids are globally unique.

        Returns
        -------
        dict[str, set]
            Dictionary with keys 'transaction_keys' and 'split_ids'.
            'transaction_keys' contains ``(table_name, unique_id)`` tuples.
            'split_ids' contains ids of split transactions.
        """
        pending_df = self.repo.get_all_pending_refunds()
        if pending_df.empty:
            return {"transaction_keys": set(), "split_ids": set()}

        active_pending = pending_df[~pending_df["status"].isin(["resolved", "closed"])]

        # Pair each transaction id with its canonical source table so the
        # merged (cross-table) analysis frame can be filtered unambiguously.
        transaction_pending = active_pending[
            active_pending["source_type"] == "transaction"
        ]
        transaction_keys = {
            (canonical_table(row["source_table"]), row["source_id"])
            for _, row in transaction_pending.iterrows()
        }

        split_pending = active_pending[active_pending["source_type"] == "split"]
        split_ids = set(split_pending["source_id"].tolist())

        return {"transaction_keys": transaction_keys, "split_ids": split_ids}

    def get_refund_amount_adjustments(
        self, exclude_open: bool = True, exclude_tables: frozenset[str] = frozenset()
    ) -> dict[str, dict[Any, float]]:
        """
        Build per-row amount adjustments netting matched refunds against purchases.

        The netting applies whatever months the two landed in. A refund is not
        the receiving month's income, and the purchase it cancels is not the
        spending month's expense. Netting by date — what an
        unlinked positive amount in an expense category does — only works when
        both fall in the same month; a January purchase refunded in March
        otherwise overstates January and understates March. Every
        ``refund_links`` row names the purchase an incoming transaction pays
        back and how much of it, so the matched money can be taken off both
        sides wherever each one sits.

        Adjustments are signed values to **add** to a row's ``amount``: a
        -1,000 purchase refunded in full gets +1,000 and the +1,000 refund
        transaction gets -1,000, so neither month sees either.

        A transaction split into parts is not in the frames its parts are in,
        so an adjustment on it is shared out over them by size.

        Parameters
        ----------
        exclude_open : bool, optional
            When ``True``, the still-outstanding part of an *open*
            (``pending`` / ``partial``) expectation is taken off the purchase
            too — the "Pending Refunds Excluded" view. A ``closed`` refund is
            money the user gave up on, so its unmatched remainder always stays
            an expense however this is set. Default is ``True``.
        exclude_tables : frozenset[str], optional
            Canonical tables the caller's frame leaves out. A purchase in one
            is not netted at all, and neither is any refund linked to it: with
            only the refund in the frame, netting it would cancel money that
            really came back against a cost the frame still carries in full
            (a card purchase refunded to the bank, read beside the card bill).
            Default is empty.

        Returns
        -------
        dict[str, dict]
            ``{"transactions": {(table, unique_id): adjustment},
            "splits": {split_id: adjustment}}``.
        """
        empty: dict[str, dict[Any, float]] = {"transactions": {}, "splits": {}}
        pending_df = self.repo.get_all_pending_refunds()
        if pending_df.empty:
            return empty

        links_df = self.repo.get_links_for_pendings(
            [int(v) for v in pending_df["id"].tolist()]
        )
        links_by_pending = (
            dict(tuple(links_df.groupby("pending_refund_id")))
            if not links_df.empty
            else {}
        )

        tx_adj: dict[tuple[str, int], float] = {}
        split_adj: dict[int, float] = {}

        for _, pending in pending_df.iterrows():
            if canonical_table(pending["source_table"]) in exclude_tables:
                continue
            links = links_by_pending.get(pending["id"])
            matched = float(links["amount"].sum()) if links is not None else 0.0

            # Take the matched money back off the refund transactions that
            # carried it. One incoming transaction may fund several
            # expectations, so only its linked share is removed — the rest is
            # somebody else's refund, or genuine income.
            # A link carved to a split part of the refund nets that part.
            if links is not None:
                for _, link in links.iterrows():
                    split_id = link.get("refund_split_id")
                    if split_id is not None and pd.notna(split_id):
                        split_id = int(split_id)
                        split_adj[split_id] = split_adj.get(split_id, 0.0) - float(
                            link["amount"]
                        )
                        continue
                    key = (
                        canonical_table(link["refund_source"]),
                        int(link["refund_transaction_id"]),
                    )
                    tx_adj[key] = tx_adj.get(key, 0.0) - float(link["amount"])

            credit = matched
            if exclude_open and pending["status"] in ("pending", "partial"):
                credit += max(0.0, float(pending["expected_amount"]) - matched)
            if credit <= 0:
                continue

            if pending["source_type"] == "split":
                split_id = int(pending["source_id"])
                split_adj[split_id] = split_adj.get(split_id, 0.0) + credit
            else:
                key = (
                    canonical_table(pending["source_table"]),
                    int(pending["source_id"]),
                )
                tx_adj[key] = tx_adj.get(key, 0.0) + credit

        self._share_over_parts(tx_adj, split_adj)
        return {"transactions": tx_adj, "splits": split_adj}

    def _share_over_parts(
        self, tx_adj: dict[tuple[str, int], float], split_adj: dict[int, float]
    ) -> None:
        """
        Add each split transaction's adjustment to its parts, by their size.

        A credit goes to the parts that are spending and a debit to the ones
        that are money in, each counted after its own adjustments, and never
        takes a part past zero.

        Parameters
        ----------
        tx_adj : dict
            Adjustments keyed by ``(table, unique_id)``.
        split_adj : dict
            Adjustments keyed by split id; updated in place.
        """
        if not tx_adj:
            return
        parts = self.transactions_repo.split_repo.get_data()
        if parts.empty:
            return
        keys = zip(
            parts["source"].map(canonical_table), parts["transaction_id"], strict=True
        )
        parts_of: dict[tuple[str, int], list[tuple[int, float]]] = {}
        for key, split_id, amount in zip(
            keys, parts["id"], parts["amount"], strict=True
        ):
            if key in tx_adj:
                net = float(amount) + split_adj.get(int(split_id), 0.0)
                parts_of.setdefault(key, []).append((int(split_id), net))

        for key, sized in parts_of.items():
            adjustment = tx_adj[key]
            taking = [(sid, net) for sid, net in sized if net * adjustment < 0]
            total = abs(sum(net for _, net in taking))
            if not total:
                continue
            share = min(1.0, abs(adjustment) / total)
            for split_id, net in taking:
                split_adj[split_id] = split_adj.get(split_id, 0.0) - net * share


#: Column holding a row's pre-netting amount when netting is asked to keep it.
#: Budget envelopes total the netted amount but list the real transactions, so
#: they need both on the same frame.
GROSS_AMOUNT_COLUMN = "_gross_amount"


def restore_gross_amounts(df: pd.DataFrame) -> pd.DataFrame:
    """
    Undo netting on a frame about to be handed to the client as transactions.

    An envelope totals what a month *cost* — net of refunds — but the rows
    underneath it are real transactions the user can select, retag, split or
    mark as awaiting a refund, and those actions validate against the amount
    actually in the database. Serving a netted amount there would show a
    ``1,000`` charge as ``700`` and let the user reason (and act) on a figure
    no table elsewhere agrees with. So the sum nets and the list does not.

    Parameters
    ----------
    df : pd.DataFrame
        Frame that may carry :data:`GROSS_AMOUNT_COLUMN`.

    Returns
    -------
    pd.DataFrame
        A copy with ``amount`` restored and the helper column dropped, or
        ``df`` unchanged when it was never netted.
    """
    if GROSS_AMOUNT_COLUMN not in df.columns:
        return df
    df = df.copy()
    df["amount"] = df[GROSS_AMOUNT_COLUMN]
    return df.drop(columns=[GROSS_AMOUNT_COLUMN])


def apply_refund_amount_adjustments(
    df: pd.DataFrame,
    adjustments: dict[str, dict[Any, float]],
    keep_gross_in: str | None = None,
) -> pd.DataFrame:
    """
    Net matched refunds out of a transactions frame.

    Adds each row's adjustment (see
    :meth:`PendingRefundsService.get_refund_amount_adjustments`) to its
    ``amount``, clamped so no row can cross zero: netting reduces what a
    purchase cost and what a refund returned, it never turns an expense into
    income or the reverse. The clamp is load-bearing rather than defensive —
    ``link_refund`` deliberately allows a link past the expected amount once
    the expectation is already met, so the credit on a purchase can exceed it.

    Rows netted to zero are kept, not dropped: they contribute nothing to a
    sum, and a caller that filters on sign (``amount < 0``) drops them anyway.

    Parameters
    ----------
    df : pd.DataFrame
        Transactions frame carrying ``source``, ``unique_id`` and ``amount``;
        ``split_id`` when split children are present.
    adjustments : dict[str, dict]
        ``{"transactions": ..., "splits": ...}`` as built by the service.
    keep_gross_in : str or None, optional
        When given, the pre-netting amount is preserved in this column (see
        :func:`restore_gross_amounts`). Default is ``None``.

    Returns
    -------
    pd.DataFrame
        A copy with ``amount`` netted, or ``df`` unchanged when there is
        nothing to net.
    """
    tx_adj = adjustments.get("transactions") or {}
    split_adj = adjustments.get("splits") or {}
    if df.empty or (not tx_adj and not split_adj):
        return df

    source_col = TransactionsTableFields.SOURCE.value
    unique_id_col = TransactionsTableFields.UNIQUE_ID.value
    split_id_col = TransactionsTableFields.SPLIT_ID.value

    df = df.copy()
    adj = pd.Series(0.0, index=df.index)

    if tx_adj:
        # `unique_id` is a per-table auto-increment, so it only identifies a
        # row alongside its source table.
        keys = pd.Series(
            list(zip(df[source_col], df[unique_id_col], strict=True)), index=df.index
        )
        adj = adj.add(keys.map(tx_adj).fillna(0.0).astype(float))
    if split_adj and split_id_col in df.columns:
        adj = adj.add(df[split_id_col].map(split_adj).fillna(0.0).astype(float))

    original = df["amount"].astype(float)
    if keep_gross_in is not None:
        df[keep_gross_in] = original
    netted = original + adj
    df["amount"] = netted.clip(upper=0.0).where(original < 0, netted.clip(lower=0.0))
    return df
