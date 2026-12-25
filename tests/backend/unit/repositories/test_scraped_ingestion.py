"""Tests for how a re-scrape meets the rows already stored."""

import pandas as pd
import pytest
from sqlalchemy.orm import Session

from backend.models.budget_month_override import BudgetMonthOverride
from backend.models.savings_goal import SavingsGoalLink
from backend.models.transaction import BankTransaction
from backend.repositories.savings_goal_repository import SavingsGoalRepository
from backend.repositories.transactions import TransactionsRepository

BANK = "bank_transactions"
WINDOW = "2026-06-01"


CHARGE = {
    "id": "txn-1",
    "date": "2026-06-05",
    "provider": "hapoalim",
    "account_name": "Dana",
    "account_number": "12-345",
    "description": "Coffee",
    "amount": -100.0,
    "category": None,
    "tag": None,
    "source": BANK,
    "type": "normal",
    "status": "completed",
}


def _scraped(*rows: dict) -> pd.DataFrame:
    """Build a scraped frame from partial rows."""
    return pd.DataFrame([{**CHARGE, **row} for row in rows], columns=list(CHARGE))


def _store(db: Session, **overrides) -> int:
    """Insert one bank row and return its ``unique_id``."""
    row = BankTransaction(**{**CHARGE, **overrides})
    db.add(row)
    db.commit()
    return row.unique_id


def _save(db: Session, frame: pd.DataFrame, **options) -> list[BankTransaction]:
    """Save a scrape of Dana's account and return every stored row."""
    TransactionsRepository(db).add_scraped_transactions(
        frame,
        BANK,
        scrape_start_date=WINDOW,
        provider="hapoalim",
        account_name="Dana",
        **options,
    )
    db.expire_all()
    return db.query(BankTransaction).order_by(BankTransaction.unique_id).all()


class TestPendingRowsKeepTheirIdentity:
    """A pending charge stays the same row when it is reported again."""

    def test_posted_charge_is_updated_in_place(self, db_session):
        """The row keeps its id, so everything keyed by the id stays with it."""
        unique_id = _store(
            db_session, status="pending", category="Food", tag="Cafe", note="Mine"
        )

        rows = _save(db_session, _scraped({"description": "COFFEE TLV"}))

        assert [r.unique_id for r in rows] == [unique_id]
        assert (rows[0].status, rows[0].description) == ("completed", "COFFEE TLV")
        assert (rows[0].category, rows[0].tag, rows[0].note) == ("Food", "Cafe", "Mine")

    def test_whole_amounts_match_the_stored_floats(self, db_session):
        """A batch of whole shekels arrives as integers and is still the same charge."""
        unique_id = _store(db_session, amount=-200.0)

        rows = _save(db_session, _scraped({"amount": -200}))

        assert [r.unique_id for r in rows] == [unique_id]

    def test_dropped_charge_takes_its_pointers_with_it(self, db_session):
        """SQLite reuses a freed id, so nothing may still point at it."""
        unique_id = _store(db_session, id="dropped", status="pending")
        goal = SavingsGoalRepository(db_session).add(name="Trip", target_amount=1000.0)
        db_session.add_all(
            [
                BudgetMonthOverride(
                    source_type="transaction",
                    source_id=unique_id,
                    source_table=BANK,
                    override_year=2026,
                    override_month=7,
                ),
                SavingsGoalLink(
                    goal_id=goal.id,
                    source_type="transaction",
                    source_id=unique_id,
                    source_table=BANK,
                    link_type="contribution",
                ),
            ]
        )
        db_session.commit()

        rows = _save(db_session, _scraped({"id": "new"}))

        assert [r.id for r in rows] == ["new"]
        assert db_session.query(BudgetMonthOverride).count() == 0
        assert db_session.query(SavingsGoalLink).count() == 0

    def test_empty_scrape_settles_the_window(self, db_session):
        """No rows at all still says the pending ones are gone."""
        _store(db_session, status="pending")

        assert _save(db_session, _scraped()) == []

    def test_unreadable_pending_list_drops_nothing(self, db_session):
        """A scrape that could not read the pending charges leaves them alone."""
        _store(db_session, id="waiting", status="pending")

        rows = _save(db_session, _scraped({"id": "new"}), reconcile_pending=False)

        assert [(r.id, r.status) for r in rows] == [
            ("waiting", "pending"),
            ("new", "completed"),
        ]


class TestTheSameKeyInTwoAccounts:
    """Two people at one bank can be charged the same fee on the same day."""

    @pytest.mark.parametrize(
        "stored_number, expected",
        [("99-999", 2), ("12345", 1), (None, 1)],
        ids=["another-account", "same-account-restyled", "number-unknown"],
    )
    def test_another_login_matches_only_the_same_account(
        self, db_session, stored_number, expected
    ):
        """A charge is dropped as known only when it is that account's charge."""
        _store(db_session, account_name="Noam", account_number=stored_number)

        assert len(_save(db_session, _scraped({}))) == expected

    def test_a_replaced_card_number_is_not_a_second_charge(self, db_session):
        """Within one login the key alone decides, whatever number it is under."""
        _store(db_session, account_number="0000")

        assert len(_save(db_session, _scraped({}))) == 1


class TestChargesThatPostLate:
    """A charge dated before the window can arrive again with a final amount."""

    def test_late_row_matches_without_its_amount(self, db_session):
        """A foreign purchase re-billed at another rate is the same purchase."""
        _store(db_session, date="2026-05-20", amount=-100.0)

        rows = _save(db_session, _scraped({"date": "2026-05-20", "amount": -103.5}))

        assert [r.amount for r in rows] == [-100.0]

    def test_unseen_late_row_is_stored(self, db_session):
        """A charge nobody has seen is stored however old its date is."""
        rows = _save(db_session, _scraped({"date": "2026-05-20"}))

        assert [r.date for r in rows] == ["2026-05-20"]
