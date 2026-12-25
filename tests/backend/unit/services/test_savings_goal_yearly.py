"""Unit tests for yearly net worth growth, its target, and what goals hold of it.

A year's growth is net worth at its end less net worth at the end of the year
before, split into money put aside and what the investments gained. Goals hold
part of it: only money that went in this year and is not spent yet.
"""

from datetime import date

import pytest
from sqlalchemy.orm import Session

from backend.errors import ValidationException
from backend.models.investment import Investment
from backend.models.investment_balance_snapshot import InvestmentBalanceSnapshot
from backend.services.savings_goals import SavingsGoalService
from tests.backend.unit.services.savings_goal_helpers import (
    add_card_txn,
    add_txn,
    month_str,
    seed_liquid,
    seed_surplus,
)

THIS_YEAR = date.today().year


@pytest.fixture
def service(db_session):
    """A service bound to the in-memory test database."""
    return SavingsGoalService(db_session)


def _growth(db: Session) -> dict:
    """The yearly read, from a service that has seen nothing before."""
    return SavingsGoalService(db).get_yearly_growth()


def _year(result: dict, year: int = THIS_YEAR) -> dict:
    """The yearly row for ``year``."""
    return next(row for row in result["years"] if row["year"] == year)


def _add_investment(db: Session, tag: str = "Fund") -> Investment:
    """Insert an open investment holding the ``Investments / tag`` transactions."""
    investment = Investment(
        category="Investments",
        tag=tag,
        type="mutual_fund",
        name=tag,
        interest_rate_type="variable",
        created_date=f"{THIS_YEAR - 1}-01-01",
    )
    db.add(investment)
    db.commit()
    return investment


def _value_investment(
    db: Session, investment: Investment, day: str, balance: float
) -> None:
    """Record what an investment was worth on a day."""
    db.add(
        InvestmentBalanceSnapshot(
            investment_id=investment.id, date=day, balance=balance, source="manual"
        )
    )
    db.commit()


class TestYearGrowth:
    """What a year added to net worth, and where it came from."""

    def test_growth_is_what_the_accounts_gained(self, db_session):
        """Income less spending is the growth, and all of it was put aside."""
        seed_surplus(db_session, month_str(0), income=10000, expenses=7000)

        row = _year(_growth(db_session))

        assert row["growth"] == 3000
        assert row["put_aside"] == 3000
        assert row["investment_growth"] == 0

    def test_money_from_before_tracking_is_not_growth(self, db_session):
        """An opening balance is where the first year starts, not what it added."""
        seed_liquid(db_session, 50000)
        seed_surplus(db_session, month_str(0), income=10000, expenses=7000)

        assert _year(_growth(db_session))["growth"] == 3000

    def test_each_year_counts_from_the_end_of_the_one_before(self, db_session):
        """Last year's growth stays in last year."""
        seed_surplus(db_session, f"{THIS_YEAR - 1}-06", income=9000, expenses=4000)
        seed_surplus(db_session, month_str(0), income=10000, expenses=7000)

        result = _growth(db_session)

        assert _year(result, THIS_YEAR - 1)["growth"] == 5000
        assert _year(result)["growth"] == 3000

    def test_a_year_with_nothing_recorded_grew_by_nothing(self, db_session):
        """A silent year between two busy ones is listed, at zero."""
        seed_surplus(db_session, f"{THIS_YEAR - 2}-06", income=9000, expenses=4000)
        seed_surplus(db_session, month_str(0), income=10000, expenses=7000)

        result = _growth(db_session)

        assert [row["year"] for row in result["years"]] == [
            THIS_YEAR - 2,
            THIS_YEAR - 1,
            THIS_YEAR,
        ]
        assert _year(result, THIS_YEAR - 1)["growth"] == 0
        assert _year(result)["growth"] == 3000

    def test_spending_more_than_was_earned_shrinks_net_worth(self, db_session):
        """A year can end lower than it began."""
        seed_surplus(db_session, month_str(0), income=5000, expenses=9000)

        assert _year(_growth(db_session))["growth"] == -4000

    def test_moving_money_into_an_investment_changes_nothing(self, db_session):
        """A deposit is still the household's money: put aside, not a gain."""
        month = month_str(0)
        seed_surplus(db_session, month, income=10000, expenses=7000)
        _add_investment(db_session)
        add_txn(db_session, month, -2000, "Investments", tag="Fund", day=3)

        row = _year(_growth(db_session))

        assert row["growth"] == 3000
        assert row["put_aside"] == 3000
        assert row["investment_growth"] == 0

    def test_what_an_investment_gained_is_told_apart(self, db_session):
        """Value beyond the money moved in is investment growth, not saving."""
        month = month_str(0)
        seed_surplus(db_session, month, income=10000, expenses=7000)
        fund = _add_investment(db_session)
        add_txn(db_session, month, -2000, "Investments", tag="Fund", day=3)
        _value_investment(db_session, fund, f"{month}-20", 2600)

        row = _year(_growth(db_session))

        assert row["growth"] == 3600
        assert row["put_aside"] == 3000
        assert row["investment_growth"] == 600

    def test_card_purchases_count_when_the_bill_leaves_the_bank(self, db_session):
        """Net worth is what the accounts hold, so an unpaid purchase waits."""
        month = month_str(0)
        seed_surplus(db_session, month, income=10000, expenses=7000)
        add_card_txn(db_session, month, -500, "Food", day=5)

        assert _year(_growth(db_session))["growth"] == 3000

    def test_months_ahead_of_today_do_not_count(self, db_session):
        """A transaction dated next year is not growth yet."""
        seed_surplus(db_session, month_str(0), income=10000, expenses=7000)
        add_txn(db_session, f"{THIS_YEAR + 1}-06", 99999, "Salary")

        result = _growth(db_session)

        assert result["years"][-1]["year"] == THIS_YEAR
        assert _year(result)["growth"] == 3000

    def test_nothing_recorded_still_answers_with_this_year(self, db_session):
        """An empty database lists the current year at zero."""
        result = _growth(db_session)

        assert [row["year"] for row in result["years"]] == [THIS_YEAR]
        assert _year(result)["growth"] == 0
        assert _year(result)["is_current"] is True
        assert result["in_goals"] == 0
        assert result["left_after_goals"] == 0
        assert result["pace"] is None


class TestGrowthHeldByGoals:
    """How much of this year's growth is waiting to be spent on goals."""

    def test_money_put_into_a_goal_is_spoken_for(self, db_session, service):
        """It is still growth, but not what is left once the goal is paid."""
        month = month_str(0)
        seed_surplus(db_session, month, income=10000, expenses=7000)
        goal = service.create(name="Trip", target_amount=5000, start_month=month)[0]
        service.add_entry(goal["id"], 2000, entry_date=f"{month}-03")

        result = _growth(db_session)

        assert _year(result)["growth"] == 3000
        assert result["in_goals"] == 2000
        assert result["left_after_goals"] == 1000

    def test_money_a_goal_already_spent_is_not_subtracted_again(
        self, db_session, service
    ):
        """A bill tagged to the goal already lowered growth when it was paid."""
        month = month_str(0)
        seed_surplus(db_session, month, income=10000, expenses=4000)
        add_txn(db_session, month, -1000, "Travel", day=9)
        goal = service.create(
            name="Trip",
            target_amount=5000,
            start_month=month,
            utilization_category="Travel",
        )[0]
        service.add_entry(goal["id"], 3000, entry_date=f"{month}-03")

        result = _growth(db_session)

        assert _year(result)["growth"] == 5000
        assert result["in_goals"] == 2000
        assert result["left_after_goals"] == 3000

    def test_money_from_earlier_years_is_not_this_years_growth(
        self, db_session, service
    ):
        """Only what went into the goal since January counts."""
        month = month_str(0)
        last_year = f"{THIS_YEAR - 1}-12"
        seed_surplus(db_session, last_year, income=20000, expenses=10000)
        seed_surplus(db_session, month, income=10000, expenses=7000)
        goal = service.create(name="Car", target_amount=9000, start_month=last_year)[0]
        service.add_entry(goal["id"], 5000, entry_date=f"{last_year}-10")
        service.add_entry(goal["id"], 1000, entry_date=f"{month}-03")

        result = _growth(db_session)

        assert result["in_goals"] == 1000
        assert result["left_after_goals"] == 2000

    def test_a_goals_bills_use_its_older_money_first(self, db_session, service):
        """Spending eats into this year's money only once the older is gone."""
        month = month_str(0)
        last_year = f"{THIS_YEAR - 1}-12"
        seed_surplus(db_session, last_year, income=20000, expenses=10000)
        seed_surplus(db_session, month, income=10000, expenses=1000)
        add_txn(db_session, month, -5500, "Garage", day=9)
        goal = service.create(
            name="Car",
            target_amount=9000,
            start_month=last_year,
            utilization_category="Garage",
        )[0]
        service.add_entry(goal["id"], 5000, entry_date=f"{last_year}-10")
        service.add_entry(goal["id"], 1000, entry_date=f"{month}-03")

        result = _growth(db_session)

        assert _year(result)["growth"] == 3500
        assert result["in_goals"] == 500
        assert result["left_after_goals"] == 3000

    def test_income_a_goal_claims_is_held_until_it_is_spent(self, db_session, service):
        """Wedding gifts the goal has not spent yet are spoken for too."""
        month = month_str(0)
        seed_surplus(db_session, month, income=10000, expenses=7000)
        add_txn(db_session, month, 20000, "Other Income", tag="Wedding", day=4)
        add_txn(db_session, month, -15000, "Wedding", tag="Venue", day=9)
        service.create(
            name="Wedding",
            target_amount=20000,
            start_month=month,
            contribution_category="Other Income",
            contribution_tags="Wedding",
            utilization_category="Wedding",
        )

        result = _growth(db_session)

        assert _year(result)["growth"] == 8000
        assert result["in_goals"] == 5000
        assert result["left_after_goals"] == 3000

    def test_a_closed_goal_holds_nothing(self, db_session, service):
        """Closing hands the money back, so it is free growth again."""
        month = month_str(0)
        seed_surplus(db_session, month, income=10000, expenses=7000)
        goal = service.create(name="Trip", target_amount=5000, start_month=month)[0]
        service.add_entry(goal["id"], 2000, entry_date=f"{month}-01")
        service.close(goal["id"])

        result = _growth(db_session)

        assert result["in_goals"] == 0
        assert result["left_after_goals"] == 3000


class TestYearlyTargets:
    """One target per year, and where an even pace toward it stands today."""

    def test_no_target_means_no_pace(self, service):
        """Without a target there is nothing to pace against."""
        result = service.get_yearly_growth()

        assert _year(result)["target"] is None
        assert result["pace"] is None

    def test_a_target_is_kept_per_year(self, service):
        """Setting this year's target leaves last year's alone."""
        service.set_yearly_target(THIS_YEAR - 1, 80000)
        result = service.set_yearly_target(THIS_YEAR, 120000)

        assert _year(result)["target"] == 120000
        assert _year(result, THIS_YEAR - 1)["target"] == 80000

        cleared = service.set_yearly_target(THIS_YEAR, None)
        assert _year(cleared)["target"] is None

    def test_pace_compares_growth_with_an_even_share_of_the_target(
        self, db_session, service
    ):
        """Expected-by-today is the elapsed share; needed is what is left per month."""
        seed_surplus(db_session, month_str(0), income=10000, expenses=4000)
        today = date.today()
        start = date(today.year, 1, 1)
        share = ((today - start).days + 1) / (date(today.year + 1, 1, 1) - start).days

        pace = service.set_yearly_target(today.year, 120000)["pace"]

        assert pace["expected_by_today"] == pytest.approx(120000 * share, abs=0.01)
        assert pace["ahead_by"] == pytest.approx(6000 - 120000 * share, abs=0.01)
        assert pace["months_left"] == 12 - today.month + 1
        assert pace["needed_per_month"] == pytest.approx(
            (120000 - 6000) / pace["months_left"], abs=0.01
        )

    def test_a_target_must_be_positive(self, service):
        """Zero or a negative amount is not a target."""
        with pytest.raises(ValidationException):
            service.set_yearly_target(THIS_YEAR, 0)
