"""Unit tests for what each savings goal holds, and the free cash beside them.

A goal holds what the user put in, plus its own income, less what it paid;
free cash is the bank and cash money no goal holds. Nothing moves unless the
user asks: these tests pin each rule and the month-by-month reads. Funding,
covering and closing are in ``test_savings_goal_service.py``.
"""

from datetime import date

import pytest

from backend.models.bank_balance import BankBalance
from backend.services.savings_goals import SavingsGoalService
from tests.backend.unit.services.savings_goal_helpers import (
    add_card_txn,
    add_txn,
    month_str,
    seed_liquid,
)


def _goal(goals: list[dict], name: str) -> dict:
    """The goal called ``name`` in a service response."""
    return next(g for g in goals if g["name"] == name)


@pytest.fixture
def service(db_session):
    """A service bound to the in-memory test database."""
    return SavingsGoalService(db_session)


class TestMoneyInAndOut:
    """A goal holds exactly what the user put in and took out."""

    def test_adding_money_fills_the_goal_and_leaves_free_cash(self, db_session, service):
        """Money put into a goal moves out of free cash, nowhere else."""
        seed_liquid(db_session, 10000)
        goal = service.create(name="Trip", target_amount=5000)[0]

        goal = service.add_entry(goal["id"], 3000)[0]

        assert goal["available"] == 3000
        assert goal["saved"] == 3000
        assert goal["remaining"] == 2000
        assert service.get_free_cash()["free_cash"] == 7000

    def test_taking_money_out_returns_it_to_free_cash(self, db_session, service):
        """A negative entry hands money back."""
        seed_liquid(db_session, 10000)
        goal = service.create(name="Trip", target_amount=5000, initial_amount=3000)[0]

        goal = service.add_entry(goal["id"], -1000)[0]

        assert goal["available"] == 2000
        assert service.get_free_cash()["free_cash"] == 8000

    def test_entries_come_back_newest_first(self, service):
        """The goal lists its entries with the latest on top."""
        goal = service.create(name="Trip", target_amount=5000)[0]
        service.add_entry(goal["id"], 100, entry_date="2025-01-10")
        goal = service.add_entry(goal["id"], 200, entry_date="2025-03-10")[0]

        assert [e["amount"] for e in goal["entries"]] == [200, 100]


class TestSpendingOutOfAGoal:
    """Linked spending draws a goal down; what it cannot pay is free cash's."""

    def test_linked_spending_draws_the_goal_down(self, db_session, service):
        """A purchase the goal pays for leaves the goal, not free cash."""
        seed_liquid(db_session, 20000)
        month = month_str(0)
        goal = service.create(
            name="Trip", target_amount=5000, initial_amount=4000, start_month=month
        )[0]
        service.set_spending_link(goal["id"], "Travel")
        add_txn(db_session, month, -1500, "Travel", day=date.today().day)

        service._invalidate()
        goal = _goal(service.get_all(), "Trip")

        assert goal["spent"] == 1500
        assert goal["available"] == 2500
        assert goal["saved"] == 4000
        assert service.get_free_cash()["free_cash"] == 20000 - 1500 - 2500

    def test_legacy_mixed_case_all_tags_matches_every_tag(self, db_session, service):
        """A rule saved as ``All_Tags`` covers the whole category, like ``all_tags``."""
        seed_liquid(db_session, 20000)
        month = month_str(0)
        goal = service.create(
            name="Trip", target_amount=5000, initial_amount=4000, start_month=month
        )[0]
        service.set_spending_link(goal["id"], "Travel", ["All_Tags"])
        add_txn(db_session, month, -1500, "Travel", tag="Hotels", day=date.today().day)

        service._invalidate()
        assert _goal(service.get_all(), "Trip")["spent"] == 1500

    def test_a_goal_without_income_never_goes_below_zero(self, db_session, service):
        """A bill beyond what the goal holds is paid by free cash for good."""
        seed_liquid(db_session, 20000)
        month = month_str(1)
        goal = service.create(name="Trip", target_amount=5000, start_month=month)[0]
        service.add_entry(goal["id"], 1000, entry_date=f"{month}-05")
        service.set_spending_link(goal["id"], "Travel")
        add_txn(db_session, month, -3000, "Travel", day=20)

        service._invalidate()
        goal = _goal(service.get_all(), "Trip")
        assert goal["available"] == 0
        assert goal["owed"] == 0
        assert goal["spent"] == 1000

        # A later deposit is new money, not a repayment of that bill.
        goal = service.add_entry(goal["id"], 500)[0]
        assert goal["available"] == 500

    def test_a_refund_comes_back_to_the_goal(self, db_session, service):
        """Refunds net against the purchase they repay."""
        month = month_str(0)
        goal = service.create(name="Trip", target_amount=5000, start_month=month)[0]
        service.add_entry(goal["id"], 2000, entry_date=f"{month}-05")
        service.set_spending_link(goal["id"], "Travel")
        add_txn(db_session, month, -1500, "Travel", day=10)
        add_txn(db_session, month, 500, "Travel", day=12)

        service._invalidate()
        goal = _goal(service.get_all(), "Trip")

        assert goal["spent"] == 1000
        assert goal["available"] == 1000

    def test_a_card_purchase_is_paid_by_its_goal(self, db_session, service):
        """Itemized card purchases can be paid out of a goal too."""
        month = month_str(0)
        goal = service.create(
            name="Trip", target_amount=5000, initial_amount=2000, start_month=month
        )[0]
        service.set_spending_link(goal["id"], "Travel")
        add_card_txn(db_session, month, -800, "Travel", day=date.today().day)

        service._invalidate()
        goal = _goal(service.get_all(), "Trip")

        assert goal["spent"] == 800

    def test_spending_before_the_goal_started_is_not_its(self, db_session, service):
        """The rule claims from the start month on."""
        goal = service.create(
            name="Trip", target_amount=5000, initial_amount=2000, start_month=month_str(0)
        )[0]
        service.set_spending_link(goal["id"], "Travel")
        add_txn(db_session, month_str(2), -800, "Travel")

        service._invalidate()
        assert _goal(service.get_all(), "Trip")["spent"] == 0


class TestGoalsWithIncomeOfTheirOwn:
    """A saved-into goal is filled by its income, and may spend ahead of it."""

    def test_income_fills_the_goal_without_touching_free_cash(self, db_session, service):
        """Gifts land in the bank and in the goal at once."""
        seed_liquid(db_session, 10000)
        month = month_str(0)
        service.create(
            name="Wedding",
            target_amount=50000,
            start_month=month,
            contribution_category="Other Income",
            contribution_tags="Wedding",
        )
        add_txn(db_session, month, 20000, "Other Income", tag="Wedding")

        service._invalidate()
        goal = _goal(service.get_all(), "Wedding")

        assert goal["income"] == 20000
        assert goal["available"] == 20000
        assert service.get_free_cash()["free_cash"] == 10000

    def test_bills_before_the_income_are_owed_then_repaid(self, db_session, service):
        """Spending ahead of the gifts is a loan the gifts repay."""
        seed_liquid(db_session, 50000)
        earlier, later = month_str(2), month_str(1)
        goal = service.create(
            name="Wedding",
            target_amount=50000,
            start_month=earlier,
            contribution_category="Other Income",
            contribution_tags="Wedding",
        )[0]
        service.set_spending_link(goal["id"], "Wedding")
        add_txn(db_session, earlier, -30000, "Wedding")

        service._invalidate()
        goal = _goal(service.get_all(), "Wedding")
        assert goal["owed"] == 30000
        assert goal["available"] == 0
        assert service.get_free_cash()["free_cash"] == 20000

        add_txn(db_session, later, 40000, "Other Income", tag="Wedding")
        service._invalidate()
        goal = _goal(service.get_all(), "Wedding")
        assert goal["owed"] == 0
        assert goal["available"] == 10000
        assert service.get_free_cash()["free_cash"] == 50000


class TestMonthByMonth:
    """The timeline and the month view read the same ledger."""

    def test_timeline_reports_balances_changes_and_free_cash(self, db_session, service):
        """Each month carries what every goal held at its end, and free cash."""
        seed_liquid(db_session, 10000)
        two_ago, last = month_str(2), month_str(1)
        goal = service.create(name="Trip", target_amount=5000, start_month=two_ago)[0]
        service.add_entry(goal["id"], 1000, entry_date=f"{two_ago}-05")
        service.add_entry(goal["id"], 500, entry_date=f"{last}-05")

        timeline = service.get_timeline(0)
        by_month = {row["month"]: row for row in timeline["months"]}

        assert by_month[two_ago]["goals"][0] == {
            "goal_id": goal["id"],
            "balance": 1000,
            "change": 1000,
        }
        assert by_month[last]["goals"][0]["balance"] == 1500
        assert by_month[last]["goals"][0]["change"] == 500
        assert by_month[last]["free_cash"] == 8500
        assert timeline["total_months"] == 3

    def test_free_cash_follows_the_bank_month_by_month(self, db_session, service):
        """A month's free cash is what the accounts held then, less the goals."""
        seed_liquid(db_session, 10000)
        last = month_str(1)
        service.create(name="Trip", target_amount=5000, start_month=last)
        add_txn(db_session, last, 3000, "Salary", day=1)
        add_txn(db_session, month_str(0), -2000, "Food", day=1)

        service._invalidate()
        rows = {r["month"]: r for r in service.get_timeline(0)["months"]}

        assert rows[last]["free_cash"] == 13000
        assert rows[month_str(0)]["free_cash"] == 11000

    def test_a_goal_starting_later_leaves_this_month_and_free_cash_right(
        self, db_session, service
    ):
        """A sole goal starting next year still reports the current month.

        A deposit dated between now and that start counts once in free cash.
        """
        year = date.today().year
        seed_liquid(db_session, 1000)
        add_txn(db_session, f"{year + 1}-01", 500, "Salary")
        service.create(
            name="Trip", target_amount=5000, start_month=f"{year + 1}-06"
        )

        assert [r["month"] for r in service.get_timeline(0)["months"]] == [month_str(0)]
        assert service.get_free_cash()["free_cash"] == 1500

    def test_a_trimmed_timeline_measures_change_from_the_month_before_it(
        self, db_session, service
    ):
        """The first month shown is compared with one the window leaves out."""
        last = month_str(1)
        goal = service.create(name="Trip", target_amount=5000, start_month=last)[0]
        service.add_entry(goal["id"], 1000, entry_date=f"{last}-05")
        service.add_entry(goal["id"], 500, entry_date=f"{month_str(0)}-01")

        (row,) = service.get_timeline(1)["months"]

        assert row["goals"] == [
            {"goal_id": goal["id"], "balance": 1500, "change": 500}
        ]

    def test_opening_capital_typed_as_a_transaction_is_liquid(self, db_session, service):
        """A bank row tagged Prior Wealth is in the balance, so it is in free cash.

        The account's stored prior wealth is its balance less every tracked row,
        that one included, so leaving it out lost its money altogether.
        """
        db_session.add(
            BankBalance(
                provider="TestBank",
                account_name="Main",
                balance=10000,
                prior_wealth_amount=6000,
            )
        )
        db_session.commit()
        add_txn(db_session, month_str(1), 4000, "Other Income", tag="Prior Wealth")
        service.create(name="Trip", target_amount=5000, initial_amount=1000)

        free = service.get_free_cash()

        assert free["liquid"] == 10000
        assert free["free_cash"] == 9000

    def test_month_view_splits_added_income_and_spent(self, db_session, service):
        """The budget page sees what moved into and out of each goal."""
        month = month_str(0)
        goal = service.create(
            name="Trip", target_amount=5000, initial_amount=2000, start_month=month
        )[0]
        service.set_spending_link(goal["id"], "Travel")
        add_txn(db_session, month, -500, "Travel", day=date.today().day)

        service._invalidate()
        view = service.get_month(int(month[:4]), int(month[5:]))

        assert view["goals"] == [
            {
                "goal_id": goal["id"],
                "name": "Trip",
                "priority": 0,
                "status": "active",
                "added": 2000,
                "income": 0,
                "spent": 500,
                "change": 1500,
            }
        ]
        assert view["total_added"] == 2000


class TestLinks:
    """Only income can be saved into a goal by a link."""

    def test_an_incoming_transaction_can_be(self, db_session, service):
        """A gift linked to a goal is its income."""
        goal = service.create(name="Trip", target_amount=5000, start_month=month_str(0))[0]
        txn = add_txn(db_session, month_str(0), 1000, "Other Income")

        goal = service.link_transaction(
            goal["id"], "transaction", txn.unique_id, "bank_transactions", "contribution"
        )[0]

        assert goal["income"] == 1000
        assert goal["available"] == 1000
