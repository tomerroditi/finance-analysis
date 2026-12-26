---
paths:
  - "backend/services/analysis/**/*.py"
  - "backend/services/transaction_views.py"
  - "backend/services/investments/**/*.py"
  - "backend/services/bank_balance_service.py"
  - "backend/services/cash_balance_service.py"
  - "backend/routes/analytics.py"
  - "backend/routes/investments.py"
---
# KPI Calculations - Financial Analysis Logic

How we calculate financial KPIs across the dashboard. Every analytics method must follow these rules.

**Where the rules live:** `backend/services/transaction_views.py`. Ask
`TransactionViews(db)` for the **bank view** (what the accounts did — card
statements as one bank debit) or the **spending view** (purchases one by one,
the `Credit Cards` bill left out); each comes classified into income /
expenses / investments, refund-netted, with insurance and prior-wealth rows
left out. Don't re-filter `repo.get_table()` by category or source in a new
method — a second copy of these rules is how the cards drifted apart. Terms:
`CONTEXT.md`. A refund is netted only against a purchase the view keeps: a
card purchase refunded to the bank stays money back on the bank view, where
the statement that paid it is counted in full. `Ignore` (a transfer between
the household's own accounts) is in neither view.

## Core Concepts

### Transaction Amount Convention
- **Negative = money out** (expenses, deposits into investments, CC bill payments)
- **Positive = money in** (salary, refunds, withdrawals from investments, loan receipts)

### Data Sources (Transaction Tables)

| Source | `source` column value | Contains |
|--------|----------------------|----------|
| Bank transactions | `bank_transactions` | Direct debits, deposits, CC bill payments, transfers |
| Credit card transactions | `credit_card_transactions` | Itemized CC purchases |
| Cash transactions | `cash_transactions` | Manual cash entries |
| Manual investments | `manual_investment_transactions` | Deposits/withdrawals to investment accounts |

### Category Classification

| Group | Categories | Role in KPIs |
|-------|-----------|--------------|
| **Income** | Salary, Other Income | Counted as income (positive amounts) |
| **Liabilities** | Liabilities | Positive = loan receipt (income), Negative = debt payment (expense) |
| **Non-Expense** | Salary, Other Income, Investments, Liabilities | Base exclusion set via constants: `INVESTMENTS_CATEGORY`, `LIABILITIES_CATEGORY`, and `IncomeCategories` enum (but negative Liabilities override — see below) |
| **Credit Cards** | Credit Cards | Bank-side CC bill payments — excluded from most KPIs (see CC Deduplication) |
| **Expense** | Everything else (Food, Transport, etc.) | Standard expense categories |

### Income Mask (used across methods)
A transaction is **income** if:
- Category is in `IncomeCategories` (Salary, Other Income), OR
- Category is `Liabilities` AND amount > 0 (loan receipt)

A transaction is an **expense** if:
- NOT matching the income mask, AND NOT in the non-expense categories (`INVESTMENTS_CATEGORY`, `LIABILITIES_CATEGORY`, or `IncomeCategories`), OR
- Category is `Liabilities` AND amount < 0 (debt payment — overrides non-expense category exclusion)

This ensures debt payments are counted as real money outflows in income/expense calculations.

## Credit Card Deduplication

This is the most critical pattern. Two overlapping data sources exist for credit card spending:

1. **CC bill payment** — A single bank transaction (source: `bank_transactions`, category: `Credit Cards`) representing the monthly consolidated CC bill debit.
2. **Itemized CC purchases** — Individual transactions (source: `credit_card_transactions`, various categories like Food, Transport) representing what was actually bought.

**These overlap.** A 1000 ILS CC bill is one bank transaction AND ~N itemized CC transactions totaling ~1000 ILS. Including both double-counts the spending.

### The CC Gap
The amounts don't always match exactly. The **CC gap** is:
```
cc_gap = abs(sum(bank CC bill payments)) - abs(sum(itemized CC transactions))
```
Causes: timing differences, pending transactions, fees, foreign currency rounding.

### Deduplication Rules by Method

| Method | Strategy | How |
|--------|----------|-----|
| `get_overview()` | Bank view | `views.bank(exclude_pending_refunds=False).totals()` |
| `get_net_balance_over_time()` | Keep bank view, drop CC items | `exclude_services=["credit_card_transactions"]` |
| `get_net_worth_over_time()` | Keep bank view, drop CC items | `exclude_services=["credit_card_transactions"]` |
| `get_income_by_source[_over_time]()` | Bank view | `views.bank().income` |
| `get_expenses_by_category()` | Uses itemized CC view | Filter out non-expense categories (`INVESTMENTS_CATEGORY`, `LIABILITIES_CATEGORY`, `IncomeCategories`, `CREDIT_CARDS`) |

**Rule of thumb:**
- For **aggregate totals** (income, expenses, balances): use bank transactions only, exclude CC source.
- For **category breakdowns** (pie charts, per-category): use itemized CC transactions, exclude the "Credit Cards" bank category.
- For **anything the user can filter by category**: itemized, always — see below.

### A filterable total cannot use the bank view

The bank view's unit is a *bill*, and a bill's category is `Credit Cards`. So
no category-level filter can see inside it: a "hide project spend" switch over
a bill-based series silently hides only the project spend that was paid
straight from the bank, and keeps every shekel of it that went on a card. On
the demo database that is 65,000 of 135,894 — the switch looks like it works,
and is wrong by more than half.

This is why **the Income & Expenses card reads the itemized series for every
one of its views**, against the aggregate rule above. It is the one surface
that offers per-category switches over a total, so it is the one place the
bank view cannot be used. The balance-type series (`get_net_balance_over_time`,
`get_net_worth_over_time`) keep the bank view: they carry no category filter,
and they must agree with what the account actually did.

## The Income & Expenses card: one number, summed three ways

The card shows a total (the Totals ledger), an average (the KPI cards) and a
composition (the two breakdown tabs) of the same money. They therefore read
**one series**, filtered one way:

- `get_income_by_source_over_time()` and `get_expenses_by_category_over_time()`
  are the only two endpoints it calls. The ledger rows are those two summed
  per month (`toLedger` in `incomeExpensesScope.ts`), and every KPI folds
  those ledger rows. Nothing in the card can disagree with anything else,
  because there is only one number.
- The third KPI card, **Net**, folds `income - |expenses|` per period — the
  Totals ledger's own Net column — through the same averages (3/6/12 months),
  yearly totals and all-scope per-month figure as the other two.
- **The KPI cards carry no trend chip.** One used to compare the headline to
  the 12-month average; it named neither the window nor the basis (a phone has
  no hover for the title), so a net's "↓ 22K ₪" read as a second net figure,
  and one windfall month in the average turned an ordinary quarter into a
  collapse. The windows under the headline are the comparison.
- Two switches move all of it at once: **projects** (`exclude_projects`) and
  **loans** (`exclude_liabilities`, which drops loan payments from the expense
  side *and* loan receipts from the income side — dropping only the payments
  would report the household as having saved the whole loan). The switch moves
  a loan's *flows*, which is all this card holds; what a loan costs and what is
  left on it belong to the Liabilities page, which derives them from the loan's
  own terms (`liabilities_service`'s amortisation schedule) rather than from a
  debit.
- **Refunds are one three-way select** (`refunds=` on both breakdown
  endpoints, `RefundMode` in `backend/constants/refunds.py`), and it opens on
  `linked`: a refund linked to its purchase in the app cancels that purchase in
  the purchase's month. `none` counts each side in its own month (the view's
  `net_refunds=False`); `pending` also takes off what a purchase still awaits
  back. Only in-app links and expectations are acted on — a positive row in an
  expense category that no link names is money back in the month it arrived,
  under every option. The endpoints default to `pending` for other callers
  (the insights strip); the card always sends its choice.
- **Every chip is an exclusion, and every one starts off.** The card opens on everything the household actually did, and
  each chip takes something out of that; they share one accent colour, so
  nothing coloured means nothing is being left out. A chip phrased the other
  way round ("include projects") sat in the same grey as its neighbours while
  meaning the opposite of them, which is unreadable in a row of three.
- Switching *both* the projects and loans chips on gives the envelope view,
  where loan principal is a transfer into net worth rather than spending, and
  the card's expense figure then equals `get_monthly_expenses()` to the
  shekel — what the Budget page shows. That equality is pinned by
  `TestExpenseBreakdownFilters::test_both_filters_on_reproduces_the_budget_views_expense_figure`.

It used to read three endpoints with three definitions of "expenses" — a
budget-filtered KPI, a bank-bill ledger and a raw itemized breakdown — which
put three different all-time totals (541,862 / 778,932 / 838,185 on demo data)
on one screen the moment the card grew an all-time scope. Monthly rows had
hidden the same disagreement all along: the ledger billed a purchase to the
month its *card statement* was paid, while the breakdown billed it to the
month it was bought.

**Two bases, one Settings toggle.** Both series take `basis`
(`backend/services/cash_flow_basis.py`). `net_cost` (default) is everything
above: purchases on the day made, refunds as the refund select says.
`cash_flow` re-dates card rows to the day the card charged the bank
(`billing_date`; old rows are estimated per card from `card_billing.BillingSchedule` — the card's billing day nearest that month, pushed past weekends and Israeli holidays), drops a
charge still to come, and moves every refund (a positive row in a spending
category, card ones included) out of the expense breakdown and into income as
a `Refunds` source, at full price on both sides (`TransactionViews.cash_flow`); the projects chip then drops
a project's refunds from income too (`exclude_projects` on the income
endpoint). Neither basis ever counts the bank-side bill. The card hides the
refund select on cash flow — every refund is income where it landed, so there is
nothing to choose. The Data Sources page shows each card's billing day, next bill
and paying account from the same schedule (`GET /card-billing/`). A card the user
marked canceled (`canceled_cards`, `PUT /card-billing/canceled`, the account's "…"
menu) leaves that list, and the same menu restores it. The mark is never detected,
and it is display only: the card's transactions and every figure stay as they are.

**Which bank charge paid a purchase** is stored on the card row
(`credit_card_transactions.paid_by_bank_id`, a `bank_transactions.unique_id`;
`CardBillLinkingService`, matching in `card_bill_links.py`). The rows linked to
one bank row add up to it to the agora, always: a near miss, or a second possible
answer, stays `NULL`. Every bank or card sync and every file import links rows
whose card reported a `billing_date`; older rows were matched once, by cycle
(`link_past_card_bills` in `data_fixes.py`, at most two purchases moved across a
cutoff). Each run first drops any set that stopped adding up. Nothing reads the
link yet: the cash-flow basis still dates by `billing_date` or the estimate.
Don't loosen the match to raise coverage: rules allowing a conversion fee or any
number of combined rows also "matched" a fifth of random amounts.

**A category can come out negative.** An unmatched refund nets against the
category it lands in, so a month can end in credit. Anything that draws a
category (a bar segment, a pie slice) skips those; anything that totals a
month must keep them, or the refund vanishes from the month it belongs to.
A breakdown bar measures each slice's share against the *drawn* (gross)
spend, not the net total, and names the credit under the month's total
(`splitPeriod` in `incomeExpensesScope.ts`): shares against the net total
summed past 100% (a loan read "101%" of its month) with nothing on screen
saying why.

## The "This Month" forecast: due money, not average money

`get_cash_flow_forecast` projects the running month. Two rules keep it honest.

**Income is what recurring streams still owe.** `RecurringService.get_income_due_remaining`
runs the cadence detector over income rows and reports what has not yet landed
this month; the forecast adds exactly that to what is already banked:

```
expected_income = actual_income + recurring_income_due
```

There is no averaging in that line, and that is the point. An averaged
baseline carries a windfall for as many months as the window is long — one
wedding, one inheritance, one sold car, and the card promises six figures of
savings on a five-figure salary. The median-of-6-complete-months fallback runs
**only** when no income stream is detected at all; `income_basis` reports which
was used.

**Expenses are measured on one basis, and only over unobserved days.**

| figure | basis |
|---|---|
| `actual_expenses`, `avg_monthly_expenses`, `expected_expenses`, `safe_to_spend` | itemized, CC-deduped, project-excluded — the Budget page's figure |
| `current_bank_balance`, `projected_end_balance`, `daily` | the bank account's own view, where a card statement is one debit |

Mixing them reported last month's card bill as this month's spending. Keep
each column in its own basis.

**The trajectory is anchored on the balance, not on income and expenses.**
`daily` starts from `current_bank_balance` less every *bank* row of the month,
so today's point is the balance and the last one is `projected_end_balance`.
The opening point must come from the same rows the days add back: it used to be
derived from income less expenses, which leave out investment deposits and
`Ignore` transfers, and the line ended off by exactly those. Cash and manual
investment rows never touch the account and are in neither.

Confirmed recurring charges come **out** of the daily trend
(`avg_monthly_expenses - committed_monthly`) and are added back at their due
dates as `committed_remaining` — a bill lands once, on its day, not smeared
across the month on top of itself.

### Staleness is per account, not per household

The trend projection spans the days each account has not reported, not the days
left on the calendar. Accounts are scraped on their own schedule, so a card
current to the 23rd beside a bank current to the 5th is **two different holes**
in the month.

`RunningMonth.read` (`backend/services/running_month.py`) reads
`ScrapingHistoryService.get_last_scrape_dates()` and
keys it by `(provider, account_name)` — the pair the scraper writes into both
the credential row and every transaction it produces, so the join is exact.
`RunningMonth.project` then splits the household baseline by each account's
share of the last 6 complete months and projects each slice over its own
unsynced days. Shares sum to 1, so equal freshness collapses back exactly to
`baseline / days_in_month * unobserved_days`.

**Read the edge from the scrape trail, never from the last transaction.** A
household that simply did not spend for three days leaves exactly the same gap
at the end of the ledger as an account that stopped syncing three days ago, and
only one of those is missing data.

Exclusions, matching the budget's freshness badge (`useBudgetFreshness`):

| case | treatment | why |
|---|---|---|
| insurance | excluded | scraped, but produces no budget transactions |
| never synced | skipped | contributed nothing to the trend baseline either, so counting it would project spending no month ever contained |
| no credential (cash, manual) | current | the user types it in; it cannot be behind |
| nothing scrapable at all | no staleness | edge is today |

`observed_through` in the response is the weakest link across all of them — it
drives the card's "data through" caption and the cutoff for which committed
charges are still due, not the projection itself.

**One still-due window for every surface.** A confirmed charge or an income
stream is still owed when `observed_through <= expected <= month_end`
(`running_month.still_due`, both ends inclusive; `today` when nothing is
scraped). The forecast's `committed_remaining`, the budget Overview's
`charges_due` and `get_income_due_remaining` all read it, so on a week-old
scrape the two cards hold back the same bills. A sighted charge has already
rolled its next expected date forward, so any date in the window is unseen —
including one before today on a stale sync. Every median baseline ("typical
month") is `running_month.typical`: the median of the last `TREND_MONTHS` (6)
complete months; the retirement plan reads 12 for spending. That includes
the forecast's `avg_monthly_expenses` (and so every insight floor scaled by
it); it used to be a zero-filled 3-month mean, which one lumpy month moved by a third of its size.
`get_monthly_expenses` still returns `avg_3/6/12_months` for its route.

**Do not collapse this back to one household-wide window.** The intermediate
version did, and corrected for the skew by subtracting what the fresher
accounts had already reported inside the shared window — which let one big card
purchase swallow the whole month's expectation, including the stale bank's
direct debits that nothing had reported at all. Pinned by
`test_a_fresh_account_s_spending_does_not_cancel_a_stale_one_s_gap`.

## Budget figures: one claim ledger

Every budget number — the Monthly, Yearly and Project tabs, the trend, the
Overview and the large-charge insight — is a sum over one frame,
`BudgetService.get_claims()` (`backend/services/budget/ledger.py`). Each expense
row gets:

- **One budget month** (`budget_year` / `budget_month`): its
  `budget_month_overrides` row, else its date — for every pool, yearly
  included, so a purchase moved into January counts in January's year.
- **One owner** (`claim_kind` / `claim_rule_id`): a project category first
  (whatever the tag), then a yearly rule of the budget year, then a monthly
  rule of the budget month, else `other`. Within a kind the most specific rule
  claims first — fewer tags beat more, all-tags takes the leftovers. Total
  Budget never claims; it caps the monthly pool (`monthly` + `other`).

Consequences the views rely on:

| Rule | Why |
|------|-----|
| Pools are disjoint and sum to everything spent | `other` belongs to the monthly pool even in a month with no rules, so `total_out` never drops unbudgeted spend |
| Amounts are net, lists are gross | Pools net matched refunds and the still-expected part of open pending refunds; `ledger.transaction_records` restores gross amounts for the rows shown under them |
| A split parent never sits beside its slices | The ledger is built from the split-merged frame |
| The Overview never writes | It reads `effective_total_budget` — what auto-fill *would* copy into an empty current/future month — instead of calling `get_monthly_analysis`, which persists the copy |

Add a new budget figure by filtering the ledger (`in_budget_month`, `of_kind`,
`of_rule`, `spent`), never by re-matching rules against transactions — a second
matcher is how the Overview and the tabs used to disagree.

## Prior Wealth

Prior wealth represents money that existed **before the system started tracking transactions**. Without it, cumulative balance charts would start at zero instead of the user's actual starting balance.

### Three Sources of Prior Wealth

| Source | Stored In | Calculation | When Set |
|--------|-----------|-------------|----------|
| **Bank prior wealth** | `bank_balances.prior_wealth_amount` | `balance - sum(all bank txns for account)` | Re-derived on every scrape from the balance the bank reports (`BankBalanceService.apply_scraped_balance`; the sum of the credential's checking accounts, savings deposits excluded), or when the user enters one by hand. Banks reporting none (Union, Yahav) keep the stored prior wealth and re-add transactions. The gap the bank's figure closed is kept as `last_drift` and shown on the account card — a non-zero drift means a transaction is missing, duplicated or mis-dated |
| **Investment prior wealth** | `investments.prior_wealth_amount` | `-(sum of manual_investment_transactions)` | Auto-recalculated when manually inserted investment transactions change, and when the investment is created — its transactions may predate it |
| **Cash prior wealth** | `cash_balances.prior_wealth_amount` | Calculated when user enters current balance via API (`POST /api/cash-balances`). Auto-recalculates after transaction changes via service integration. |

### Why Investment Prior Wealth Lives in Bank Balance

Manual investment transactions (deposits/withdrawals) are not linked to a specific bank account. But the money **did** flow from/to some bank or cash account. When calculating net worth over time:

- `bank_balance = (bank_prior_wealth + investment_prior_wealth) + cumulative(non-CC transactions)`
- `investment_value = -cumulative(investment transactions to date)`

This works because investment deposits (-1000) reduce `bank_balance` through the transaction sum, while simultaneously increasing `investment_value`. Net worth stays consistent:
```
net_worth = bank_balance + investment_value
         = (all_prior_wealth + bank_txns_including_inv_movements) + (-inv_txns)
```

The anchor point (1 month before earliest data) shows all prior wealth as `bank_balance` with `investment_value = 0`, representing the state before any tracked transactions.

### Prior Wealth in the Overview

The overview reads `AnalysisService.get_total_prior_wealth()`: bank + investment + cash prior wealth, plus the bank and cash rows tagged `Prior Wealth` (`TransactionViews.tagged_prior_wealth`). The tagged rows are added back because the stored bank and cash figures are derived net of every transaction in the account, those rows included, and no view counts them as income.

- **Overview `total_income`**: transaction income + total prior wealth. Represents "total resources available" (starting capital + earned income).

### Cash Prior Wealth Calculation

Cash balance tracking uses a dedicated `cash_balances` table with per-envelope balance and prior wealth records:

**Formula:**
```
prior_wealth = user_entered_balance - sum(all cash transactions for account_name)
current_balance = prior_wealth + sum(all cash transactions for account_name to date)
```

**Triggers:**
- **Prior wealth recalculates ONLY when:** User manually calls `POST /api/cash-balances` to enter new balance
- **Current balance auto-updates WHEN:** Cash transaction is created, updated, or deleted

**Envelopes:**
- Multiple cash envelopes supported, identified by `account_name` field
- Each envelope has independent prior wealth and balance
- Total cash prior wealth sums across all envelopes

### Overview Accounting Identity

The dashboard targets: `Total Income ≈ Total Expenses + Total Bank Balance + Total Investments`

Both the overview KPI and the net worth chart calculate investment value the same way: `-sum(all investment transactions)`. This is the total money directed to investments, not reflecting investment profits (that's what the investments page is for). Since `investment_prior_wealth = -sum(all inv txns)`, the prior wealth on the income side and the investment total on the holdings side cancel, keeping the identity balanced.

Known structural residual: **net cash position** from cash transactions. Cash income/expenses are in Total Income/Expenses, but there is no "cash balance" KPI on the right side.

## KPI Method Reference

### `get_overview()`
- **Purpose:** Dashboard stat cards (Total Income, Total Expenses, Total Bank Balance, Total Investments)
- **Basis:** the bank view with pending refunds kept (a purchase awaiting its refund did leave the account)
- **Expenses:** Excludes non-expense categories, but negative Liabilities (debt payments) are included as expenses
- **Prior wealth:** `get_total_prior_wealth()` (all investments, open + closed) added to income
- **Investments:** Transaction-based total: `-sum(all investment transactions)` — money directed to investments, not reflecting profit/loss
- **Bank balance:** Displayed from `bankBalancesApi` (frontend), not computed in overview API
- **Formula:** `net_balance_change = income (+ prior_wealth) - expenses`

### `get_income_expenses_over_time()`
- **Purpose:** Monthly income vs expenses bar chart
- **Basis:** the bank view
- **Expenses:** Includes negative Liabilities (debt payments) as expenses
- **Prior wealth:** Not included (monthly view shows transaction-based activity only)

### `get_net_balance_over_time()`
- **Purpose:** Cumulative balance trend line
- **CC handling:** `exclude_services=["credit_card_transactions"]`
- **Prior wealth:** Not included — starts cumulative from 0
- **Formula:** `cumulative_balance[month] = sum(all non-CC txn amounts up to month)`

### `get_expenses_by_category()`
- **Purpose:** Expense pie chart with category breakdown
- **CC handling:** Excludes non-expense categories and `Credit Cards`. Uses itemized CC purchases for category-level detail.
- **Output:** Splits into `expenses` (net negative categories) and `refunds` (net positive categories)

### `get_net_worth_over_time()`
- **Purpose:** Net worth trend with bank balance, investment value, and cash lines
- **CC handling:** `exclude_services=["credit_card_transactions"]`
- **Cash isolation:** Cash transactions are split out of the bank-side cumulative — `bank_balance` is reconstructed from bank + manual-investment transactions only. Cash sits exclusively in the `cash` line. (Before this split, cash spending leaked into `bank_balance` and net worth missed the cash entirely.)
- **Prior wealth:** Bank/investment prior wealth seeds `bank_balance`; investment movements shift value between the bank and investment lines via the inv_prior offset. Cash prior wealth seeds `cash`.
- **Investments:** snapshot-resolved per investment per month-end via `InvestmentsService.get_total_values_at_dates` (snapshot-first, transaction-based fallback when no snapshot exists). Closed investments contribute 0 from their derived closing date on, and their historical pre-close value before. Market gains/losses recorded as snapshots flow through into both `investment_value` and `net_worth`. **This includes scraped Keren Hishtalmut policies** — `InsuranceSyncMixin` auto-creates a `type='hishtalmut'` investment with scraped snapshots per policy, so scraped KH is part of `investment_value`/`net_worth` even though the analysis layer never reads `insurance_accounts` directly.
- **Formula:** `net_worth = bank_balance + investment_value + cash` for each month. See "Why Investment Prior Wealth Lives in Bank Balance" above for the bank↔investment offset.

### `get_income_by_source_over_time()`
- **Purpose:** Stacked bar chart of income broken down by source
- **CC handling:** Excludes CC source
- **Prior wealth:** Excludes transactions tagged "Prior Wealth" (one-time entries, not recurring income)

## Investment KPIs

### Transaction Sign Convention for Investments
- **Deposit (money into investment):** Negative amount (money leaving bank)
- **Withdrawal (money from investment):** Positive amount (money returning to bank)
- **Balance (transaction-based):** `-(sum of all transactions)` — depositing -1000 gives balance +1000

### Balance Snapshots

Balance snapshots (`investment_balance_snapshots` table) store timestamped market-value observations per investment. They replace the transaction-based balance calculation up to the snapshot date, and transactions after the snapshot are then applied on top of it.

**Resolution order for `current_balance`:**
1. Latest snapshot on or before today → snapshot balance **plus the transactions recorded after that snapshot** (a deposit made after a valuation still moves the balance)
2. No snapshots → fall back to `-(sum of all transactions)`

**Balance history chart (`calculate_balance_over_time`):**
- When snapshots exist: linear interpolation between snapshot points
- For dates before the first snapshot: transaction-based calculation
- For dates after the last snapshot: last snapshot value carried forward over the transactions between it and the date
- When no snapshots: daily transaction-based cumulative balance

**Snapshot sources:**
- `manual` — user-entered via UI, or any snapshot the user edited: an edit makes the row theirs, so the next recalculation or sync leaves it alone
- `calculated` — auto-generated for fixed-rate investments (daily compounding)
- `scraped` — reserved for future scraping integration
- `closed` — never stored: the derived closing zero `get_balance_snapshots` appends for a closed investment (`id: null`, read-only in the UI)

**Fixed-rate auto-calculation:** For investments with `interest_rate_type = "fixed"`, the system generates monthly snapshots using daily compounding: `daily_rate = (1 + annual_rate)^(1/365) - 1`. Manual/scraped snapshots are never overwritten. A run replaces the previous one in a single commit (`InvestmentSnapshotsRepository.replace_snapshots_from_source`).

**Closing an investment:** stores nothing but the flag and `closed_date` (user-selectable, editable later via `InvestmentUpdate`). The zero is derived on every read by `ValuationTimeline` (`backend/services/investments/timeline.py`), the one valuation path every reader shares: it sits on the **last transaction date** (the closure date when there are none), pushed forward to the newest snapshot if one is later, and replaces any snapshot on that date. Reopening removes it, because nothing was written.

**The closing zero follows later transactions — for free.** Snapshots are carried forward over the transactions after them, so a zero stored on a fixed date let a withdrawal dated past it (a sale's settlement, a re-dated scraped row, a row tagged onto the fund after it closed) value the closed fund below zero, and every write path had to realign it. Because the zero is now computed from the transactions themselves, it always sits on the last one; no write path calls anything. Migration `b2d4f6a8c0e1` deleted the stored `closed` rows the old scheme wrote.

**A sync closes an emptied study fund, and only ever undoes its own closing.** `InsuranceSyncMixin._follow_policy_balance` closes the investment when the clearing house explicitly reports the policy inactive and empty, dated by the first zero of the run its snapshots end on, so a fund already at zero but still open closes on its next sync with the right date. `investments.sync_closure` tells the closures apart: `closed` (the sync did it; a later report with money reopens it), `declined` (the user reopened it by hand; repeats of the empty report leave it open until the policy holds money again), `NULL` (everything else, a closure by hand included, which no sync touches). It writes no closing snapshot: the zero on the report's date is the provider's own balance, and the derived zero lands on the same date.

### Key Metrics (`calculate_profit_loss`)
```
total_deposits    = abs(sum of negative amounts)
total_withdrawals = sum of positive amounts
net_invested      = total_deposits - total_withdrawals
current_balance   = (snapshot_balance - sum(amounts after snapshot)) OR -(sum of all amounts)  [0 if closed]
profit_loss       = current_balance - net_invested  [withdrawals - deposits if closed]
roi               = (final_value / total_deposits - 1) * 100
cagr              = ((final_value / total_deposits) ^ (1 / years) - 1) * 100  [None if held under 365 days]
```

Where `final_value = current_balance + total_withdrawals` (open) or `total_withdrawals` (closed).

A return is annualised only once it was earned over a full year
(`MIN_CAGR_DAYS`), as performance-reporting standards have it: compounding a
few weeks' gain over a year gives a figure nobody earned, and it once ran to
twenty-odd digits. Render `None` as "—", never as 0%.

## Loan payments

A loan's payments are its tagged transactions plus the ones the user **recorded** (`liability_transactions`): added by hand, or filled in from the plan (`LiabilitiesService.add_payments`, one all-or-nothing write; `analysis.missing_payments` is what the fill offers, nothing once the loan is paid off).

- **A recorded payment is a record on the loan only.** Nothing outside `LiabilitiesService` reads the table: no balance, budget, spending, income, forecast, debt-payments chart or net-worth asset. The retirement plan carries the loan's remaining balance, so that follows.
- **Never counted twice.** `backend/services/liability_payments.py` pairs dates one to one, nearest first, when they are at most 15 days apart or in the same month. A scheduled payment is missing when nothing pairs with it. A recorded payment gives way when a real one pairs with it: whatever the real amount when it stands for a scheduled payment (`payment_number` >= 1), only within 10% when it is on top of the plan (`payment_number` 0). It stays stored as `superseded`, and counts again if the real one is untagged.
- **A payment added by hand takes the unpaid scheduled payment near its date**, else it is on top of the plan; a changed date is matched afresh.
- **Recorded payments can pay a loan off by themselves**, like tagged ones: the user confirmed each, and the state is derived, so removing one reopens it. A loan with a provider-reported balance never closes this way.

## Resolved Misalignments

All previously identified code misalignments have been fixed:
- `get_expenses_by_category()` now excludes `Credit Cards` category alongside other non-expense categories
- Overview and net worth chart both use transaction-based investment totals (`-sum(all inv txns)`), not portfolio value
- `Ignore` is left out of both views; the bank view used to count it as an expense (the complement rule), which booked a one-sided transfer as spending
- `"Salay"` typo in `PROTECTED_CATEGORIES` corrected to `"Salary"`
- `NonExpensesCategories` enum removed; non-expense categories now built from individual constants (`INVESTMENTS_CATEGORY`, `LIABILITIES_CATEGORY`) and `IncomeCategories` enum
