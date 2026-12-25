# Tax is settled once a year (since December 2026)

The reference changed how it taxes. The monthly canary passed on 2026-11-15 and
failed on 2026-12-16 on every plan that sells a portfolio; two chart rows appeared
that no earlier answer carried: income `החזר מס שנתי` (annual tax refund) and
expense `מס - התחשבנות שנתית` (annual tax settlement). It replaces the rule of
notes/11 and the couple stacking of notes/18 §5–6, which described the reference
correctly until then.

Implemented in `backend/services/fire/settlement.py`, booked by `engine.py`.

## The rule

1. **Every sale withholds a flat 25% of its gain, at any age.** Nothing is priced
   on the brackets at the time of the sale any more.
2. **Each January settles the calendar year just ended.** The difference between
   what the year owes and what was withheld (25% on sales, the monthly income tax
   on annuities) is an income or an expense of that January. The year the plan
   ends in is never settled.
3. **What one person owes** on a year with gains `G`:
   - `y` = entitling annuity + taxable severance spread − exemption, the exemption
     being 6,110 for each month past the statutory month, less the severance offset
     of notes/18 §6;
   - `due = max(min(bracket(y + G), bracket(y) + 0.25·G) − 544.5 × months, 0)`,
     where the first option is open only to someone **over 60 in December**. The
     year of the birthday is not split.
4. **`y` may be negative, and stays negative.** The unused exemption runs through
   the lowest bracket as −10%, so where the 25% cap decides it still saves 7,332 a
   year. Looks like an oversight; cloned.
5. **A second surtax**, on top of the brackets' own 50% row: 3% of `y + G` past
   720,000, and 2% more of `G` past 720,000. It is not withheld, so a large plan
   pays a settlement every January rather than getting a refund.
6. **A partial first year** scales brackets, credit and both thresholds by its
   months over twelve.
7. **A couple's gains all belong to one spouse**: the one with the larger entitling
   annuity in December. With none on either side, the main person — or an older
   partner, until the main person is over 60. One 720,000 threshold, not two.

## The runs that say so

| clause | run | reading |
|---|---|---|
| December age, no split | `at_mid_birthday` | July birthday; 60 and 67 both settle by the December age, the exemption by months |
| surtax 3% + 2% | `at_big_gains` | over a million of gains a year from 50 to 81 |
| negative `y` | `at_big_gains` | exactly 7,332 a year less from 68 |
| one surtax base | `at_big_pension` | annuity and gains share the 3% base |
| severance is income | `at_severance` | leaving the taxable spread out misses the first retired years |
| one spouse, by annuity | `at_cpl_older`, `at_cpl_younger` | stacking on both annuities (the old rule) fails both |
| annuity read in December | `at_cpl_cross` | the 2052 gains move to the main person, whose larger annuity began that June; the year's total says the partner |
| no annuity | `at_cpl_plain_old`, `at_cpl_plain_young` | partner nine years older, then younger |
| one threshold a couple | `at_cpl_big` | |

All ten match in every month of every chart, worst 6.45 on tens of millions.

## A gap of ours it exposed

The couple bridge (notes/18 §6) taxes the annuity claimed at 60 net of the 6,110
exemption once its owner is past the statutory age. We taxed it in full. It closed
`cx1_035` (0.018% before).

## Checked against runs that did not suggest it

- The 20 charted canary answers of 2026-12-16 all match (worst 39.8, 0.0003% of
  peak net worth), solver month included.
- 21 random households asked again afterwards, none used in finding the rule, all
  match (worst `cx1_000`, 0.0095%), solver month included.

## The corpus

2,100-odd fixtures were answered under the old rule. They still pin everything tax
does not reach, so they stay, compared **up to the first month the two rules part**:
the first January that settles anything, or the first sale taxed past 60
(`parity.comparable_months`). The 41 re-asked fixtures were overwritten with their
December answers; the September ones are in git history. Checks that need a whole
run under one rule — the drawdown plan, the shortfall slice, the goal checklist, the
solver's month on "retire ASAP" — run on the December answers only
(`settled_yearly` in the index).

`sol_improve_cash` is still refused by the site, as before.

## Presentation

A January refund often covers the month's spending, which ends one drawdown stretch
and starts another: the reference lists `pf_american`'s five portfolios as 91 rows.
`withdrawal_plan()` reproduces that and is tested on it; the page calls it with
`fold_refunds=True`, which reads through the refunds and gives five.
