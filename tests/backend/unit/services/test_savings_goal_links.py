"""Unit tests for goal links on transactions that were refunded or split later.

A link names one transaction. What that transaction comes to can change after
the link is made — its money comes back, or it is cut into parts — and the goal
has to follow it without the user linking anything again.
"""

import pytest

from backend.models.savings_goal import LINK_CONTRIBUTION, LINK_UTILIZATION
from backend.services.pending_refunds_service import PendingRefundsService
from backend.services.savings_goals import SavingsGoalService
from tests.backend.unit.services.savings_goal_helpers import (
    add_card_txn,
    add_txn,
    day_in_month,
    month_str,
    split_txn,
)

BOUGHT = month_str(1)
RETURNED = month_str(0)


def _link(db, goal_id, source_id, link_type, source_type="transaction", table=None):
    """Attach a transaction or a split part to a goal."""
    SavingsGoalService(db).link_transaction(
        goal_id, source_type, source_id, table or "bank_transactions", link_type
    )


def _refund(db, purchase, refund, amount):
    """Record ``refund`` as money back on ``purchase``."""
    refunds = PendingRefundsService(db)
    pending = refunds.mark_as_pending_refund(
        source_type="transaction",
        source_id=purchase.unique_id,
        source_table="bank_transactions",
        expected_amount=amount,
    )
    refunds.link_refund(
        pending_refund_id=pending["id"],
        refund_transaction_id=refund.unique_id,
        refund_source="bank_transactions",
        amount=amount,
    )


def _goal(db, name: str) -> dict:
    """Read one goal afresh."""
    return next(g for g in SavingsGoalService(db).get_all() if g["name"] == name)


def _saved(db) -> dict[str, float]:
    """What each month on record saved."""
    years = SavingsGoalService(db).get_yearly_savings()["years"]
    return {row["month"]: row["saved"] for year in years for row in year["months"]}


@pytest.fixture
def goal_id(db_session) -> int:
    """A goal holding 3,000 from the start of the month purchases are made in."""
    service = SavingsGoalService(db_session)
    goal = service.create(name="Trip", target_amount=5000, start_month=BOUGHT)[0]
    service.add_entry(goal["id"], 3000, entry_date=day_in_month(BOUGHT, 1))
    return goal["id"]


class TestRefundedPurchase:
    """A purchase a goal paid for costs it only what never came back."""

    def test_a_full_refund_leaves_the_goal_and_the_year_untouched(
        self, db_session, goal_id
    ):
        """The goal holds what it held and no month saved more or less."""
        purchase = add_txn(db_session, BOUGHT, -1000, "Travel")
        refund = add_txn(db_session, RETURNED, 1000, "Travel", day=1)
        _link(db_session, goal_id, purchase.unique_id, LINK_UTILIZATION)
        _refund(db_session, purchase, refund, 1000)

        goal = _goal(db_session, "Trip")

        assert goal["spent"] == 0
        assert goal["balance"] == 3000
        assert _saved(db_session) == {BOUGHT: 0, RETURNED: 0}

    def test_a_partial_refund_leaves_the_rest_spent(self, db_session, goal_id):
        """Only the money that never came back was spent."""
        purchase = add_txn(db_session, BOUGHT, -1000, "Travel")
        refund = add_txn(db_session, RETURNED, 600, "Travel", day=1)
        _link(db_session, goal_id, purchase.unique_id, LINK_UTILIZATION)
        _refund(db_session, purchase, refund, 600)

        goal = _goal(db_session, "Trip")

        assert goal["spent"] == 400
        assert goal["balance"] == 2600
        assert _saved(db_session)[BOUGHT] == -400

    def test_a_refund_the_goals_rule_claims_comes_back_once(self, db_session, goal_id):
        """The rule already counts the refund; the purchase stays gross."""
        purchase = add_txn(db_session, BOUGHT, -1000, "Travel")
        refund = add_txn(db_session, RETURNED, 1000, "Travel", day=1)
        SavingsGoalService(db_session).set_spending_link(goal_id, "Travel")
        _refund(db_session, purchase, refund, 1000)

        goal = _goal(db_session, "Trip")

        assert goal["spent"] == 0
        assert goal["balance"] == 3000
        assert sum(_saved(db_session).values()) == 0

    def test_a_refund_saved_into_the_goal_comes_back_once(self, db_session, goal_id):
        """A refund linked as the goal's income is not taken off the purchase too."""
        purchase = add_txn(db_session, BOUGHT, -1000, "Travel")
        refund = add_txn(db_session, RETURNED, 1000, "Travel", day=1)
        _link(db_session, goal_id, purchase.unique_id, LINK_UTILIZATION)
        _link(db_session, goal_id, refund.unique_id, LINK_CONTRIBUTION)
        _refund(db_session, purchase, refund, 1000)

        goal = _goal(db_session, "Trip")

        assert (goal["income"], goal["spent"]) == (1000, 1000)
        assert goal["balance"] == 3000
        assert sum(_saved(db_session).values()) == 0


class TestSplitTransaction:
    """Splitting a linked transaction keeps its parts on the goal."""

    def test_a_split_purchase_is_still_paid_by_its_goal(self, db_session, goal_id):
        """Every part counts, whatever category it moved to."""
        purchase = add_txn(db_session, BOUGHT, -1000, "Travel")
        _link(db_session, goal_id, purchase.unique_id, LINK_UTILIZATION)

        split_txn(db_session, purchase, [(-700, "Travel"), (-300, "Food")])

        assert _goal(db_session, "Trip")["spent"] == 1000

    def test_a_split_income_still_belongs_to_its_goal(self, db_session, goal_id):
        """A gift saved into a goal stays its income after a split."""
        gift = add_txn(db_session, BOUGHT, 1000, "Other Income")
        _link(db_session, goal_id, gift.unique_id, LINK_CONTRIBUTION)

        split_txn(db_session, gift, [(400, "Other Income"), (600, "Other Income")])

        assert _goal(db_session, "Trip")["income"] == 1000

    def test_a_parts_own_link_beats_its_parents(self, db_session, goal_id):
        """A part moved to another goal leaves the first with the rest."""
        service = SavingsGoalService(db_session)
        other = next(
            g
            for g in service.create(
                name="Kitchen", target_amount=5000, start_month=BOUGHT
            )
            if g["name"] == "Kitchen"
        )
        service.add_entry(other["id"], 2000, entry_date=day_in_month(BOUGHT, 1))
        purchase = add_txn(db_session, BOUGHT, -1000, "Travel")
        _, food = split_txn(db_session, purchase, [(-700, "Travel"), (-300, "Food")])
        _link(db_session, other["id"], food.id, LINK_UTILIZATION, "split")
        _link(db_session, goal_id, purchase.unique_id, LINK_UTILIZATION)

        assert _goal(db_session, "Trip")["spent"] == 700
        assert _goal(db_session, "Kitchen")["spent"] == 300

    def test_the_parents_link_beats_a_rule_on_the_part(self, db_session, goal_id):
        """An explicit link still wins once the row it named was split."""
        service = SavingsGoalService(db_session)
        service.create(
            name="Kitchen",
            target_amount=5000,
            start_month=BOUGHT,
            utilization_category="Food",
        )
        purchase = add_txn(db_session, BOUGHT, -1000, "Travel")
        _link(db_session, goal_id, purchase.unique_id, LINK_UTILIZATION)

        split_txn(db_session, purchase, [(-700, "Travel"), (-300, "Food")])

        assert _goal(db_session, "Trip")["spent"] == 1000
        assert _goal(db_session, "Kitchen")["spent"] == 0

    def test_a_link_never_reaches_another_tables_parts(self, db_session, goal_id):
        """Ids are per table: card #1 is not the bank #1 that was split."""
        purchase = add_txn(db_session, BOUGHT, -1000, "Travel")
        card = add_card_txn(db_session, BOUGHT, -50, "Travel")
        assert card.unique_id == purchase.unique_id
        split_txn(db_session, purchase, [(-700, "Travel"), (-300, "Food")])

        _link(
            db_session,
            goal_id,
            card.unique_id,
            LINK_UTILIZATION,
            table="credit_card_transactions",
        )

        assert _goal(db_session, "Trip")["spent"] == 50
