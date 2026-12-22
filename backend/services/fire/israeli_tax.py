"""Israeli income tax, as the reference applies it.

The reference is pinned to a 2025 bracket table and a fixed 2.25 credit points.
Both were recovered by fitting its own output and match to the agora:

* a 26,735.9/month pension is taxed 5,255.0 — exactly what these brackets minus
  the credit give (notes/05);
* a 6,072.7/month capital gain at age 60.08 is taxed 62.8 — likewise
  (notes/11).
"""

from __future__ import annotations

ANNUAL_BRACKETS: list[tuple[float, float]] = [
    (84_120, 0.10),
    (120_720, 0.14),
    (193_800, 0.20),
    (269_280, 0.31),
    (560_280, 0.35),
    (721_560, 0.47),
    (float("inf"), 0.50),
]
"""The top row is the 3% surtax (מס יסף) above 721,560 a year. Measured on
`fx_m67_20m` and `fx_f67_20m`: annuities taxable at 775,922 and 727,752 a
year are taxed 135.9 and 15.5 a month more than 47% alone gives, which is
exactly 3% of the excess over the threshold, divided by twelve."""

CREDIT_POINTS = 2.25
CREDIT_POINT_MONTHLY_VALUE = 242.0
MONTHLY_CREDIT = CREDIT_POINTS * CREDIT_POINT_MONTHLY_VALUE

CAPITAL_GAINS_FLAT_RATE = 0.25
"""Withheld from the gain in every portfolio sale, at any age, and the ceiling on
what the yearly settlement charges on it (settlement.py)."""

MARGINAL_TREATMENT_AGE = 60.0
"""From this age the settlement taxes the year's gains on the income brackets
when that is less than the flat rate — usually nothing for modest withdrawals,
which is why it can look like an exemption."""

SETTLEMENT_SURTAX_THRESHOLD = 720_000.0
SETTLEMENT_SURTAX_RATE = 0.03
SETTLEMENT_GAINS_SURTAX_RATE = 0.02
"""The yearly settlement charges the surtax on top of the bracket table's own top
row, above a rounder threshold: 3% of everything taxable past 720,000, and 2%
more of the gains alone past the same 720,000 (notes/19)."""

STATUTORY_AGE_MONTHLY_EXEMPTION = 6_110.0
"""Additional monthly exemption from the statutory pension age (notes/05)."""


def annual_tax(income: float, months: int = 12) -> float:
    """Bracket tax on a year's income, before credit points.

    `months` shorter than twelve narrows every bracket in proportion, which is
    how the year a plan starts in is priced. A negative income is a negative
    tax at the lowest rate, as the reference has it (settlement.py).
    """
    tax = 0.0
    previous = 0.0
    for full_ceiling, rate in ANNUAL_BRACKETS:
        ceiling = full_ceiling * months / 12
        tax += (min(income, ceiling) - previous) * rate
        if income <= ceiling:
            break
        previous = ceiling
    return tax


def monthly_income_tax(monthly_income: float, exemption: float = 0.0) -> float:
    """Monthly income tax, after an exemption and the credit points."""
    taxable = max(monthly_income - exemption, 0.0)
    return max(annual_tax(taxable * 12) / 12 - MONTHLY_CREDIT, 0.0)


def settled_surtax(taxable: float, gains: float, months: int = 12) -> float:
    """Surtax the January settlement adds on a year's taxable income and gains."""
    threshold = SETTLEMENT_SURTAX_THRESHOLD * months / 12
    return SETTLEMENT_SURTAX_RATE * max(
        taxable - threshold, 0.0
    ) + SETTLEMENT_GAINS_SURTAX_RATE * max(gains - threshold, 0.0)
