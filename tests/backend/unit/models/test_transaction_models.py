"""
Unit tests for the values a transaction row is given on insert.

The ``source`` column holds the **table** name (``bank_transactions``), not
the service alias (``banks``) — that is what the ingestion path writes and
what the split read-side joins on, so the fixtures here use the ``Tables``
enum rather than a hand-written string.
"""

from datetime import datetime

from sqlalchemy.orm import Session

from backend.constants.tables import Tables
from backend.models.transaction import BankTransaction


class TestTimestampMixin:
    """Tests for TimestampMixin timestamp functionality."""

    def test_timestamps_auto_populated(self, db_session: Session):
        """created_at and updated_at are both set to datetimes on insert."""
        txn = BankTransaction(
            id="test-1",
            date="2026-01-01",
            provider="hapoalim",
            account_name="main",
            description="Test transaction",
            amount=-100.0,
            source=Tables.BANK.value,
        )
        db_session.add(txn)
        db_session.commit()
        db_session.refresh(txn)

        assert isinstance(txn.created_at, datetime)
        assert isinstance(txn.updated_at, datetime)


class TestBankTransaction:
    """Tests for BankTransaction model."""

    def test_default_type(self, db_session: Session):
        """A row is a normal, completed transaction unless told otherwise."""
        txn = BankTransaction(
            id="bank-003",
            date="2026-01-15",
            provider="discount",
            account_name="main",
            description="Payment",
            amount=-25.0,
            source=Tables.BANK.value,
        )
        db_session.add(txn)
        db_session.commit()
        db_session.refresh(txn)

        assert txn.type == "normal"
        assert txn.status == "completed"
