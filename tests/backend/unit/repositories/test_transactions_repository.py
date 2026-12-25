"""Tests for TransactionsRepository delegation to sub-repositories."""

from datetime import datetime
from unittest.mock import patch

import pandas as pd
import pytest

from backend.constants.tables import Tables
from backend.errors import EntityNotFoundException, ValidationException
from backend.models.transaction import (
    BankTransaction,
    CashTransaction,
    CreditCardTransaction,
    InsuranceTransaction,
    ManualInvestmentTransaction,
    SplitTransaction,
)
from backend.repositories.transactions import (
    CashRepository,
    ManualTransactionDTO,
    TransactionsRepository,
    TxRef,
)


class TestTransactionsRepositoryFanOut:
    """The category-wide rewrites must reach all five transaction tables.

    ``insurance_transactions`` was added after the fan-out methods were
    written and is easy to forget: a mock-based delegation test passes while
    the real insurance rows keep a category the user just renamed or
    deleted. This test therefore uses the real database and seeds one row
    per table.
    """

    def test_category_rewrites_reach_every_table(self, db_session):
        """Rename, tag-clear and category-clear each land on all five tables."""
        rows = {
            Tables.CREDIT_CARD.value: CreditCardTransaction(
                id="fan-cc", date="2024-01-01", provider="isracard",
                account_name="Main Card", description="cc", amount=-10.0,
                category="Food", tag="Groceries",
                source=Tables.CREDIT_CARD.value,
            ),
            Tables.BANK.value: BankTransaction(
                id="fan-bank", date="2024-01-02", provider="hapoalim",
                account_name="Checking", description="bank", amount=-20.0,
                category="Food", tag="Groceries", source=Tables.BANK.value,
            ),
            Tables.CASH.value: CashTransaction(
                id="fan-cash", date="2024-01-03", provider="CASH",
                account_name="Wallet", description="cash", amount=-30.0,
                category="Food", tag="Groceries", source=Tables.CASH.value,
            ),
            Tables.MANUAL_INVESTMENT_TRANSACTIONS.value: ManualInvestmentTransaction(
                id="fan-inv", date="2024-01-04", provider="manual",
                account_name="Brokerage", description="inv", amount=-40.0,
                category="Food", tag="Groceries",
                source=Tables.MANUAL_INVESTMENT_TRANSACTIONS.value,
            ),
            Tables.INSURANCE.value: InsuranceTransaction(
                id="fan-ins", date="2024-01-05", provider="haphoenix",
                account_name="KH Policy", description="ins", amount=-50.0,
                category="Food", tag="Groceries", source=Tables.INSURANCE.value,
            ),
        }
        db_session.add_all(rows.values())
        db_session.commit()
        repo = TransactionsRepository(db_session)

        def tagging() -> dict[str, tuple]:
            """Read (category, tag) back out of each of the five tables."""
            db_session.expire_all()
            return {
                table: (seeded.category, seeded.tag)
                for table, seeded in rows.items()
            }

        # All five tables the repository knows about are represented.
        assert set(tagging()) == set(repo.get_all_table_names())

        repo.update_category_for_tag("Food", "Essentials", "Groceries")
        assert set(tagging().values()) == {("Essentials", "Groceries")}

        repo.nullify_category_and_tag("Essentials", "Groceries")
        assert set(tagging().values()) == {(None, None)}

        # Re-tag from the top to exercise the category-only clear, which
        # drops the tag as well.
        for row in rows.values():
            row.category, row.tag = "Essentials", "Restaurants"
        db_session.commit()

        repo.nullify_category("Essentials")
        assert set(tagging().values()) == {(None, None)}


class TestAddTransactionIdGeneration:
    """Tests for ServiceRepository.add_transaction generating IDs via ORM."""

    def test_add_transaction_generates_id_from_max(self, db_session):
        """Verify new transaction gets MAX(existing_id) + 1."""
        # Seed some existing transactions with string IDs
        db_session.add_all([
            CashTransaction(
                id="5", date="2024-01-01", amount=-10.0,
                description="Existing 1", account_name="Cash",
                provider="manual", source="cash_transactions",
            ),
            CashTransaction(
                id="12", date="2024-01-02", amount=-20.0,
                description="Existing 2", account_name="Cash",
                provider="manual", source="cash_transactions",
            ),
        ])
        db_session.commit()

        repo = CashRepository(db_session)
        dto = ManualTransactionDTO(
            date=datetime(2024, 2, 1),
            account_name="Cash",
            description="New Entry",
            amount=-30.0,
            provider="manual",
        )
        result = repo.add_transaction(dto)

        assert result is True

        # New transaction should have id "13" (MAX(12) + 1)
        df = repo.get_table()
        new_row = df[df["description"] == "New Entry"]
        assert len(new_row) == 1
        assert new_row.iloc[0]["id"] == "13"

    def test_add_transaction_first_entry_gets_id_1(self, db_session):
        """Verify first transaction in empty table gets id '1'."""
        repo = CashRepository(db_session)
        dto = ManualTransactionDTO(
            date=datetime(2024, 3, 1),
            account_name="Cash",
            description="First Entry",
            amount=-5.0,
            provider="manual",
        )
        result = repo.add_transaction(dto)

        assert result is True

        df = repo.get_table()
        assert len(df) == 1
        assert df.iloc[0]["id"] == "1"


class TestDeleteTransactionExceptionHandler:
    """Tests for ServiceRepository.delete_transaction_by_unique_id exception handling."""

    def test_delete_returns_true_on_success(self, db_session):
        """Verify delete_transaction_by_unique_id returns True when transaction exists."""
        tx = CashTransaction(
            id="1", date="2024-01-01", amount=-10.0,
            description="Test", account_name="Cash",
            provider="manual", source="cash_transactions",
        )
        db_session.add(tx)
        db_session.commit()
        db_session.refresh(tx)

        repo = CashRepository(db_session)
        result = repo.delete_transaction_by_unique_id(tx.unique_id)
        assert result is True

    def test_delete_returns_false_on_not_found(self, db_session):
        """Verify delete_transaction_by_unique_id returns False for nonexistent unique_id."""
        repo = CashRepository(db_session)
        result = repo.delete_transaction_by_unique_id(99999)
        assert result is False

    def test_delete_reraises_db_error_after_rollback(self, db_session):
        """Verify delete re-raises SQLAlchemyError instead of returning False."""
        from sqlalchemy.exc import SQLAlchemyError

        tx = CashTransaction(
            id="1", date="2024-01-01", amount=-10.0,
            description="Test", account_name="Cash",
            provider="manual", source="cash_transactions",
        )
        db_session.add(tx)
        db_session.commit()
        db_session.refresh(tx)
        uid = tx.unique_id

        repo = CashRepository(db_session)

        with patch.object(db_session, "commit", side_effect=SQLAlchemyError("DB error")):
            with pytest.raises(SQLAlchemyError):
                repo.delete_transaction_by_unique_id(uid)

        # The rollback preserved the row.
        assert db_session.get(CashTransaction, uid) is not None


class TestUpdateTransactionByUniqueId:
    """Tests for ServiceRepository.update_transaction_by_unique_id edge cases."""

    def test_empty_updates_returns_true(self, db_session):
        """Verify empty updates dict returns True without hitting the DB."""
        repo = CashRepository(db_session)
        result = repo.update_transaction_by_unique_id(1, {})
        assert result is True

    def test_update_returns_true_on_success(self, db_session):
        """Verify update returns True when transaction exists and is updated."""
        tx = CashTransaction(
            id="1", date="2024-01-01", amount=-10.0,
            description="Original", account_name="Cash",
            provider="manual", source="cash_transactions",
        )
        db_session.add(tx)
        db_session.commit()
        db_session.refresh(tx)

        repo = CashRepository(db_session)
        result = repo.update_transaction_by_unique_id(
            tx.unique_id, {"description": "Updated"}
        )
        assert result is True

    def test_update_reraises_db_error_after_rollback(self, db_session):
        """Verify update re-raises SQLAlchemyError instead of returning False."""
        from sqlalchemy.exc import SQLAlchemyError

        tx = CashTransaction(
            id="1", date="2024-01-01", amount=-10.0,
            description="Test", account_name="Cash",
            provider="manual", source="cash_transactions",
        )
        db_session.add(tx)
        db_session.commit()
        db_session.refresh(tx)
        uid = tx.unique_id

        repo = CashRepository(db_session)

        with patch.object(db_session, "commit", side_effect=SQLAlchemyError("DB error")):
            with pytest.raises(SQLAlchemyError):
                repo.update_transaction_by_unique_id(uid, {"description": "Fail"})

        # The rollback preserved the original value.
        assert db_session.get(CashTransaction, uid).description == "Test"


class TestAddTransactionExceptionHandler:
    """Tests for ServiceRepository.add_transaction exception handling."""

    def test_add_transaction_reraises_db_error(self, db_session):
        """Verify add_transaction re-raises SQLAlchemyError instead of returning False."""
        from sqlalchemy.exc import SQLAlchemyError

        repo = CashRepository(db_session)
        dto = ManualTransactionDTO(
            date=datetime(2024, 1, 1),
            account_name="Cash",
            description="Failing",
            amount=-10.0,
            provider="manual",
        )

        with patch.object(db_session, "execute", side_effect=SQLAlchemyError("DB error")):
            with pytest.raises(SQLAlchemyError):
                repo.add_transaction(dto)


class TestGetDateFromTable:
    """Tests for get_latest_date_from_table."""

    def test_returns_latest_as_datetime(self, db_session):
        """The lookup returns the latest stored date parsed to a datetime."""
        db_session.add_all([
            CashTransaction(
                id="1", date="2024-01-01", amount=-10.0,
                description="Old", account_name="Cash",
                provider="manual", source="cash_transactions",
            ),
            CashTransaction(
                id="2", date="2024-06-15", amount=-20.0,
                description="New", account_name="Cash",
                provider="manual", source="cash_transactions",
            ),
        ])
        db_session.commit()

        repo = TransactionsRepository(db_session)
        assert repo.get_latest_date_from_table("cash_transactions") == datetime(2024, 6, 15)

    def test_empty_table_returns_none(self, db_session):
        """The lookup returns None for an empty table."""
        repo = TransactionsRepository(db_session)
        assert repo.get_latest_date_from_table("cash_transactions") is None

    def test_invalid_format_returns_none(self, db_session):
        """The lookup returns None when the stored date is unparseable."""
        db_session.add(CashTransaction(
            id="1", date="not-a-date", amount=-10.0,
            description="Bad date", account_name="Cash",
            provider="manual", source="cash_transactions",
        ))
        db_session.commit()

        repo = TransactionsRepository(db_session)
        assert repo.get_latest_date_from_table("cash_transactions") is None


class TestAddScrapedTransactionsDistinctDuplicates:
    """Tests that distinct duplicates survive scraping and re-scrapes stay deduped.

    Two genuinely-distinct transactions can share the tuple
    (provider, date, amount, id) — e.g. two identical ATM cash withdrawals on
    the same day where the bank returns the same (or empty) reference id. With
    the legacy ``bank_transactions_unique`` constraint dropped, both rows must
    persist on the first scrape, while the existence-based dedup must still
    prevent a second scrape from doubling them.
    """

    def _withdrawals_df(self) -> pd.DataFrame:
        """Build a two-row batch sharing (provider, date, amount, id)."""
        return pd.DataFrame(
            [
                {
                    "id": "",
                    "provider": "hapoalim",
                    "date": "2024-05-01",
                    "amount": -18000.0,
                    "account_name": "Main",
                    "description": "ATM withdrawal #1",
                    "source": "bank_transactions",
                },
                {
                    "id": "",
                    "provider": "hapoalim",
                    "date": "2024-05-01",
                    "amount": -18000.0,
                    "account_name": "Main",
                    "description": "ATM withdrawal #2",
                    "source": "bank_transactions",
                },
            ]
        )

    def test_distinct_duplicates_both_persist(self, db_session):
        """Verify both identical-key rows persist on the first scrape."""
        repo = TransactionsRepository(db_session)
        repo.add_scraped_transactions(self._withdrawals_df(), "bank_transactions")

        rows = db_session.query(BankTransaction).all()
        assert len(rows) == 2
        assert {r.description for r in rows} == {
            "ATM withdrawal #1",
            "ATM withdrawal #2",
        }

    def test_rescrape_adds_no_new_rows(self, db_session):
        """Verify re-scraping the same batch adds no duplicates."""
        repo = TransactionsRepository(db_session)
        repo.add_scraped_transactions(self._withdrawals_df(), "bank_transactions")
        assert db_session.query(BankTransaction).count() == 2

        repo.add_scraped_transactions(self._withdrawals_df(), "bank_transactions")
        assert db_session.query(BankTransaction).count() == 2


class TestReadsToleratePreExistingBadDates:
    """A single unparseable stored date must not take the whole read down."""

    def test_unparseable_date_becomes_nan_not_an_exception(self, db_session):
        """The bad row reads back with a missing date; its siblings are intact.

        Dates are stored as strings, so a row written by an older build (or
        by hand) can hold something ``to_datetime`` cannot parse. Reading it
        used to raise, which took out every transactions/analytics endpoint
        at once rather than degrading one row.
        """
        db_session.add_all([
            CashTransaction(
                id="good-date", date="2024-02-10", provider="CASH",
                account_name="Wallet", description="good", amount=-10.0,
                category="Food", tag="Snacks", source=Tables.CASH.value,
            ),
            CashTransaction(
                id="bad-date", date="15/06/2024", provider="CASH",
                account_name="Wallet", description="bad", amount=-20.0,
                category="Food", tag="Snacks", source=Tables.CASH.value,
            ),
        ])
        db_session.commit()

        df = TransactionsRepository(db_session).get_table("cash")

        by_desc = df.set_index("description")["date"]
        assert by_desc["good"] == "2024-02-10"
        assert pd.isna(by_desc["bad"])


class TestGetTransactionById:
    """Tests for TransactionsRepository.get_transaction_by_id."""

    def test_get_transaction_by_id_success(self, db_session):
        """Verify get_transaction_by_id returns the matching transaction."""
        tx = CashTransaction(
            id="1", date="2024-01-01", amount=-10.0,
            description="Test", account_name="Cash",
            provider="manual", source="cash_transactions",
        )
        db_session.add(tx)
        db_session.commit()
        db_session.refresh(tx)

        repo = TransactionsRepository(db_session)
        result = repo.get_transaction_by_id(TxRef("cash_transactions", tx.unique_id))
        assert result["description"] == "Test"
        assert result["source"] == "cash_transactions"

    def test_get_transaction_by_id_not_found_raises(self, db_session):
        """Verify get_transaction_by_id raises ValueError when not found."""
        repo = TransactionsRepository(db_session)
        with pytest.raises(EntityNotFoundException, match="not found"):
            repo.get_transaction_by_id(TxRef("cash_transactions", 99999))

    def test_get_transaction_by_id_scoped_to_source_table(self, db_session):
        """Verify the same integer id resolves per-table, not across tables.

        unique_id is a per-table auto-increment: cash #N and bank #N are
        unrelated rows, and the lookup must return the row from the
        requested table only.
        """
        cash_tx = CashTransaction(
            id="1", date="2024-01-01", amount=-10.0,
            description="Cash row", account_name="Cash",
            provider="manual", source="cash_transactions",
        )
        bank_tx = BankTransaction(
            id="1", date="2024-01-02", amount=-20.0,
            description="Bank row", account_name="Checking",
            provider="hapoalim", source="bank_transactions",
        )
        db_session.add_all([cash_tx, bank_tx])
        db_session.commit()
        db_session.refresh(cash_tx)
        db_session.refresh(bank_tx)
        assert cash_tx.unique_id == bank_tx.unique_id

        repo = TransactionsRepository(db_session)
        cash_row = repo.get_transaction_by_id(TxRef("cash_transactions", cash_tx.unique_id))
        bank_row = repo.get_transaction_by_id(TxRef("bank_transactions", bank_tx.unique_id))
        assert cash_row["description"] == "Cash row"
        assert bank_row["description"] == "Bank row"

    def test_get_transaction_by_id_reports_canonical_source(self, db_session):
        """A row looked up by its service spelling still reports its table."""
        tx = CashTransaction(
            id="1", date="2024-01-01", amount=-10.0,
            description="Test", account_name="Cash",
            provider="manual", source="cash_transactions",
        )
        db_session.add(tx)
        db_session.commit()
        db_session.refresh(tx)

        repo = TransactionsRepository(db_session)
        row = repo.get_transaction_by_id(TxRef.parse("cash", tx.unique_id))
        assert row["source"] == "cash_transactions"


class TestPendingReconciliation:
    """Tests for pending-row reconciliation in add_scraped_transactions."""

    @staticmethod
    def _scraped_df(rows):
        """Build a scraped-transactions DataFrame from partial row dicts."""
        import pandas as pd

        defaults = {
            "id": "txn-1",
            "date": "2026-06-05",
            "provider": "hapoalim",
            "account_name": "Main",
            "account_number": "123",
            "description": "Coffee",
            "amount": -100.0,
            "category": None,
            "tag": None,
            "source": "bank_transactions",
            "type": "normal",
            "status": "completed",
        }
        return pd.DataFrame([{**defaults, **row} for row in rows])

    @staticmethod
    def _add_bank_row(db_session, **overrides):
        """Insert a BankTransaction directly and return it."""
        from backend.models.transaction import BankTransaction

        fields = {
            "id": "txn-1",
            "date": "2026-06-05",
            "provider": "hapoalim",
            "account_name": "Main",
            "description": "Coffee",
            "amount": -100.0,
            "source": "bank_transactions",
            "type": "normal",
            "status": "pending",
        }
        fields.update(overrides)
        row = BankTransaction(**fields)
        db_session.add(row)
        db_session.commit()
        return row

    def test_settled_pending_row_replaced(self, db_session):
        """A pending row settling with a new amount is purged, not duplicated."""
        from backend.models.transaction import BankTransaction

        self._add_bank_row(db_session, amount=-100.0, status="pending")
        repo = TransactionsRepository(db_session)

        df = self._scraped_df([{"amount": -105.0, "status": "completed"}])
        repo.add_scraped_transactions(df, "bank_transactions", scrape_start_date="2026-06-01")

        rows = db_session.query(BankTransaction).all()
        assert len(rows) == 1
        assert rows[0].status == "completed"
        assert rows[0].amount == -105.0

    def test_still_pending_row_reinserted_with_carried_tag(self, db_session):
        """A re-reported pending row keeps the user's category and tag."""
        from backend.models.transaction import BankTransaction

        self._add_bank_row(db_session, status="pending", category="Food", tag="Coffee")
        repo = TransactionsRepository(db_session)

        df = self._scraped_df([{"status": "pending"}])
        repo.add_scraped_transactions(df, "bank_transactions", scrape_start_date="2026-06-01")

        rows = db_session.query(BankTransaction).all()
        assert len(rows) == 1
        assert rows[0].status == "pending"
        assert rows[0].category == "Food"
        assert rows[0].tag == "Coffee"

    def test_still_pending_row_keeps_its_note(self, db_session):
        """A re-reported pending row keeps the user's note, tagged or not."""
        from backend.models.transaction import BankTransaction

        self._add_bank_row(db_session, status="pending", note="Split with Dana")
        repo = TransactionsRepository(db_session)

        df = self._scraped_df([{"status": "pending"}])
        repo.add_scraped_transactions(df, "bank_transactions", scrape_start_date="2026-06-01")

        rows = db_session.query(BankTransaction).all()
        assert len(rows) == 1
        assert rows[0].note == "Split with Dana"
        assert rows[0].category is None

    def test_scraped_rows_arrive_without_a_note(self, db_session):
        """A scrape never writes a note: new rows store NULL, not NaN."""
        from backend.models.transaction import BankTransaction

        self._add_bank_row(db_session, status="pending", note="Split with Dana")
        repo = TransactionsRepository(db_session)

        df = self._scraped_df([{"status": "pending"}, {"id": "txn-2", "amount": -7.0}])
        repo.add_scraped_transactions(df, "bank_transactions", scrape_start_date="2026-06-01")

        notes = {r.id: r.note for r in db_session.query(BankTransaction).all()}
        assert notes == {"txn-1": "Split with Dana", "txn-2": None}

    def test_pending_outside_window_untouched(self, db_session):
        """Pending rows older than the scraped window are not purged."""
        from backend.models.transaction import BankTransaction

        self._add_bank_row(db_session, id="old", date="2026-05-01", status="pending")
        repo = TransactionsRepository(db_session)

        df = self._scraped_df([{"id": "new", "date": "2026-06-05"}])
        repo.add_scraped_transactions(df, "bank_transactions", scrape_start_date="2026-06-01")

        rows = {r.id: r for r in db_session.query(BankTransaction).all()}
        assert set(rows) == {"old", "new"}
        assert rows["old"].status == "pending"

    def test_split_parent_pending_not_purged(self, db_session):
        """A split pending row is never purged (splits reference it)."""
        from backend.models.transaction import BankTransaction

        self._add_bank_row(db_session, id="split", type="split_parent", status="pending")
        repo = TransactionsRepository(db_session)

        df = self._scraped_df([{"id": "new"}])
        repo.add_scraped_transactions(df, "bank_transactions", scrape_start_date="2026-06-01")

        ids = {r.id for r in db_session.query(BankTransaction).all()}
        assert ids == {"split", "new"}

    def test_refund_locked_pending_not_purged(self, db_session):
        """A pending row referenced by a pending refund is never purged."""
        from backend.models.pending_refund import PendingRefund
        from backend.models.transaction import BankTransaction

        row = self._add_bank_row(db_session, id="locked", status="pending")
        db_session.add(
            PendingRefund(
                source_type="transaction",
                source_id=row.unique_id,
                source_table="bank_transactions",
                expected_amount=100.0,
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)

        df = self._scraped_df([{"id": "new"}])
        repo.add_scraped_transactions(df, "bank_transactions", scrape_start_date="2026-06-01")

        ids = {r.id for r in db_session.query(BankTransaction).all()}
        assert ids == {"locked", "new"}

    def test_completed_rows_unaffected(self, db_session):
        """Completed rows in the window are never reconciled away."""
        from backend.models.transaction import BankTransaction

        self._add_bank_row(db_session, id="done", status="completed")
        repo = TransactionsRepository(db_session)

        df = self._scraped_df([{"id": "new"}])
        repo.add_scraped_transactions(df, "bank_transactions", scrape_start_date="2026-06-01")

        ids = {r.id for r in db_session.query(BankTransaction).all()}
        assert ids == {"done", "new"}

    def test_no_window_start_falls_back_to_df_min_date(self, db_session):
        """Without an explicit window the earliest scraped date bounds the purge."""
        from backend.models.transaction import BankTransaction

        self._add_bank_row(db_session, id="older", date="2026-06-01", status="pending")
        self._add_bank_row(db_session, id="inside", date="2026-06-04", status="pending")
        repo = TransactionsRepository(db_session)

        df = self._scraped_df([{"id": "new", "date": "2026-06-03"}])
        repo.add_scraped_transactions(df, "bank_transactions")

        ids = {r.id for r in db_session.query(BankTransaction).all()}
        assert ids == {"older", "new"}

    def test_duplicate_tuple_pending_rows_do_not_multiply_inserts(self, db_session):
        """Two tagged pending rows sharing (id,provider,date,amount) don't explode.

        Migration d4f6a8c0e2b5 allows two distinct transactions with the same
        (id, provider, date, amount) tuple (e.g. identical same-day ATM
        withdrawals with empty reference ids). If both are pending and tagged,
        the tag-carry-over left-join must not cartesian-multiply the re-scraped
        rows into extra inserts.
        """
        from backend.models.transaction import BankTransaction

        # Two pending rows with an identical composite key, both tagged.
        self._add_bank_row(
            db_session, id="dup", amount=-200.0, status="pending",
            category="Cash", tag="ATM",
        )
        self._add_bank_row(
            db_session, id="dup", amount=-200.0, status="pending",
            category="Cash", tag="ATM",
        )
        repo = TransactionsRepository(db_session)

        # Re-scrape reports the same two settled rows.
        df = self._scraped_df(
            [
                {"id": "dup", "amount": -200.0, "status": "completed"},
                {"id": "dup", "amount": -200.0, "status": "completed"},
            ]
        )
        repo.add_scraped_transactions(df, "bank_transactions", scrape_start_date="2026-06-01")

        rows = db_session.query(BankTransaction).all()
        # Exactly two rows persist (no cartesian blow-up), both settled and
        # both keep the carried-over tag.
        assert len(rows) == 2
        assert all(r.status == "completed" for r in rows)
        assert all(r.category == "Cash" and r.tag == "ATM" for r in rows)


class TestGetTableSessionCache:
    """get_table memoizes the merged frame within one session."""

    def test_second_identical_call_skips_base_reads(
        self, db_session, seed_base_transactions, monkeypatch
    ):
        """Two identical get_table calls perform the 5-table read only once."""
        from backend.repositories import transactions as tr_module

        repo = tr_module.TransactionsRepository(db_session)
        calls = {"n": 0}
        original = tr_module.TransactionsRepository._get_base_transactions

        def counting(self, *args, **kwargs):
            calls["n"] += 1
            return original(self, *args, **kwargs)

        monkeypatch.setattr(
            tr_module.TransactionsRepository, "_get_base_transactions", counting
        )

        first = repo.get_table()
        second = repo.get_table()

        assert calls["n"] == 1
        pd.testing.assert_frame_equal(
            first.reset_index(drop=True), second.reset_index(drop=True)
        )

    def test_different_params_are_cached_separately(
        self, db_session, seed_base_transactions
    ):
        """exclude_services variants must not collide in the cache."""
        repo = TransactionsRepository(db_session)
        all_df = repo.get_table()
        cashflow_df = repo.get_cashflow_transactions()
        assert len(cashflow_df) <= len(all_df)
        assert "credit_card_transactions" not in set(cashflow_df["source"])

    def test_write_invalidates_cache(self, db_session, seed_base_transactions):
        """A committed write is visible to the next get_table call."""
        repo = TransactionsRepository(db_session)
        before = len(repo.get_table())
        repo.add_transaction(
            ManualTransactionDTO(
                date=datetime(2025, 1, 15),
                account_name="Wallet",
                description="cache-buster",
                amount=-10.0,
                transaction_type="withdrawal",
                provider="manual",
            ),
            service="cash",
        )
        after = len(repo.get_table())
        assert after == before + 1


class TestCountUncategorized:
    """SQL-level uncategorized count matches the merged-view semantics."""

    def test_count_matches_merged_view(
        self, db_session, seed_base_transactions, seed_untagged_transactions
    ):
        """count_uncategorized equals a pandas count over the merged view."""
        repo = TransactionsRepository(db_session)
        df = repo.get_table(exclude_services=["insurances"])
        expected = int(
            (
                df["category"].isna()
                | (df["category"] == "")
                | (df["category"] == "Uncategorized")
            ).sum()
        )
        assert expected > 0
        assert repo.count_uncategorized() == expected

    def test_count_empty_db_is_zero(self, db_session):
        """Fresh database counts zero."""
        repo = TransactionsRepository(db_session)
        assert repo.count_uncategorized() == 0

    def test_null_category_rows_are_counted(self, db_session):
        """A NULL-category bank row increments the count."""
        db_session.add(
            BankTransaction(
                id="uncat-1",
                date="2025-03-01",
                provider="hapoalim",
                account_name="main",
                description="untagged",
                amount=-50.0,
                category=None,
                tag=None,
                source="bank_transactions",
                type="normal",
                status="completed",
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert repo.count_uncategorized() == 1

    def test_empty_string_category_is_counted(self, db_session):
        """An empty-string category counts as uncategorized."""
        db_session.add(
            CashTransaction(
                id="uncat-2",
                date="2025-03-02",
                provider="cash",
                account_name="Wallet",
                description="untagged cash",
                amount=-20.0,
                category="",
                tag=None,
                source="cash_transactions",
                type="normal",
                status="completed",
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert repo.count_uncategorized() == 1

    def test_literal_uncategorized_category_is_counted(self, db_session):
        """A category literally set to 'Uncategorized' counts."""
        db_session.add(
            CreditCardTransaction(
                id="uncat-3",
                date="2025-03-03",
                provider="isracard",
                account_name="Main Card",
                description="untagged cc",
                amount=-30.0,
                category="Uncategorized",
                tag=None,
                source="credit_card_transactions",
                type="normal",
                status="completed",
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert repo.count_uncategorized() == 1

    def test_split_parent_row_is_not_double_counted(self, db_session):
        """A split-parent row in a source table is excluded from the count."""
        db_session.add(
            CreditCardTransaction(
                id="split-parent-1",
                date="2025-03-04",
                provider="isracard",
                account_name="Main Card",
                description="split parent",
                amount=-100.0,
                category=None,
                tag=None,
                source="credit_card_transactions",
                type="split_parent",
                status="completed",
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert repo.count_uncategorized() == 0

    def test_split_child_uncategorized_is_counted(self, db_session):
        """An uncategorized split row counts when its parent row still exists."""
        parent = CreditCardTransaction(
            id="split-parent-2",
            date="2025-03-04",
            provider="isracard",
            account_name="Main Card",
            description="split parent",
            amount=-100.0,
            category="Groceries",
            tag="Food",
            source="credit_card_transactions",
            type="split_parent",
            status="completed",
        )
        db_session.add(parent)
        db_session.commit()
        db_session.add(
            SplitTransaction(
                transaction_id=parent.unique_id,
                source="credit_card_transactions",
                amount=-10.0,
                category=None,
                tag=None,
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert repo.count_uncategorized() == 1

    def test_insurance_sourced_split_not_counted(self, db_session):
        """An uncategorized split row sourced from insurance is excluded."""
        db_session.add(
            SplitTransaction(
                transaction_id=1,
                source="insurance_transactions",
                amount=-10.0,
                category=None,
                tag=None,
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert repo.count_uncategorized() == 0

    def test_orphaned_split_row_is_excluded_from_count(
        self, db_session, seed_base_transactions, seed_untagged_transactions
    ):
        """A split row whose parent no longer exists is ignored, matching the
        merged view, which silently drops orphaned splits via
        ``_build_split_child`` returning ``None``."""
        db_session.add(
            SplitTransaction(
                transaction_id=999999,
                source="credit_card_transactions",
                amount=-10.0,
                category=None,
                tag=None,
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        df = repo.get_table(exclude_services=["insurances"])
        expected = int(
            (
                df["category"].isna()
                | (df["category"] == "")
                | (df["category"] == "Uncategorized")
            ).sum()
        )
        assert expected > 0
        assert repo.count_uncategorized() == expected

    def test_count_includes_real_split_via_split_transaction(
        self, db_session, seed_base_transactions
    ):
        """A real split created through split_transaction() contributes exactly
        its uncategorized slice to the count, matching the merged view."""
        repo = TransactionsRepository(db_session)
        parent = (
            db_session.query(CreditCardTransaction)
            .filter(CreditCardTransaction.type == "normal")
            .first()
        )
        assert parent is not None

        parent_amount = parent.amount
        half = round(parent_amount / 2, 2)
        assert repo.split_transaction(
            TxRef("credit_card_transactions", parent.unique_id),
            [
                {"amount": half, "category": None, "tag": None},
                {"amount": parent_amount - half, "category": "Food", "tag": "Groceries"},
            ],
        )

        df = repo.get_table(exclude_services=["insurances"])
        expected = int(
            (
                df["category"].isna()
                | (df["category"] == "")
                | (df["category"] == "Uncategorized")
            ).sum()
        )
        assert expected > 0
        assert repo.count_uncategorized() == expected


class TestGetCategoryLastUsed:
    """Tests for TransactionsRepository.get_category_last_used."""

    def test_empty_db_returns_empty_dict(self, db_session):
        """A database with no transactions yields no last-used entries."""
        repo = TransactionsRepository(db_session)
        assert repo.get_category_last_used() == {}

    def test_max_date_taken_across_tables(self, db_session):
        """The latest date wins even when it lives in a different table."""
        db_session.add(
            BankTransaction(
                id="bank-1",
                date="2025-01-10",
                provider="hapoalim",
                account_name="Main",
                description="old food",
                amount=-50.0,
                category="Food",
                tag="Groceries",
                source="bank_transactions",
                type=None,
                status="completed",
            )
        )
        db_session.add(
            CreditCardTransaction(
                id="cc-1",
                date="2025-06-20",
                provider="isracard",
                account_name="Main Card",
                description="new food",
                amount=-30.0,
                category="Food",
                tag="Restaurants",
                source="credit_card_transactions",
                type=None,
                status="completed",
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert repo.get_category_last_used()["Food"] == "2025-06-20"

    def test_null_category_is_excluded(self, db_session):
        """Rows with no category contribute no entry."""
        db_session.add(
            BankTransaction(
                id="bank-2",
                date="2025-01-10",
                provider="hapoalim",
                account_name="Main",
                description="untagged",
                amount=-50.0,
                category=None,
                tag=None,
                source="bank_transactions",
                type=None,
                status="completed",
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert repo.get_category_last_used() == {}

    def test_split_parent_row_is_ignored(self, db_session):
        """A split-parent row's own date does not count as usage."""
        db_session.add(
            CreditCardTransaction(
                id="cc-parent-1",
                date="2025-03-04",
                provider="isracard",
                account_name="Main Card",
                description="split parent",
                amount=-100.0,
                category="Food",
                tag=None,
                source="credit_card_transactions",
                type="split_parent",
                status="completed",
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert "Food" not in repo.get_category_last_used()

    def test_split_child_counts_with_parent_date(self, db_session):
        """A split child has no date of its own; its parent's date is used."""
        parent = CreditCardTransaction(
            id="cc-parent-2",
            date="2025-03-04",
            provider="isracard",
            account_name="Main Card",
            description="split parent",
            amount=-100.0,
            category="Food",
            tag=None,
            source="credit_card_transactions",
            type="split_parent",
            status="completed",
        )
        db_session.add(parent)
        db_session.commit()
        db_session.add(
            SplitTransaction(
                transaction_id=parent.unique_id,
                source="credit_card_transactions",
                amount=-10.0,
                category="Transport",
                tag="Gas",
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert repo.get_category_last_used()["Transport"] == "2025-03-04"

    def test_split_stored_under_the_service_name_counts(self, db_session):
        """An old split row saying ``banks`` still dates its category."""
        parent = BankTransaction(
            id="bank-legacy",
            date="2025-03-04",
            provider="hapoalim",
            account_name="Main",
            description="split parent",
            amount=-100.0,
            category="Food",
            source="bank_transactions",
            type="split_parent",
        )
        db_session.add(parent)
        db_session.commit()
        db_session.add_all(
            [
                SplitTransaction(
                    transaction_id=parent.unique_id,
                    source="banks",
                    amount=-10.0,
                    category="Transport",
                    tag="Gas",
                ),
                SplitTransaction(
                    transaction_id=parent.unique_id, source="banks", amount=-90.0
                ),
            ]
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)

        assert repo.get_category_last_used()["Transport"] == "2025-03-04"
        assert repo.count_uncategorized() == 1

    def test_orphaned_split_is_ignored(self, db_session):
        """A split whose parent row is gone contributes nothing."""
        db_session.add(
            SplitTransaction(
                transaction_id=999999,
                source="credit_card_transactions",
                amount=-10.0,
                category="Transport",
                tag="Gas",
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert repo.get_category_last_used() == {}

    def test_split_id_is_not_matched_across_tables(self, db_session):
        """unique_id is per-table: a bank row must not satisfy a cc-sourced split."""
        bank = BankTransaction(
            id="bank-3",
            date="2025-05-05",
            provider="hapoalim",
            account_name="Main",
            description="unrelated",
            amount=-50.0,
            category="Food",
            tag=None,
            source="bank_transactions",
            type=None,
            status="completed",
        )
        db_session.add(bank)
        db_session.commit()
        db_session.add(
            SplitTransaction(
                transaction_id=bank.unique_id,
                source="credit_card_transactions",
                amount=-10.0,
                category="Transport",
                tag="Gas",
            )
        )
        db_session.commit()
        repo = TransactionsRepository(db_session)
        assert "Transport" not in repo.get_category_last_used()


def _bank(db_session, id_: str, amount: float, **overrides) -> BankTransaction:
    """Insert one bank transaction and return it."""
    fields = {
        "id": id_, "date": "2025-01-01", "provider": "hapoalim",
        "account_name": "Main", "description": id_, "amount": amount,
        "source": "bank_transactions", "type": "normal", "status": "completed",
    }
    fields.update(overrides)
    row = BankTransaction(**fields)
    db_session.add(row)
    db_session.commit()
    return row


class TestRecordLookups:
    """Source-aware row lookups and batched writes on TransactionsRepository."""

    def test_get_record_resolves_table_and_service_names(self, db_session):
        """Both spellings of a source find the row; another table's id does not."""
        row = _bank(db_session, "r1", -10.0)
        repo = TransactionsRepository(db_session)

        assert repo.get_record(TxRef.parse("bank_transactions", row.unique_id)) is row
        assert repo.get_record(TxRef.parse("banks", row.unique_id)) is row
        assert repo.get_record(TxRef("credit_card_transactions", row.unique_id)) is None

    def test_get_records_chunks_long_id_lists(self, db_session):
        """More ids than one IN chunk still returns every existing row."""
        rows = [_bank(db_session, f"c{i}", -1.0) for i in range(3)]
        repo = TransactionsRepository(db_session)
        ids = [r.unique_id for r in rows] + list(range(100_000, 101_200))

        found = repo.get_records("bank_transactions", ids)

        assert {r.unique_id for r in found} == {r.unique_id for r in rows}
        with pytest.raises(ValidationException, match="Invalid source"):
            repo.get_records("nonsense", ids)

    def test_get_split_with_parent(self, db_session):
        """A slice comes back with its parent; a missing slice is None."""
        parent = _bank(db_session, "sp", -30.0, type="split_parent")
        split = SplitTransaction(
            transaction_id=parent.unique_id, source="bank_transactions",
            amount=-30.0, category="Food", tag="Groceries",
        )
        db_session.add(split)
        db_session.commit()
        repo = TransactionsRepository(db_session)

        assert repo.get_split_with_parent(split.id) == (split, parent)
        assert repo.get_split_with_parent(999_999) is None

    def test_bulk_update_fields_and_holding_keys(self, db_session):
        """One batched write updates every listed row and nothing else."""
        a = _bank(db_session, "b1", -1.0, account_name="A")
        b = _bank(db_session, "b2", -2.0, account_name="B")
        untouched = _bank(db_session, "b3", -3.0, account_name="C")
        repo = TransactionsRepository(db_session)

        assert sorted(repo.get_holding_keys("banks", [a.unique_id, b.unique_id])) == [
            ("A", None, None), ("B", None, None),
        ]
        repo.bulk_update_fields(
            "bank_transactions", [a.unique_id, b.unique_id], {"category": "Food"}
        )
        db_session.expire_all()

        assert (a.category, b.category, untouched.category) == ("Food", "Food", None)
        with pytest.raises(ValidationException, match="Invalid source"):
            repo.bulk_update_fields("nonsense", [a.unique_id], {"category": "X"})


class TestSumAmount:
    """ServiceRepository.sum_amount matches the pandas sums it replaced."""

    def test_plain_sum_counts_every_stored_row(self, db_session):
        """Without split expansion, a split parent counts at its own amount."""
        _bank(db_session, "p1", -100.0, type="split_parent")
        _bank(db_session, "p2", 40.0)
        _bank(db_session, "other", -7.0, account_name="Other")
        repo = TransactionsRepository(db_session).bank_repo

        assert repo.sum_amount("Main") == -60.0
        assert repo.sum_amount("Main", "leumi") == 0.0
        assert repo.sum_amount(None) == 0.0

    def test_expanded_sum_equals_the_merged_view(self, db_session):
        """Split expansion sums exactly what get_table(service) shows."""
        parent = _bank(db_session, "sp", -100.0, type="split_parent")
        _bank(db_session, "plain", 25.0, type=None)
        _bank(db_session, "elsewhere", -9.0, provider="leumi")
        db_session.add_all(
            [
                SplitTransaction(
                    transaction_id=parent.unique_id, source=source,
                    amount=amount, category="Food", tag=None,
                )
                for source, amount in (
                    ("bank_transactions", -60.0),
                    ("banks", -39.5),
                    ("credit_card_transactions", -1000.0),
                )
            ]
            + [
                SplitTransaction(
                    transaction_id=987_654, source="bank_transactions",
                    amount=-500.0, category="Food", tag=None,
                )
            ]
        )
        db_session.commit()
        transactions = TransactionsRepository(db_session)

        merged = transactions.get_table(service="banks")
        mask = (merged["provider"] == "hapoalim") & (merged["account_name"] == "Main")
        expected = float(merged.loc[mask, "amount"].sum())

        assert expected == pytest.approx(-74.5)
        assert transactions.bank_repo.sum_amount(
            "Main", "hapoalim", expand_splits=True
        ) == pytest.approx(expected)
