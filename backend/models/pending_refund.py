"""Pending refund and refund link models."""

from sqlalchemy import Column, Float, Integer, String, UniqueConstraint

from backend.constants.tables import Tables
from backend.models.base import Base, TimestampMixin


class PendingRefund(Base, TimestampMixin):
    """
    Tracks transactions/splits marked as expecting a refund or payback.

    Attributes
    ----------
    source_type : str
        Type of source: 'transaction' or 'split'.
    source_id : int
        ID of the source (unique_id for transactions, id for splits).
    source_table : str
        Canonical table where the source lives (e.g. 'bank_transactions');
        rows written before canonicalization may hold the service name
        ('banks', 'credit_cards', 'cash').
    expected_amount : float
        Positive amount expected to be refunded.
    status : str
        Current status: 'pending', 'partial', 'resolved', or 'closed'.
    notes : str, optional
        User notes about this pending refund.
    """

    __tablename__ = Tables.PENDING_REFUNDS.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    source_type = Column(String, nullable=False)
    source_id = Column(Integer, nullable=False)
    source_table = Column(String, nullable=False)
    expected_amount = Column(Float, nullable=False)
    status = Column(String, default="pending")
    notes = Column(String, nullable=True)

    # One pending refund per source — the service already rejects a second
    # one, so a duplicate can only arrive via a race.
    __table_args__ = (
        UniqueConstraint(
            "source_type",
            "source_id",
            "source_table",
            name="uq_pending_refund_source",
        ),
    )


class RefundSourceNote(Base, TimestampMixin):
    """
    User note attached to a refund source transaction.

    Refund sources are ordinary incoming transactions; rather than adding a
    note column to every transaction table, notes are stored here keyed by
    the (source table, transaction id) pair.

    Attributes
    ----------
    refund_source : str
        Canonical table where the transaction lives (e.g. 'bank_transactions').
    refund_transaction_id : int
        unique_id of the refund transaction within that table.
    note : str
        The user's note text.
    """

    __tablename__ = Tables.REFUND_SOURCE_NOTES.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    refund_source = Column(String, nullable=False)
    refund_transaction_id = Column(Integer, nullable=False)
    note = Column(String, nullable=False)

    # One note per (source table, transaction) — upsert semantics.
    __table_args__ = (
        UniqueConstraint(
            "refund_source",
            "refund_transaction_id",
            name="uq_refund_source_note",
        ),
    )


class RefundLeftoverDismissal(Base, TimestampMixin):
    """
    A refund source transaction whose unlinked remainder is not refund money.

    A transaction linked to a refund for only part of its amount leaves a
    remainder that might pay back another purchase — or might be the rest of
    a salary or a reimbursement that was never a refund at all. A row here
    records the second answer, so the Refunds view stops offering that
    remainder for linking. An absent row means it is still offered.

    Attributes
    ----------
    refund_source : str
        Canonical table where the transaction lives (e.g. 'bank_transactions').
    refund_transaction_id : int
        unique_id of the refund transaction within that table.
    """

    __tablename__ = Tables.REFUND_LEFTOVER_DISMISSALS.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    refund_source = Column(String, nullable=False)
    refund_transaction_id = Column(Integer, nullable=False)

    # One verdict per (source table, transaction).
    __table_args__ = (
        UniqueConstraint(
            "refund_source",
            "refund_transaction_id",
            name="uq_refund_leftover_dismissal",
        ),
    )


class RefundLink(Base, TimestampMixin):
    """
    Links pending refunds to actual refund transactions.

    Supports multiple partial refunds linking to a single pending refund.

    Attributes
    ----------
    pending_refund_id : int
        ID of the PendingRefund this link belongs to.
    refund_transaction_id : int
        unique_id of the refund transaction.
    refund_source : str
        Canonical table where the refund lives (e.g. 'bank_transactions');
        older rows may hold the service name ('banks', 'credit_cards', 'cash').
    amount : float
        Amount this refund covers (may be partial).
    refund_split_id : int, optional
        The split part of the refund transaction this link covers, when the
        refund was split so the linked part could carry the purchase's tag.
        ``None`` links the whole transaction.
    """

    __tablename__ = Tables.REFUND_LINKS.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    pending_refund_id = Column(Integer, nullable=False)
    refund_transaction_id = Column(Integer, nullable=False)
    refund_source = Column(String, nullable=False)
    amount = Column(Float, nullable=False)
    refund_split_id = Column(Integer, nullable=True)
