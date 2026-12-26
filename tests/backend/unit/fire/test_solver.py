"""The solver must reach the same answer the reference published.

Parity of the simulation is one thing; parity of the *verdict* is what a user
sees. These tests replay every recorded `retire_asap` scenario and assert we
pick the same retirement month.
"""

from __future__ import annotations

from datetime import date
from functools import lru_cache

import pytest

import parity

from backend.services.fire.models import (
    BaseProblem,
    CashFlow,
    EndType,
    Gender,
    Person,
    Plan,
    Portfolio,
)
from backend.services.fire.reference_form import plan_from_reference
from backend.services.fire.solver import (
    search_limit,
    solve,
    solve_improve_cash,
    solve_increase_risk,
    solve_retire_asap,
    solve_retire_at_age,
)

RECORDED_IN = date(2026, 9, 1)


def _asap_cases() -> list:
    """Every `retire_asap` run with a date, answered under the present tax rule.

    A search weighs every later month's tax, so an answer from before the
    reference settled tax yearly (notes/19) can name another month.
    """
    described = parity.index()
    return [pytest.param(name, marks=pytest.mark.xdist_group(f"solve_{name}"))
            for name in parity.corpus(charted=True)
            if described[name]["base_problem"] == "retire_asap"
            and described[name]["printed"]
            and described[name]["settled_yearly"]]


@lru_cache(maxsize=None)
def _asap_month(name: str) -> int | None:
    """The month our search picks for a fixture. Cached: a solve takes seconds."""
    fixture = parity.load(name)
    plan = plan_from_reference(fixture["overrides"])
    return solve_retire_asap(plan, parity.recorded_in(fixture)).retire_index


class TestRetireAsapParity:
    """Our search must land on the reference's own retirement month."""

    @pytest.mark.parametrize("name", _asap_cases())
    def test_finds_the_same_retirement_month(self, name):
        """The earliest feasible month agrees with what the reference published."""
        assert _asap_month(name) == parity.printed_retire_index(parity.load(name))

    def test_search_bound_matches_the_reference(self):
        """The reference quotes its own search space; ours must equal it."""
        fixture = parity.load("desig_goal")
        plan = plan_from_reference(fixture["overrides"])
        assert search_limit(plan, parity.recorded_in(fixture)) == 277
        assert "277" in fixture["summary"]

    def test_a_person_past_the_search_window_gets_no_result(self):
        """`old_66`: a 66-year-old searching up to 60 has no month to try.

        The reference answers `אין תוצאות להצגה` and publishes no charts at
        all — not a failed plan, no plan. The same holds for someone already
        past the age-81 horizon, where there is no simulation to run either.
        """
        fixture = parity.load("old_66")
        assert "אין תוצאות להצגה" in fixture["summary"]
        assert not fixture.get("charts")

        plan = plan_from_reference(fixture["overrides"])
        outcome = solve(plan, RECORDED_IN)
        assert outcome.simulation is None
        assert outcome.retire_index is None

        plan.person.date_of_birth = date(1930, 1, 1)
        assert solve(plan, RECORDED_IN).simulation is None

    @pytest.mark.xdist_group("solve_cx2_018")
    def test_goal_portfolios_must_reach_their_targets_while_working(self):
        """`cx2_018` retires the month after its P2 first reaches 500,000.

        Retiring at month 1 would let P2 reach its target years later, which
        the reference does not count: a goal is met only before retirement.
        """
        assert _asap_month("cx2_018") == 135

    def test_a_pinned_age_already_behind_today_still_gets_a_plan(self):
        """`cx2_016`: 63 asking to retire at 60 retired in month -38.

        Not "no results" — a pinned age is not a search — and the run never
        switches to the decumulation return, since that switch happens in a
        retirement month the simulation never reaches.
        """
        fixture = parity.load("cx2_016")
        plan = plan_from_reference(fixture["overrides"])
        outcome = solve(plan, parity.recorded_in(fixture))
        assert outcome.retire_index == -38
        assert outcome.simulation is not None

    def test_cannot_retire_before_working_a_month(self):
        """The earliest retirement the reference will report is month 1."""
        fixture = parity.load("pf_types_all")
        plan = plan_from_reference(fixture["overrides"])
        assert solve_retire_asap(plan, RECORDED_IN).retire_index == 1


def _simple_plan(**kwargs) -> Plan:
    return Plan(
        person=Person(name="T", gender=Gender.MALE, date_of_birth=date(1990, 1, 1)),
        incomes=[CashFlow(amount=10_000, end_type=EndType.FIRE)],
        expenses=[CashFlow(amount=5_000)],
        **kwargs,
    )


class TestCheckUp:
    """`retire_at_age` pins the age and reports each goal separately."""

    def test_reports_failure_per_goal(self):
        """An unaffordable target age fails the living-expenses goal, not all of them."""
        plan = _simple_plan(base_problem=BaseProblem.RETIRE_AT_AGE, wanted_retire_age=45)
        result = solve_retire_at_age(plan, RECORDED_IN)
        failed = {goal.key for goal in result.goals if not goal.met}
        assert "living_expenses" in failed
        assert result.retire_index is not None, "a check-up still returns a projection"

    def test_a_reachable_age_passes(self):
        """A comfortable target age meets every goal."""
        plan = _simple_plan(base_problem=BaseProblem.RETIRE_AT_AGE, wanted_retire_age=58)
        assert solve_retire_at_age(plan, RECORDED_IN).succeeded


class TestInferredSolverModes:
    """`improve_cash` and `increase_risk` crash in the reference, so ours are
    inferred from intent and must say so."""

    def test_improve_cash_finds_the_smallest_workable_improvement(self):
        """The solver returns the least extra monthly saving that reaches the age."""
        plan = _simple_plan(base_problem=BaseProblem.IMPROVE_CASH,
                            wanted_retire_age=50, max_cash_improvement=20_000)
        result = solve_improve_cash(plan, RECORDED_IN)
        assert result.inferred
        assert result.cash_improvement is not None
        assert 0 < result.cash_improvement <= 20_000

        plan.max_cash_improvement = result.cash_improvement - 1
        assert solve_improve_cash(plan, RECORDED_IN).cash_improvement is None

    def test_improve_cash_reports_when_the_bound_is_not_enough(self):
        """A cap too small to reach the target age yields no answer."""
        plan = _simple_plan(base_problem=BaseProblem.IMPROVE_CASH,
                            wanted_retire_age=40, max_cash_improvement=100)
        assert solve_improve_cash(plan, RECORDED_IN).cash_improvement is None

    def test_increase_risk_finds_the_smallest_workable_return(self):
        """The solver returns the least extra return that reaches the age."""
        plan = _simple_plan(base_problem=BaseProblem.INCREASE_RISK,
                            wanted_retire_age=52, max_risk_increase_pct=10,
                            portfolios=[Portfolio(balance=200_000, annual_return_pct=2.0)])
        result = solve_increase_risk(plan, RECORDED_IN)
        assert result.inferred
        assert 0 < result.return_increase_pct <= 10

        plan.max_risk_increase_pct = result.return_increase_pct - 0.01
        assert solve_increase_risk(plan, RECORDED_IN).return_increase_pct is None


class TestGoals:
    """The attainment checklist mirrors the reference's own rows."""

    def test_a_solvent_plan_meets_both_base_goals(self):
        """Living expenses and the bequest goal both pass when money never runs out."""
        plan = _simple_plan()
        result = solve_retire_asap(plan, RECORDED_IN)
        assert {g.key for g in result.goals} >= {"living_expenses", "bequest"}
        assert all(g.met for g in result.goals)

    def test_shortfall_is_reported_not_just_flagged(self):
        """A failing plan quantifies the gap, as the reference does."""
        plan = _simple_plan(base_problem=BaseProblem.RETIRE_AT_AGE, wanted_retire_age=40)
        goals = {g.key: g for g in solve_retire_at_age(plan, RECORDED_IN).goals}
        assert goals["living_expenses"].shortfall > 0
