"""Unit tests for the January tax settlement.

The parity corpus proves the rule against the reference; these pin each clause
of it on its own, with figures short enough to check by hand. The clauses and
the runs they were read off are in ``research/zeke_retire_calc/notes/19``.
"""

from __future__ import annotations

from datetime import date

import pytest

from backend.services.fire import israeli_tax
from backend.services.fire.engine import Simulator
from backend.services.fire.models import (
    CashFlow,
    EndType,
    Gender,
    Pension,
    Person,
    Plan,
    Portfolio,
)
from backend.services.fire.settlement import PersonYear, TaxYear
from backend.services.fire.taxation import TaxableAccount

YEARLY_CREDIT = 2.25 * 242 * 12
"""6,534 — a full year's credit points."""


class TestPersonYear:
    """What one spouse owes on a finished calendar year."""

    def test_under_sixty_gains_cost_a_flat_quarter_less_the_credit(self):
        """100,000 of gains owe 25,000, and the unused credit points come off it."""
        assert PersonYear(age=50).tax(12, gains=100_000) == pytest.approx(
            25_000 - YEARLY_CREDIT)

    def test_past_sixty_gains_use_the_brackets_when_they_are_cheaper(self):
        """100,000 through the 10% and 14% brackets owes 10,635.2 before the credit."""
        brackets = 84_120 * 0.10 + (100_000 - 84_120) * 0.14
        assert PersonYear(age=60.5).tax(12, gains=100_000) == pytest.approx(
            brackets - YEARLY_CREDIT)

    def test_the_brackets_never_cost_more_than_a_quarter(self):
        """On top of a large annuity the gain is capped at the flat 25%."""
        pensioner = PersonYear(age=70, entitling=400_000)
        without = pensioner.tax(12)
        assert pensioner.tax(12, gains=100_000) - without == pytest.approx(25_000)

    def test_exactly_sixty_is_still_the_flat_rate(self):
        """The brackets open the month after the birthday, not on it."""
        assert PersonYear(age=60.0).tax(12, gains=100_000) == PersonYear(age=50).tax(
            12, gains=100_000)

    def test_an_unused_exemption_is_worth_the_lowest_bracket(self):
        """`at_big_gains` pays exactly 7,332 a year less once the exemption starts."""
        gains = 1_000_000
        bare = PersonYear(age=68)
        exempt = PersonYear(age=68, exemption=12 * 6_110)
        saved = bare.tax(12, gains) - exempt.tax(12, gains)
        surtax_part = israeli_tax.SETTLEMENT_SURTAX_RATE * 12 * 6_110
        assert saved - surtax_part == pytest.approx(7_332)

    def test_the_credit_never_pays_out(self):
        """A year with no income and no gains owes nothing, not a negative credit."""
        assert PersonYear(age=50).tax(12) == 0.0

    def test_a_partial_first_year_narrows_the_brackets_and_the_credit(self):
        """Six months price 50,000 as half of what twelve months price 100,000."""
        whole = PersonYear(age=65).tax(12, gains=100_000)
        assert PersonYear(age=65).tax(6, gains=50_000) == pytest.approx(whole / 2)

    def test_severance_spread_over_the_year_is_taxed_as_income(self):
        """A taxable severance slice counts beside the annuity (`at_severance`)."""
        assert PersonYear(age=50, severance=60_000, entitling=60_000).tax(
            12) == PersonYear(age=50, entitling=120_000).tax(12)


class TestSettledSurtax:
    """The surtax the settlement adds past 720,000 a year."""

    def test_nothing_below_the_threshold(self):
        """Income and gains up to 720,000 carry no surtax."""
        assert israeli_tax.settled_surtax(720_000, 720_000) == 0.0

    def test_gains_pay_two_points_more_than_income(self):
        """280,000 past the threshold costs 3%, and 2% more where it is gains."""
        assert israeli_tax.settled_surtax(1_000_000, 0) == pytest.approx(8_400)
        assert israeli_tax.settled_surtax(1_000_000, 1_000_000) == pytest.approx(14_000)


class TestCouple:
    """Which spouse a couple's gains are taxed on, and what that settles to."""

    @staticmethod
    def _due(main: PersonYear, partner: PersonYear) -> float:
        return TaxYear(main=main, partner=partner, months=12, gains=100_000).balance_due()

    def test_the_spouse_with_more_annuity_in_december(self):
        """A younger main person's larger annuity takes the gains at the flat rate."""
        main = PersonYear(age=55, annuity_now=10_000)
        partner = PersonYear(age=66, annuity_now=4_000)
        assert self._due(main, partner) == pytest.approx(25_000 - YEARLY_CREDIT)
        partner.annuity_now = 12_000
        assert self._due(main, partner) == pytest.approx(10_635.2 - YEARLY_CREDIT)

    def test_with_no_annuity_an_older_partner_until_the_main_person_is_sixty(self):
        """`at_cpl_plain_old`: her brackets first, then his from 60."""
        partner = PersonYear(age=66)
        assert self._due(PersonYear(age=55), partner) == pytest.approx(
            10_635.2 - YEARLY_CREDIT)
        year = TaxYear(main=PersonYear(age=61, entitling=300_000), partner=partner,
                       months=12, gains=100_000)
        alone = TaxYear(main=PersonYear(age=61, entitling=300_000), months=12, gains=0)
        assert year.balance_due() - alone.balance_due() == pytest.approx(25_000)

    def test_a_younger_partner_never_takes_them(self):
        """`at_cpl_plain_young`: the older main person keeps the gains."""
        assert self._due(PersonYear(age=66), PersonYear(age=50)) == pytest.approx(
            10_635.2 - YEARLY_CREDIT)

    def test_what_was_withheld_comes_off(self):
        """A year withheld at 25% and owed at the brackets settles as a refund."""
        year = TaxYear(main=PersonYear(age=65), months=12, gains=100_000,
                       gains_withheld=25_000)
        assert year.balance_due() == pytest.approx(10_635.2 - YEARLY_CREDIT - 25_000)


class TestSettlementInARun:
    """The settlement as the simulation books it."""

    @staticmethod
    def _run(balance: float, spend: float, pension: Pension | None = None):
        plan = Plan(
            person=Person(name="T", gender=Gender.MALE, date_of_birth=date(1968, 1, 1)),
            cash_balance=0,
            cash_buffer=0,
            expenses=[CashFlow(amount=spend, end_type=EndType.FOREVER)],
            portfolios=[Portfolio(balance=balance, profit_fraction_pct=80,
                                  annual_return_pct=4.0)],
            pension=pension or Pension(),
        )
        return Simulator(plan).run(retire_index=0, today=date(2026, 12, 1))

    def test_a_sale_withholds_a_quarter_at_every_age(self):
        """There is no age at which the sale itself is taxed any other way."""
        account = TaxableAccount(balance=100_000, basis=20_000)
        net, tax = account.withdraw_net(8_000)
        assert net == pytest.approx(8_000)
        assert tax == pytest.approx(0.25 * 0.8 * (net + tax))
        for record in self._run(6_000_000, 15_000).months:
            sold = record.incomes.get("portfolio0", 0.0)
            if sold:
                assert record.expenses["capital_gains_tax0"] <= 0.25 * sold

    def test_it_lands_in_january_only(self):
        """Refunds and settlements are booked in January and in no other month."""
        result = self._run(6_000_000, 15_000)
        settled = [m for m in result.months
                   if m.incomes.get("tax_refund") or m.expenses.get("tax_settlement")]
        assert settled
        assert {m.month for m in settled} == {1}

    def test_the_refund_is_last_years_withholding_less_what_was_owed(self):
        """Each January refund closes the calendar year before it, on the figures charted."""
        result = self._run(6_000_000, 15_000)
        by_year: dict[int, float] = {}
        for record in result.months:
            by_year[record.year] = by_year.get(record.year, 0.0) + record.expenses.get(
                "capital_gains_tax0", 0.0)
        refund = next(m.incomes["tax_refund"] for m in result.months
                      if m.year == 2030 and m.month == 1)
        gains = by_year[2029] / 0.25
        owed = PersonYear(age=61.9).tax(12, gains)
        assert refund == pytest.approx(by_year[2029] - owed)

    def test_a_large_gain_owes_a_settlement(self):
        """The surtax is not withheld on the sale, so January asks for it."""
        result = self._run(60_000_000, 200_000)
        assert any(m.expenses.get("tax_settlement") for m in result.months)


class TestDrawdownPlanThroughRefunds:
    """The drawdown table the page shows, which reads through January refunds."""

    def test_one_portfolio_funding_the_whole_plan_is_one_row(self):
        """Refunds split the reference's list many ways; folded, it is one stretch."""
        result = TestSettlementInARun._run(6_000_000, 15_000)
        split = result.withdrawal_plan()
        folded = result.withdrawal_plan(fold_refunds=True)
        assert len(split) > 10
        assert [w.source for w in folded] == ["portfolio0"]
        assert folded[0].from_age == split[0].from_age
        assert folded[0].to_age == max(w.to_age for w in split)

    def test_the_average_counts_the_months_a_refund_paid_for(self):
        """The folded average is everything drawn over every month of the span."""
        result = TestSettlementInARun._run(6_000_000, 15_000)
        (row,) = result.withdrawal_plan(fold_refunds=True)
        drawn = [m for m in result.months if m.incomes.get("portfolio0")]
        span = drawn[-1].index - drawn[0].index + 1
        assert span > len(drawn)
        assert row.monthly_average == pytest.approx(
            sum(m.incomes["portfolio0"] for m in drawn) / span)

    def test_checking_the_plan_really_lived_on_is_still_listed(self):
        """Only checking that hands a refund back is left out."""
        plan = Plan(
            person=Person(name="T", gender=Gender.MALE, date_of_birth=date(1968, 1, 1)),
            cash_balance=600_000,
            cash_buffer=0,
            expenses=[CashFlow(amount=15_000, end_type=EndType.FOREVER)],
            portfolios=[Portfolio(balance=6_000_000, profit_fraction_pct=80,
                                  annual_return_pct=4.0)],
            pension=Pension(),
        )
        result = Simulator(plan).run(retire_index=0, today=date(2026, 12, 1))
        folded = result.withdrawal_plan(fold_refunds=True)
        assert [w.source for w in folded] == ["cash", "portfolio0"]
