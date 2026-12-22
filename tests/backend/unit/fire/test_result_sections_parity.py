"""The reference's other three result sections, against its own output.

Beyond the charts, the reference prints an annuity list, a drawdown plan and
two asset cards with doughnut breakdowns. All three are checkable: the first two
appear as prose in the summary, and the cards are the `assetspie0` / `assetspie1`
datasets. This asserts ours against all of them.

What the tax reaches — the drawdown plan, the shortfall slice, the checklist —
is held to the answers given since the reference settles tax yearly (notes/19);
what it does not — annuities, asset classes, the closing line — to every run.

The annuity list is the sharpest of the three. It prints each pension as its
four components — contributions and severance, each recognised or entitling —
with the claim age and annuity factor beside it, so it pins the 60/40 split, the
statutory ages, both annuity-factor tables, what a severance redemption removes,
and the spouse increment, none of which any balance shows directly.
"""

from __future__ import annotations

import json
import re
from datetime import date
from functools import lru_cache
from pathlib import Path

import pytest

import parity
from backend.services.fire.engine import Simulator
from backend.services.fire.reference_form import plan_from_reference
from test_corpus_parity import KNOWN_GAPS

FIXTURES = Path(__file__).resolve().parents[4] / "research" / "zeke_retire_calc" / "fixtures"
RECORDED_IN = date(2026, 9, 1)

ANNUITY_ROW = re.compile(
    r"קצבה מגיל (\d+) בגובה ([\d,]+\.\d) ₪(?: \(מקדם ([\d.]+) \))?")
NARRATIVE_ROW = re.compile(r"בגיל ([\d.]+) על ([\d,]+\.\d)")
WITHDRAWAL_ROW = re.compile(
    r"מגיל ([\d.]+) עד גיל ([\d.]+), ממוצע של ([\d,]+\.\d) ש")
PIE_CATEGORIES = {"תיקים": "portfolios", "עובר ושב": "cash", "השתלמות": "keren",
                  "פנסיה": "pension", "נדלן": "realestate"}
SHORTFALL_SLICE = "חוסר"
"""What the plan is short, as capital — a slice beside the assets."""
NOTHING_YET = "אין עדיין נכסים"
"""The placeholder the reference draws when the plan owns nothing at all."""

SHORTFALL_TOLERANCE = 2.0
"""Shekels on the shortfall slice.

Looser than the 0.6 the asset classes hold to, because the slice is not a
balance: it is the discounted sum of every month the plan cannot fund, so it
inherits a rounding step from each of them (notes/16)."""

FLOAT_DUST = 0.01
"""Below this a class holds nothing: `cx2_030` empties its portfolios and still
draws a slice of 1.4e-9 for them."""


def _number(text: str) -> float:
    return float(text.replace(",", ""))


def _fixtures() -> list:
    """Curated fixtures that print an annuity list, one xdist group per fixture.

    The five classes below assert on the same replay; grouping keeps all of a
    fixture's tests on one worker, so it is replayed once (`_run` is cached).
    """
    described = parity.index()
    return [pytest.param(name, marks=pytest.mark.xdist_group(name))
            for name in parity.corpus(charted=True)
            if not name.startswith(UNCURATED) and described[name]["annuity_list"]]


UNCURATED = (*parity.SURFACE_PROBES, "cp", "cx")
"""Families whose September answers these checks leave to `test_corpus_parity`:
the surface probes (nothing to say), couples and the random households."""


def _settled_yearly() -> list:
    """Every run answered under the present tax rule, couples and households too."""
    described = parity.index()
    return [pytest.param(name, marks=pytest.mark.xdist_group(name))
            for name in parity.corpus(charted=True)
            if described[name]["settled_yearly"]]


def _cards() -> list:
    """Every run whose asset cards are checked: the curated and the present-rule ones."""
    curated = _fixtures()
    names = {case.values[0] for case in curated}
    return curated + [case for case in _settled_yearly() if case.values[0] not in names]


@lru_cache(maxsize=None)
def _run(name):
    """Fixture and its replay. Cached: five classes assert on the same run."""
    fixture = parity.load(name)
    plan = plan_from_reference(fixture["overrides"])
    return fixture, Simulator(plan).run(
        retire_index=parity.retire_index(fixture), today=parity.recorded_in(fixture))


class TestAnnuityList:
    """`רשימת הקצבאות` — one row per annuity component."""

    @pytest.mark.parametrize("name", _fixtures())
    def test_every_component_matches(self, name):
        """Same rows, same claim ages, same amounts, same annuity factors."""
        fixture, result = _run(name)
        expected = sorted((int(age), _number(amount), float(factor) if factor else None)
                          for age, amount, factor in ANNUITY_ROW.findall(fixture["summary"]))
        ours = sorted((int(a.claim_age), round(a.monthly, 1),
                       round(a.factor, 1) if a.factor else None)
                      for a in result.annuities)
        assert len(ours) == len(expected), (
            f"{name}: {len(ours)} annuity rows against the reference's {len(expected)}")
        tolerance = 1.0 if name in KNOWN_GAPS else 0.15
        for (age, amount, factor), (their_age, their_amount, their_factor) in zip(ours, expected):
            assert age == their_age
            assert amount == pytest.approx(their_amount, abs=tolerance)
            assert factor == their_factor


class TestWithdrawalPlan:
    """`תוכנית המשיכה מהתיקים` — which bucket funded which stretch.

    A January refund that covers the month's need breaks a stretch in two, so
    the plan is as fine a check of the settlement as the charts: `pf_american`
    lists 91 rows.
    """

    @pytest.mark.parametrize("name", _settled_yearly())
    def test_every_segment_matches(self, name):
        """Same buckets, same age ranges, same monthly averages."""
        fixture, result = _run(name)
        expected = sorted((round(float(a), 1), round(float(b), 1), _number(average))
                          for a, b, average in WITHDRAWAL_ROW.findall(fixture["summary"]))
        ours = sorted((round(w.from_age, 1), round(w.to_age, 1),
                       round(w.monthly_average, 1))
                      for w in result.withdrawal_plan())
        assert len(ours) == len(expected), (
            f"{name}: {len(ours)} drawdown segments against {len(expected)}")
        tolerance = 100 if name in KNOWN_GAPS else 1.0
        for (start, end, average), (their_start, their_end, their_average) in zip(ours, expected):
            assert (start, end) == (their_start, their_end)
            assert average == pytest.approx(their_average, abs=tolerance)


class TestAssetCards:
    """The two doughnuts: what the plan holds today, and at retirement."""

    @pytest.mark.parametrize("name", _cards())
    def test_both_cards_match(self, name):
        """Every asset class, in both snapshots, to the agora.

        The retirement card of an older answer is compared only when no tax had
        yet been settled by then: a plan selling while still working holds less
        or more at retirement under the present rule.
        """
        fixture, result = _run(name)
        same_rule = parity.comparable_months(fixture, result)
        snapshots = {snapshot.label: snapshot for snapshot in result.snapshots()}
        for key, label in (("assetspie0", "now"), ("assetspie1", "retirement")):
            pie = fixture["charts"].get(key)
            if not pie or label not in snapshots:
                continue
            if label == "retirement" and result.retire_index > same_rule:
                continue
            snapshot = snapshots[label]
            drawn = dict(zip(pie["labels"], pie["datasets"][0]["data"]))
            if NOTHING_YET in drawn:
                assert not snapshot.breakdown and snapshot.shortfall_capital < 0.01, (
                    f"{name}: {key} should be the empty placeholder")
                continue
            shortfall = drawn.pop(SHORTFALL_SLICE, 0.0)
            if parity.index()[name]["settled_yearly"]:
                assert snapshot.shortfall_capital == pytest.approx(
                    shortfall, abs=50 if name in KNOWN_GAPS else SHORTFALL_TOLERANCE), (
                    f"{name}: {key} shortfall slice")
            expected = {PIE_CATEGORIES[label_]: value for label_, value in drawn.items()
                        if value >= FLOAT_DUST}
            ours = {group for group, value in snapshot.breakdown.items()
                    if value >= FLOAT_DUST}
            assert ours == set(expected), f"{name}: {key} classes differ"
            for group, value in expected.items():
                assert snapshot.breakdown[group] == pytest.approx(value, abs=0.6), (
                    f"{name}: {key} {group}")


class TestNarrative:
    """The closing line: what the pension will pay, and from what age."""

    @pytest.mark.parametrize("name", _fixtures())
    def test_the_pension_summary_matches(self, name):
        """Per person: the age their last pension component starts, and the total.

        The state pension is not one of them — the reference quotes only what
        the plan's own funds pay — and a person with no pension at all is quoted
        at 60 with nothing.
        """
        fixture, result = _run(name)
        expected = [(float(age), _number(amount))
                    for age, amount in NARRATIVE_ROW.findall(fixture["summary"])]
        ours = [(round(age, 1), monthly) for _, age, monthly in result.pension_income()]
        assert len(ours) == len(expected)
        for (age, monthly), (their_age, their_monthly) in zip(ours, expected):
            assert age == their_age
            assert monthly == pytest.approx(their_monthly, abs=0.4)


CHECKLIST_ROW = re.compile(r"([VX]) [^:]+: (?:הושג|כישלון)")


class TestGoalChecklist:
    """`עמידה ביעדים` — the ✓/✗ list beside the verdict."""

    @pytest.mark.parametrize("name", _settled_yearly())
    def test_same_rows_with_the_same_verdicts(self, name):
        """One row per goal, in the reference's own order, met or not."""
        from backend.services.fire.reference_form import plan_from_reference
        from backend.services.fire.solver import evaluate_goals

        fixture, result = _run(name)
        block = fixture["summary"]
        block = block[block.find("עמידה ביעדים"):block.find("מצב נכסים")]
        expected = [mark == "V" for mark in CHECKLIST_ROW.findall(block)]
        goals = evaluate_goals(plan_from_reference(fixture["overrides"]), result)
        assert len(goals) == len(expected), f"{name}: checklist has different rows"
        assert [goal.met for goal in goals] == expected, f"{name}: checklist differs"
