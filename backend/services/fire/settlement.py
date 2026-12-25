"""The yearly tax settlement (התחשבנות שנתית), as the reference runs it.

Since December 2026 the reference taxes in two steps, the way the tax authority
does (notes/19). Through the year tax is only *withheld*: a flat 25% of the gain
in every portfolio sale at any age, and monthly income tax on each entitling
annuity. Each January the calendar year that just ended is priced as a whole,
and the difference comes back as income (`החזר מס שנתי`) or is paid as an
expense (`מס - התחשבנות שנתית`).

A `TaxYear` is that calendar year being accumulated. The engine books every
month into it and settles it when January comes round; the year the plan ends in
is never settled, because the plan is over before its January.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from backend.services.fire import israeli_tax


@dataclass
class PersonYear:
    """One spouse's calendar year: the annuity, its exemption, the tax withheld."""

    age: float = 0.0
    """Age in the year's last month, which decides the whole year's treatment."""
    annuity_now: float = 0.0
    """The entitling annuity of the year's last month."""
    entitling: float = 0.0
    severance: float = 0.0
    """Taxable severance falling in the year, from a payout spread over several."""
    exemption: float = 0.0
    """Sum of the monthly pension exemption over the months it applied."""
    withheld: float = 0.0
    """Income tax deducted month by month, on the annuity and the severance."""

    @property
    def marginal(self) -> bool:
        """Whether gains taxed on this spouse may use the income brackets."""
        return self.age > israeli_tax.MARGINAL_TREATMENT_AGE

    def tax(self, months: int, gains: float = 0.0) -> float:
        """Tax due on the year, `gains` included when they are this spouse's.

        Gains cost 25%, or from 60 the brackets above the annuity when that is
        less. An exemption larger than the annuity leaves a **negative** income
        that the reference runs through its brackets as it is, so where the 25%
        cap decides, the unused exemption is worth the lowest bracket's 10%:
        `at_big_gains` pays exactly 7,332 less a year from 68 (notes/19).
        """
        income = self.entitling + self.severance - self.exemption
        due = israeli_tax.annual_tax(income, months)
        flat = due + israeli_tax.CAPITAL_GAINS_FLAT_RATE * gains
        due = (
            min(flat, israeli_tax.annual_tax(income + gains, months))
            if self.marginal
            else flat
        )
        credit = israeli_tax.MONTHLY_CREDIT * months
        return max(due - credit, 0.0) + israeli_tax.settled_surtax(
            income + gains, gains, months
        )


@dataclass
class TaxYear:
    """What one calendar year earned and what was withheld from it."""

    main: PersonYear = field(default_factory=PersonYear)
    partner: PersonYear | None = None
    months: int = 0
    gains: float = 0.0
    gains_withheld: float = 0.0

    def balance_due(self) -> float:
        """Tax still owed for the year; negative when too much was withheld."""
        taxed = self._taxed_on()
        due = -self.gains_withheld
        for person in (self.main, self.partner):
            if person is not None:
                due += person.tax(self.months, self.gains if person is taxed else 0.0)
                due -= person.withheld
        return due

    def _taxed_on(self) -> PersonYear:
        """Return the spouse a couple's gains are taxed on: the one with more annuity.

        Read in the year's last month, like the age: `at_cpl_cross` moves its
        2052 gains to the main person, whose larger annuity began in June. With
        no annuity between them it is the main person, or an older partner
        until the main person turns 60.
        """
        main, partner = self.main, self.partner
        if partner is None:
            return main
        if main.annuity_now != partner.annuity_now:
            return max(main, partner, key=lambda person: person.annuity_now)
        return partner if partner.age > main.age and not main.marginal else main
