"""Tests for what a split transaction's parts can do and what follows them."""

import pytest
from sqlalchemy.orm import Session

from backend.errors import EntityNotFoundException, ValidationException
from backend.models.budget_month_override import BudgetMonthOverride
from backend.models.investment import Investment
from backend.models.pending_refund import PendingRefund, RefundLink
from backend.models.transaction import (
    BankTransaction,
    CashTransaction,
    SplitTransaction,
)
from backend.services.budget import BudgetService
from backend.services.budget_month_override_service import BudgetMonthOverrideService
from backend.services.investments import InvestmentsService
from backend.services.pending_refunds_service import (
    PendingRefundsService,
    refund_status,
)
from backend.services.transactions_service import TransactionsService

BANK = "bank_transactions"
CASH = "cash_transactions"
INVEST = "manual_investment_transactions"


def _add(db: Session, model, tx_id: str, amount: float, **overrides):
    """Insert one grocery row dated 10 March 2026 and return it."""
    fields = {
        "id": tx_id,
        "date": "2026-03-10",
        "provider": "hapoalim",
        "account_name": "Main",
        "description": tx_id,
        "amount": amount,
        "category": "Food",
        "tag": "Groceries",
        "source": model.__tablename__,
        "type": "normal",
        "status": "completed",
    }
    row = model(**{**fields, **overrides})
    db.add(row)
    db.commit()
    return row


def _split(db: Session, row, *parts: tuple[float, str, str]) -> list[int]:
    """Split ``row`` into ``(amount, category, tag)`` parts; return their ids."""
    TransactionsService(db).split_transaction(
        row.unique_id,
        row.source,
        [{"amount": a, "category": c, "tag": t} for a, c, t in parts],
    )
    return [
        split.id
        for split in db.query(SplitTransaction)
        .filter_by(transaction_id=row.unique_id, source=row.source)
        .order_by(SplitTransaction.id)
    ]


def _tagging(db: Session, split_id: int) -> tuple[str | None, str | None]:
    """Re-read one part's category and tag."""
    db.expire_all()
    part = db.get(SplitTransaction, split_id)
    return part.category, part.tag


@pytest.fixture
def purchase(db_session) -> BankTransaction:
    """A ₪300 grocery purchase."""
    return _add(db_session, BankTransaction, "purchase", -300.0)


class TestTaggingAPart:
    """One part's category and tag change without undoing the split."""

    def test_only_the_given_fields_of_that_part_change(self, db_session, purchase):
        """A field left out stays; an empty string clears; the sibling is untouched."""
        first, second = _split(
            db_session, purchase, (-200.0, "Food", "Groceries"), (-100.0, "Home", "Cleaning")
        )
        service = TransactionsService(db_session)

        service.update_split_tagging(first, {"tag": "Snacks"})
        assert _tagging(db_session, first) == ("Food", "Snacks")

        service.update_split_tagging(first, {"category": "", "tag": ""})
        assert _tagging(db_session, first) == (None, None)
        assert _tagging(db_session, second) == ("Home", "Cleaning")

    def test_unknown_part_is_not_found(self, db_session):
        """A part that is gone is a 404, not a silent success."""
        with pytest.raises(EntityNotFoundException):
            TransactionsService(db_session).update_split_tagging(999, {"tag": "X"})

    def test_refund_of_the_part_follows_its_tag(self, db_session, purchase):
        """Money refunded for a part stays netted under that part's tag."""
        part, _ = _split(
            db_session, purchase, (-200.0, "Food", "Groceries"), (-100.0, "Home", "Cleaning")
        )
        refund = _add(db_session, BankTransaction, "refund", 200.0)
        refunds = PendingRefundsService(db_session)
        pending = refunds.mark_as_pending_refund("split", part, BANK, 200.0)
        refunds.link_refund(pending["id"], refund.unique_id, BANK, 200.0)

        result = TransactionsService(db_session).update_split_tagging(
            part, {"category": "Home", "tag": "Pets"}
        )

        db_session.refresh(refund)
        assert result == {"updated": True, "refunds_retagged": 1}
        assert (refund.category, refund.tag) == ("Home", "Pets")

    def test_bulk_tagging_reaches_parts_and_whole_rows(self, db_session, purchase):
        """One bulk edit may mix split parts with ordinary transactions."""
        first, second = _split(
            db_session, purchase, (-200.0, "Food", "Groceries"), (-100.0, "Home", "Cleaning")
        )
        whole = _add(db_session, BankTransaction, "whole", -50.0)

        TransactionsService(db_session).bulk_tag_transactions(
            [whole.unique_id], BANK, "Kids", "Toys", split_ids=[second]
        )

        db_session.refresh(whole)
        assert (whole.category, whole.tag) == ("Kids", "Toys")
        assert _tagging(db_session, second) == ("Kids", "Toys")
        assert _tagging(db_session, first) == ("Food", "Groceries")


class TestAmountOfASplitTransaction:
    """The parts add up to the amount, so it cannot change under them."""

    def test_new_amount_is_refused_until_the_split_is_undone(self, db_session):
        """Alone or in bulk; other fields and the same amount are still fine."""
        row = _add(db_session, CashTransaction, "cash", -300.0, provider="CASH")
        _split(db_session, row, (-200.0, "Food", "Groceries"), (-100.0, "Home", "Cleaning"))
        service = TransactionsService(db_session)

        with pytest.raises(ValidationException, match="Undo the split"):
            service.update_transaction(row.unique_id, CASH, {"amount": -250.0})
        with pytest.raises(ValidationException, match="Undo the split"):
            service.bulk_tag_transactions([row.unique_id], CASH, None, None, amount=-250.0)

        service.update_transaction(
            row.unique_id, CASH, {"amount": -300.0, "description": "Market"}
        )
        service.revert_split(row.unique_id, CASH)
        service.update_transaction(row.unique_id, CASH, {"amount": -250.0})
        db_session.refresh(row)
        assert (row.amount, row.description) == (-250.0, "Market")


class TestInvestmentDepositsThatAreSplit:
    """A split deposit counts for the investment each part names."""

    def test_prior_wealth_follows_the_parts(self, db_session, seed_investments):
        """Splitting moves money between two investments, and undoing moves it back."""
        stock, bond = seed_investments["investments"]
        service = InvestmentsService(db_session)
        for investment in (stock, bond):
            service.recalculate_prior_wealth(investment.id)
        db_session.expire_all()
        before = (stock.prior_wealth_amount, bond.prior_wealth_amount)
        deposit = seed_investments["transactions"][1]

        _split(
            db_session,
            deposit,
            (-1500.0, "Investments", "Stock Fund"),
            (-500.0, "Investments", "Bond Fund"),
        )
        db_session.expire_all()
        after = (stock.prior_wealth_amount, bond.prior_wealth_amount)

        TransactionsService(db_session).revert_split(deposit.unique_id, INVEST)
        db_session.expire_all()
        reverted = [
            db_session.get(Investment, investment.id).prior_wealth_amount
            for investment in (stock, bond)
        ]

        assert after == pytest.approx((before[0] - 500.0, before[1] + 500.0))
        assert reverted == pytest.approx(before)


class TestBudgetMonthOfParts:
    """A transaction moved to another month moves whole, until a part is moved."""

    def test_parts_inherit_the_move_made_before_the_split(self, db_session, purchase):
        """Splitting a moved transaction leaves its money in the month it was moved to."""
        BudgetMonthOverrideService(db_session).set_override(
            "transaction", purchase.unique_id, BANK, 2026, 4
        )
        _split(db_session, purchase, (-200.0, "Food", "Groceries"), (-100.0, "Home", "Cleaning"))

        claims = BudgetService(db_session).get_claims()

        assert set(zip(claims["budget_year"], claims["budget_month"])) == {(2026, 4)}

    def test_one_part_can_be_sent_back_alone(self, db_session, purchase):
        """Returning a part to its real month leaves its sibling where it was."""
        service = BudgetMonthOverrideService(db_session)
        service.set_override("transaction", purchase.unique_id, BANK, 2026, 4)
        first, second = _split(
            db_session, purchase, (-200.0, "Food", "Groceries"), (-100.0, "Home", "Cleaning")
        )

        service.set_override("split", first, BANK, 2026, 3)

        assert service.get_override_map() == {
            "transaction": {},
            "split": {second: (2026, 4)},
        }

    @pytest.mark.parametrize(
        "new_date, kept",
        [("2026-05-02", True), ("2026-04-02", False), ("2026-07-02", False)],
        ids=["still-adjacent", "now-in-that-month", "out-of-reach"],
    )
    def test_a_new_date_drops_a_move_it_makes_meaningless(
        self, db_session, new_date, kept
    ):
        """A move is one month at most, measured from the date the row has now."""
        row = _add(db_session, CashTransaction, "cash", -30.0, provider="CASH")
        BudgetMonthOverrideService(db_session).set_override(
            "transaction", row.unique_id, CASH, 2026, 4
        )

        TransactionsService(db_session).update_transaction(
            row.unique_id, CASH, {"date": new_date}
        )

        assert db_session.query(BudgetMonthOverride).count() == (1 if kept else 0)


class TestRefundsAroundASplit:
    """Refund money stays with what it paid back when either side is split."""

    def test_splitting_a_refund_pins_each_link_to_its_part(self, db_session, purchase):
        """Two purchases refunded in one transfer end up with a part each."""
        other = _add(db_session, BankTransaction, "other", -100.0)
        refund = _add(db_session, BankTransaction, "refund", 300.0)
        refunds = PendingRefundsService(db_session)
        for row, amount in ((purchase, 200.0), (other, 100.0)):
            pending = refunds.mark_as_pending_refund(
                "transaction", row.unique_id, BANK, amount
            )
            refunds.link_refund(pending["id"], refund.unique_id, BANK, amount)

        small, large = _split(
            db_session, refund, (100.0, "Food", "Groceries"), (200.0, "Food", "Groceries")
        )

        db_session.expire_all()
        pinned = {link.amount: link.refund_split_id for link in db_session.query(RefundLink)}
        assert pinned == {200.0: large, 100.0: small}

    def test_refund_of_a_purchase_split_later_is_shared_by_its_parts(
        self, db_session, purchase
    ):
        """The budget nets the refund out of the parts instead of losing it."""
        refund = _add(db_session, BankTransaction, "refund", 90.0)
        refunds = PendingRefundsService(db_session)
        pending = refunds.mark_as_pending_refund(
            "transaction", purchase.unique_id, BANK, 90.0
        )
        refunds.link_refund(pending["id"], refund.unique_id, BANK, 90.0)
        _split(db_session, purchase, (-200.0, "Food", "Groceries"), (-100.0, "Home", "Cleaning"))

        claims = BudgetService(db_session).get_claims()

        assert claims.groupby("category")["amount"].sum().to_dict() == pytest.approx(
            {"Food": -140.0, "Home": -70.0}
        )

    def test_deleting_the_refund_money_makes_the_refund_owed_again(
        self, db_session, purchase
    ):
        """A resolved refund whose payment is gone is waiting once more."""
        refund = _add(db_session, CashTransaction, "refund", 300.0, provider="CASH")
        refunds = PendingRefundsService(db_session)
        pending = refunds.mark_as_pending_refund(
            "transaction", purchase.unique_id, BANK, 300.0
        )
        refunds.link_refund(pending["id"], refund.unique_id, CASH, 300.0)
        assert db_session.get(PendingRefund, pending["id"]).status == "resolved"

        TransactionsService(db_session).delete_transaction(refund.unique_id, CASH)

        db_session.expire_all()
        assert db_session.get(PendingRefund, pending["id"]).status == "pending"

    @pytest.mark.parametrize(
        "refunded, expected",
        [
            (0.0, "pending"),
            (50.0, "partial"),
            (99.99, "partial"),
            (33.33 + 33.33 + 33.34, "resolved"),
            (120.0, "resolved"),
        ],
    )
    def test_status_ignores_rounding_crumbs(self, refunded, expected):
        """Three instalments that come to the full amount settle the refund."""
        assert refund_status(100.0, refunded) == expected
