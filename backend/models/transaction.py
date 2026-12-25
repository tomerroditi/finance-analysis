"""Transaction models for different financial services."""

from typing import ClassVar

from sqlalchemy import Column, Float, Index, Integer, String

from backend.constants.tables import Tables
from backend.models.base import Base, TimestampMixin

#: Longest note a transaction can carry. A note is a one-line reminder, not a
#: journal entry; the cap keeps every list that carries it small.
NOTE_MAX_LENGTH = 100


def _transaction_indexes(table_name: str) -> tuple[Index, ...]:
    """Build the standard index set for a transaction table.

    Analytics filters/groups on ``date``, ``source``, ``provider``,
    ``account_name``, ``category`` and ``tag``. Index names are prefixed with
    the table name to stay globally unique across the transaction tables that
    share :class:`TransactionBase`.

    Parameters
    ----------
    table_name : str
        Concrete table name used to namespace each index.

    Returns
    -------
    tuple of Index
        Tuple of :class:`sqlalchemy.Index` objects for ``__table_args__``.
    """
    return (
        Index(f"ix_{table_name}_date", "date"),
        Index(f"ix_{table_name}_source", "source"),
        Index(f"ix_{table_name}_provider_account_name", "provider", "account_name"),
        Index(f"ix_{table_name}_category_tag", "category", "tag"),
    )


class TransactionBase(TimestampMixin):
    """Shared column definitions for all transaction ORM models.

    Attributes
    ----------
    unique_id : int
        Auto-incremented primary key used internally across the app.
    id : str
        Original transaction ID from the financial institution.
    date : str
        Transaction date stored as ``YYYY-MM-DD`` string.
    provider : str
        Financial institution identifier (e.g. ``hapoalim``, ``isracard``).
    account_name : str
        User-assigned account label.
    account_number : str, optional
        Account number from the provider, if available.
    description : str
        Transaction description as provided by the institution.
    amount : float
        Transaction amount. Negative = expense, positive = income/refund.
    category : str, optional
        User-assigned category (``NULL`` before tagging).
    tag : str, optional
        User-assigned tag within the category (``NULL`` before tagging).
    source : str
        Table the row belongs to (e.g. ``bank_transactions``).
    type : str
        Transaction type: ``normal`` or ``split_parent``.
    status : str
        Transaction status (default ``completed``).
    note : str, optional
        The user's own one-line note, at most :data:`NOTE_MAX_LENGTH`
        characters. Never written by a scraper.
    """

    unique_id = Column(Integer, primary_key=True, autoincrement=True)
    id = Column(String)
    date = Column(String)
    provider = Column(String)
    account_name = Column(String)
    account_number = Column(String, nullable=True)
    description = Column(String)
    amount = Column(Float)
    category = Column(String, nullable=True)
    tag = Column(String, nullable=True)
    source = Column(String)
    type = Column(String, default="normal")
    status = Column(String, default="completed")
    note = Column(String(NOTE_MAX_LENGTH), nullable=True)

    # Column names defined by this base mixin (excluding TimestampMixin).
    # Used by TransactionsRepository to detect model-specific extra columns.
    BASE_COLUMN_NAMES: ClassVar[set[str]] = {
        "unique_id",
        "id",
        "date",
        "provider",
        "account_name",
        "account_number",
        "description",
        "amount",
        "category",
        "tag",
        "source",
        "type",
        "status",
        "note",
    }


class BankTransaction(Base, TransactionBase):
    """ORM model for bank account transactions (``bank_transactions`` table)."""

    __tablename__ = Tables.BANK.value
    __table_args__ = _transaction_indexes(Tables.BANK.value)


class CreditCardTransaction(Base, TransactionBase):
    """ORM model for credit card transactions (``credit_card_transactions`` table).

    Extends TransactionBase with ``billing_date``: the day the card company
    charged the purchase to the bank, as the card's site reports it. Every
    scrape rewrites it on the rows it sees again, so a recent purchase the
    site moved to another bill follows; rows scraped before it was stored
    have none until a scrape sees them again.

    ``paid_by_bank_id`` is the ``unique_id`` of the ``bank_transactions`` row
    that settled the purchase: its monthly bill, an immediate charge, or a
    refund paid into the account. The rows linked to one bank row add up to it
    exactly; ``NULL`` when no such match is known. Not a foreign key: a bank
    row can be deleted, and ``CardBillLinkingService`` drops the links that no
    longer add up at the next sync.
    """

    __tablename__ = Tables.CREDIT_CARD.value
    __table_args__ = _transaction_indexes(Tables.CREDIT_CARD.value)

    billing_date = Column(String, nullable=True)
    paid_by_bank_id = Column(Integer, nullable=True)


class CashTransaction(Base, TransactionBase):
    """ORM model for manually entered cash transactions (``cash_transactions`` table)."""

    __tablename__ = Tables.CASH.value
    __table_args__ = _transaction_indexes(Tables.CASH.value)


class ManualInvestmentTransaction(Base, TransactionBase):
    """ORM model for manually entered investment transactions (``manual_investment_transactions`` table)."""

    __tablename__ = Tables.MANUAL_INVESTMENT_TRANSACTIONS.value
    __table_args__ = _transaction_indexes(Tables.MANUAL_INVESTMENT_TRANSACTIONS.value)


class InsuranceTransaction(Base, TransactionBase):
    """ORM model for insurance transactions (``insurance_transactions`` table).

    Extends TransactionBase with a ``memo`` column for deposit breakdowns
    (employee / employer / compensation).
    """

    __tablename__ = Tables.INSURANCE.value
    __table_args__ = _transaction_indexes(Tables.INSURANCE.value)

    memo = Column(String, nullable=True)


class SplitTransaction(Base, TimestampMixin):
    """ORM model for a single portion of a split transaction.

    When a transaction is split, the original row in its source table is marked
    as ``type='split_parent'`` and remains unchanged. Each portion of the split
    is stored as a separate ``SplitTransaction`` row referencing the parent's
    ``unique_id``. Services merge splits with their parents for analysis.

    Attributes
    ----------
    transaction_id : int
        ``unique_id`` of the parent transaction being split.
    source : str
        Source table of the parent (``bank_transactions``, ``credit_card_transactions``, etc.).
    amount : float
        Amount allocated to this split portion (negative = expense).
    category : str, optional
        Category assigned to this portion.
    tag : str, optional
        Tag assigned to this portion.
    """

    __tablename__ = Tables.SPLIT_TRANSACTIONS.value
    __table_args__ = (
        Index("ix_split_transactions_source", "source"),
        Index("ix_split_transactions_transaction_id", "transaction_id"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    transaction_id = Column(Integer)
    source = Column(String)
    amount = Column(Float)
    category = Column(String, nullable=True)
    tag = Column(String, nullable=True)
