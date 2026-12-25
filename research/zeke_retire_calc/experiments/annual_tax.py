"""The yearly tax settlement, where the first answers could not tell rules apart.

The December 2026 canary run showed the reference withholding a flat 25% on
every sale and settling each calendar year the following January. Every plan in
it has January birthdays, modest gains, and at most one spouse past 60. These
runs separate what that leaves open (notes/19):

* `at_mid_birthday` — a July birthday: is the year of turning 60, and of
  turning 67, settled as a whole or by the months on each side of it?
* `at_big_gains` — over a million of gains a year from 50 to 81, no pension:
  does the surtax reach gains, and in which age bands?
* `at_big_pension` — a large taxable annuity under large gains: one surtax base
  or two?
* `at_cpl_older` — the partner is the older spouse, both with pensions and
  mid-year birthdays: whose year are the gains settled on?
* `at_cpl_younger` — the same with the partner younger.
* `at_severance` — an exemption shrunk by severance taken tax-free, with gains
  above it.

A second round, once those had shown that a couple's gains stack on one spouse
alone — the one with more annuity:

* `at_cpl_cross` — more annuity before the exemption, or after it? The main
  person's is larger but mostly exempt; the partner's smaller and all taxable.
* `at_cpl_plain_old` / `at_cpl_plain_young` — no annuity at all, a partner nine
  years older or younger: whose age and whose exemption?
* `at_cpl_big` — a couple with gains past the surtax threshold: one or two?
"""
from scenario import flow, form, pension, portfolio

NONE = pension(0, frozen=True)


def plan(spend: int, balance: int, profit: int, retire_at: int, main: dict, **extra) -> dict:
    return form(retire_at=retire_at, incomes=[flow(spend, "now", "fire")],
                expenses=[flow(spend)],
                portfolios=[portfolio(balance, interest=4.0, fee=0.0, profit_pct=profit,
                                      description="W1")],
                pension=extra.pop("pension", NONE), **main, **extra)


SCENARIOS = {
    "at_mid_birthday": plan(15_000, 4_000_000, 60, 50,
                            {"dateOfBirth": "1990-07-01", "gender": "male"}),
    "at_big_gains": plan(140_000, 45_000_000, 80, 50,
                         {"dateOfBirth": "1990-07-01", "gender": "male"}),
    "at_big_pension": plan(140_000, 30_000_000, 80, 55,
                           {"dateOfBirth": "1990-04-01", "gender": "male"},
                           pension=pension(14_000_000, tactic="60", mukeret_pct=0, frozen=True)),
    "at_cpl_older": plan(40_000, 11_000_000, 60, 50,
                         {"dateOfBirth": "1990-03-01", "gender": "male"},
                         pension=pension(2_000_000, tactic="67", mukeret_pct=20, frozen=True),
                         partner={"dateOfBirth": "1985-08-01", "gender": "female"},
                         partner_pension=pension(3_000_000, tactic="60", mukeret_pct=20,
                                                 frozen=True)),
    "at_cpl_younger": plan(40_000, 11_000_000, 60, 50,
                           {"dateOfBirth": "1985-05-01", "gender": "male"},
                           pension=pension(3_000_000, tactic="60", mukeret_pct=20, frozen=True),
                           partner={"dateOfBirth": "1992-10-01", "gender": "female"},
                           partner_pension=pension(2_000_000, tactic="67", mukeret_pct=20,
                                                   frozen=True)),
    "at_severance": plan(30_000, 7_000_000, 60, 58,
                         {"dateOfBirth": "1980-06-01", "gender": "male"},
                         pension=pension(3_000_000, tactic="67", mukeret_pct=20, frozen=True,
                                         withdraw_severance=True, work_start_year=2008)),
    "at_cpl_cross": plan(25_000, 6_000_000, 60, 58,
                         {"dateOfBirth": "1985-05-01", "gender": "male"},
                         pension=pension(2_000_000, tactic="67", mukeret_pct=20, frozen=True),
                         partner={"dateOfBirth": "1991-10-01", "gender": "female"},
                         partner_pension=pension(1_400_000, tactic="60", mukeret_pct=20,
                                                 frozen=True)),
    "at_cpl_plain_old": plan(22_000, 6_500_000, 60, 48,
                             {"dateOfBirth": "1990-03-01", "gender": "male"},
                             partner={"dateOfBirth": "1981-08-01", "gender": "female"},
                             partner_pension=NONE),
    "at_cpl_plain_young": plan(22_000, 6_500_000, 60, 57,
                               {"dateOfBirth": "1981-08-01", "gender": "male"},
                               partner={"dateOfBirth": "1990-03-01", "gender": "female"},
                               partner_pension=NONE),
    "at_cpl_big": plan(140_000, 40_000_000, 80, 55,
                       {"dateOfBirth": "1988-06-01", "gender": "male"},
                       partner={"dateOfBirth": "1988-02-01", "gender": "female"},
                       partner_pension=NONE),
}
