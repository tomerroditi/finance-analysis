"""Tests for future budget months following the month before them."""

from datetime import date

import pytest

from backend.constants.budget import ALL_TAGS, AMOUNT, ID, NAME, TOTAL_BUDGET
from backend.services.budget import (
    BudgetService,
    MonthlyBudgetService,
    YearlyBudgetService,
    core,
    monthly,
)


@pytest.fixture(autouse=True)
def november(monkeypatch):
    """Pin today to November 2026."""
    for module in (core, monthly):
        monkeypatch.setattr(module, "_today", lambda: date(2026, 11, 15))


@pytest.fixture
def service(db_session) -> MonthlyBudgetService:
    """A November budget, already copied into December, January and February."""
    service = MonthlyBudgetService(db_session)
    service.create_rule(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 11, 2026)
    service.create_rule("Food", 1500.0, "Food", ["Groceries"], 11, 2026)
    service.auto_fill_empty_months(2027, 2, service.get_all_rules())
    return service


def _amounts(service: MonthlyBudgetService, year: int, month: int) -> dict:
    """Return one month's rules as ``{name: amount}``."""
    rules = service.get_month_rules(year, month)
    return dict(zip(rules[NAME], rules[AMOUNT], strict=True))


def _rule_id(service: MonthlyBudgetService, year: int, month: int, name: str) -> int:
    """Return the id of a month's rule by name."""
    rules = service.get_month_rules(year, month)
    return int(rules.loc[rules[NAME] == name, ID].iloc[0])


class TestFutureMonthsFollow:
    """A future month tracks the month before it until it is edited."""

    def test_edit_create_and_delete_reach_future_months(self, db_session, service):
        """Every kind of write to the running month shows in the months after it."""
        BudgetService(db_session).update_rule(
            _rule_id(service, 2026, 11, "Food"), amount=1800.0
        )
        service.create_rule("Bus", 200.0, "Transport", [ALL_TAGS], 11, 2026)
        expected = {TOTAL_BUDGET: 5000.0, "Food": 1800.0, "Bus": 200.0}
        for year, month in [(2026, 12), (2027, 1), (2027, 2)]:
            assert _amounts(service, year, month) == expected

        BudgetService(db_session).delete_rule(_rule_id(service, 2026, 11, "Food"))
        assert _amounts(service, 2027, 2) == {TOTAL_BUDGET: 5000.0, "Bus": 200.0}

    def test_edited_future_month_keeps_its_budget(self, db_session, service):
        """An edited month stops following, and the months after it follow it."""
        BudgetService(db_session).update_rule(
            _rule_id(service, 2027, 1, "Food"), amount=900.0
        )
        BudgetService(db_session).update_rule(
            _rule_id(service, 2026, 11, "Food"), amount=1800.0
        )
        assert _amounts(service, 2026, 12)["Food"] == 1800.0
        assert _amounts(service, 2027, 1)["Food"] == 900.0
        assert _amounts(service, 2027, 2)["Food"] == 900.0

    def test_copy_makes_a_month_follow_again(self, db_session, service):
        """Copying the previous month into an edited one ends its own budget."""
        edit = BudgetService(db_session).update_rule
        edit(_rule_id(service, 2026, 12, "Food"), amount=900.0)
        service.copy_last_month_rules(2026, 12)
        edit(_rule_id(service, 2026, 11, "Food"), amount=1800.0)
        assert _amounts(service, 2027, 2)["Food"] == 1800.0

    def test_has_own_budget_only_for_an_edited_future_month(self, db_session, service):
        """Following again is offered on an edited future month, nowhere else."""
        assert not service.has_own_budget(2026, 11)
        assert not service.has_own_budget(2027, 1)

        BudgetService(db_session).update_rule(
            _rule_id(service, 2027, 1, "Food"), amount=900.0
        )
        assert service.has_own_budget(2027, 1)
        assert not service.has_own_budget(2027, 2)
        assert service.get_monthly_analysis(2027, 1)["has_own_budget"] is True

        service.copy_last_month_rules(2027, 1)
        assert not service.has_own_budget(2027, 1)
        assert _amounts(service, 2027, 1)["Food"] == 1500.0

    def test_running_month_is_never_rewritten(self, db_session, service, monkeypatch):
        """Editing a month that has ended leaves the running month alone."""
        monkeypatch.setattr(core, "_today", lambda: date(2026, 12, 1))
        BudgetService(db_session).update_rule(
            _rule_id(service, 2026, 11, "Food"), amount=1800.0
        )
        assert _amounts(service, 2026, 12)["Food"] == 1500.0
        assert _amounts(service, 2027, 1)["Food"] == 1500.0

    def test_sync_writes_nothing_when_in_line(self, service):
        """Months already in line keep their rows, ids included."""
        before = service.get_all_rules()[ID].tolist()
        service.sync_future_months()
        assert service.get_all_rules()[ID].tolist() == before

    def test_deleted_yearly_rule_gives_the_tag_back(self, db_session):
        """A tag dropped for a yearly rule returns once that rule is deleted."""
        service = MonthlyBudgetService(db_session)
        yearly = YearlyBudgetService(db_session)
        service.create_rule(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 11, 2026)
        service.create_rule("Food", 1500.0, "Food", ["Groceries"], 11, 2026)
        yearly.create_rule("Food year", 9000.0, "Food", ["Groceries"], 2027)
        service.auto_fill_empty_months(2027, 1, service.get_all_rules())
        assert "Food" not in _amounts(service, 2027, 1)

        yearly.delete_rule(int(yearly.get_year_rules(2027)[ID].iloc[0]))
        assert _amounts(service, 2027, 1)["Food"] == 1500.0
