# Finance Analysis Dashboard

Personal finance tracking system for Israeli financial institutions. FastAPI backend + React 19 frontend.

## Commands

```bash
# Backend
poetry run uvicorn backend.main:app --reload          # Dev server (port 8000)
poetry run pytest                                      # All tests
poetry run pytest tests/backend/unit/                  # Unit tests only
poetry run pytest -k "test_budget"                     # By keyword
poetry run pytest <path> --no-cov                     # Targeted run (repo's 40% coverage gate fails small runs without --no-cov)
poetry run pytest <path> --no-cov -n0                 # Serial run (pytest-xdist parallelism is on by default; -n0 for pdb/print debugging)
poetry run ruff check backend --fix && poetry run ruff format backend  # Lint + format (config in pyproject.toml; guarded by tests/backend/unit/test_code_quality.py)

# Frontend (from frontend/)
npm run dev                                            # Dev server (port 5173)
npm run build                                          # Production build
npm run lint                                           # ESLint

# Both servers
./start.sh                                             # Dev: backend + frontend together (auto-bootstraps venv; BACKEND_PORT / FRONTEND_PORT env to override ports)
./start.sh prod                                        # Prod on :8080: build frontend, serve everything from backend, share it on the tailnet via `tailscale serve`, auto-pull + redeploy new commits (`PROD_AUTO_PULL=0` opts out) (.claude/scripts/prod_server.py)
python .claude/scripts/with_server.py -- <command>     # Start both, run command, tear down

# Scaffolding
python .claude/scripts/scaffold_feature.py <name>      # Generate route/service/repo boilerplate

# Scraper
python -m scraper --list                               # List all providers
python -m scraper <provider> --show-browser             # Run scraper with visible browser
```

## Environment Setup (New Clone / Worktree)

`npm run backend` auto-bootstraps the Python venv via `.claude/scripts/bootstrap_venv.sh` if `.venv/` is missing — the first backend start in a fresh worktree takes ~90s, subsequent starts are instant. The script also **re-syncs deps when `poetry.lock` changes**: it stamps the lock's SHA-256 in `.venv/.deps-lock-hash` after each install and runs `poetry install` on the next start if the hash differs (a `git pull` / branch switch / merge that adds a package). The warm-start check is just a single file hash, so up-to-date starts stay instant. This closes the gap where a presence-only check (`.venv/bin/uvicorn` exists) let a venv run with stale deps and crash on a missing import. Frontend deps still install manually:

```bash
cd frontend && npm install
```

**Windows:** `start.sh` and the bootstrap script run under Git Bash and use `.venv/Scripts/` (falling back to the `py -3.12` launcher for venv creation). `npm run backend` does not work there — npm runs scripts through cmd.exe — so use `./start.sh` or the VS Code tasks. Full Windows + macOS setup: `docs/development-setup.md`.

To bootstrap the backend explicitly (without starting it), run the script directly:

```bash
./.claude/scripts/bootstrap_venv.sh
```

Manual equivalent if you'd rather see each step:

```bash
python3.12 -m venv .venv && source .venv/bin/activate && pip install poetry && poetry install --no-root
```

**Why the auto-bootstrap exists:** Git worktrees only contain source files — they don't inherit the parent's `.venv/`, and a missing venv would otherwise break `npm run backend` / `./start.sh` with a cryptic "`.venv/bin/uvicorn`: No such file or directory". The bootstrap script is idempotent (exits silently when `.venv/bin/uvicorn` already exists), so the hot path stays fast.

To run backend tests in a fresh worktree without the ~90s bootstrap, use the main checkout's venv against the worktree source (from the worktree root): `../../../.venv/bin/python -m pytest <path> --no-cov`

User data lives in `~/.finance-analysis/` (SQLite DB at `data.db`). Auto-created on first run. Credentials and categories live in the DB; passwords are stored in the OS Keyring. Default categories ship bundled in `backend/resources/*.yaml` and are seeded into the DB on first run.

## Architecture

```
Routes (FastAPI) -> Services (Business Logic) -> Repositories (Data Access) -> SQLite
```

- **Backend:** `backend/` — FastAPI, SQLAlchemy ORM, Pandas DataFrames
- **Scraper:** `scraper/` — Pure-Python scraper framework (Playwright + httpx), replaces Node.js
- **Frontend:** `frontend/src/` — React 19, Vite, TanStack Query, Zustand, Tailwind CSS 4
- **Tests:** `tests/backend/unit/` — pytest with test classes, docstrings required
- **Rules:** `.claude/rules/` — detailed architecture docs covering services, repos, scraper, frontend (i18n, responsive, PWA/offline cache), testing, savings-goal allocation (`savings_goals.md`). Each has `paths:` frontmatter and loads automatically when you open a file it covers; `general.md` is always on and indexes the rest
- **Skills:** `.claude/skills/` — `scraper-development` (build a new provider), `demo-data-generation` (regenerate the demo DB), `israeli-salary-knowledge` (payroll/pension/KH reference), `sync-upstream-scraper` (port upstream scraper changes; user-invoked only)
- **Data Flow:** `frontend/src/components/dataflow/` — comprehensive map of all features and how data flows through the system (sources → ingestion → processing → storage → management → analytics → frontend). `dataFlowContent.en.ts` carries the prose and is the file to read for a quick overview of the entire application; `dataFlowData.ts` holds only the structure (which nodes exist, what connects to what) and `dataFlowContent.he.ts` mirrors the English. Adding a node means touching all three — `dataFlowContent.test.ts` fails if they drift, because nothing at runtime does (a node missing from a locale silently renders its raw id).

## Key Conventions

- **Transaction amounts:** negative = expense, positive = income or refund
- **Non-expense categories:** Ignore, Salary, Other Income, Investments, Liabilities
- **Service names:** frontend/API use plural (`banks`, `credit_cards`, `cash`, `manual_investments`) — the `Services` enum in `backend/constants/providers.py` is canonical; table names may differ (`credit_card_transactions` table vs `credit_cards` service)
- **Tags stored in budgets:** semicolon-separated (`"tag1;tag2;tag3"`)
- **Budget kinds:** three kinds — monthly, yearly, project — discriminated by `budget_rules.period_type` (explicit column, not inferred from nulls). Every rule write goes through one store, `backend/services/budget/rules.py` (`BudgetRuleStore`, `self.rules` on every budget service): `create`/`update`/`delete` validate by the rule's own kind (`rule_error`), so a project id sent to the shared `PUT /budget/rules/{id}` gets project checks and a yearly id yearly ones, and `insert` (copies, auto-minted project tags) writes unvalidated but always with an explicit kind — `BudgetRepository.add` has no `period_type` default. Yearly rules are per-year category/tag envelopes, mutually exclusive with monthly rules on the same (category, tag) within a year. Demo DB backfills `period_type` in `backend/demo_setup.py`.
- **`/budget/analysis` lists each row once:** the Total Budget entry's `data` is empty whenever another entry exists (every pool row is already under its rule or Other Expenses; a total-only month keeps its rows), and the response carries `uncategorized_count` / `uncategorized_amount`. The Monthly tab's month list is the union (`components/budget/monthTransactions.ts`, which also reads a pre-change cached response), and the Overview reads its monthly attention rows off the analysis instead of `/budget/alerts`.
- **One claim ledger behind every budget figure:** `backend/services/budget/ledger.py` (`BudgetService.get_claims()`) gives every expense row one budget month — its `budget_month_overrides` row, else its date, for *every* pool, yearly included — and exactly one owner: a project category first (whatever the tag), then a yearly rule of that budget year, then a monthly rule of that budget month (most specific rule first: fewer tags beat more, all-tags takes leftovers; Total Budget never claims), else `other`. The Monthly/Yearly/Project tabs, the trend, the Overview and the large-charge insight all aggregate from it, so no two can disagree about where a shekel went. Pool amounts are net of matched refunds and the still-expected part of open pending refunds; the transaction lists under them show gross amounts. `other` is part of the monthly pool even in a month with no rules, so `total_out` is always everything spent. The Overview never writes: it shows `effective_total_budget` — what auto-fill *would* copy into an empty current/future month — without calling `get_monthly_analysis`.
- **Closed projects:** a finished project is *closed*, not deleted — `PUT /budget/projects/{name}/closed` flags every one of its rules (`budget_rules.is_closed`, project rules only; any flagged rule closes the project, so a tag rule minted later can't reopen it). It keeps its rules, its transactions and its own tab, and `GET /budget/projects` still lists it (so its category stays claimed — deleting is what frees a category). What it loses is the Overview: `get_overview` drops it from `long_envelopes`, which is what both the project-envelope list and the needs-attention rows are built from. Its spend still counts in `projects_month_spent` / `total_out` — that money did leave the accounts. `GET /budget/projects/status` pairs every project with its flag in one read.
- **Closed yearly envelopes:** a settled annual commitment is *closed*, not deleted — `PUT /budget/yearly/rules/{id}/closed` flags that one rule (`budget_rules.is_closed`, scoped to `period_type='yearly'` so a monthly/project id is 404 there). It keeps its limit, its spend and its row in the Yearly tab, and it goes on claiming its `(category, tag)` against monthly rules — a closed envelope's spend must never fall back into the monthly pool. What it loses is the Overview (`get_overview` drops it from `long_envelopes`, and with it the needs-attention rows) and its yearly alerts; its spend still counts in `yearly_month_spent` / `total_out`. The year's `summary` keeps closed rules in `total_allocated`/`total_spent` but counts them apart in `closed`, out of `on_track`/`over`/`biggest_overspend`. Carrying rules into the next year always copies them open.
- **Project ↔ monthly/yearly category exclusion:** a category can't be both project-owned and used by a monthly/yearly rule — the new-project category picker (`GET /budget/projects/available`) filters out any category already claimed by a monthly/yearly rule, and monthly/yearly rule creation blocks categories already claimed by a project. Existing overlaps (e.g. from data predating this rule) surface via `GET /budget/category-conflicts` as a chip in the Budget page's `BudgetNoticeLine` — non-blocking, dismissible.
- **Tagging rules:** no priority column — rules run in creation order (`id` ASC), first match wins; overlapping rules that would assign different category/tag pairs are rejected at creation by conflict detection. `apply?overwrite=true` resets every matching transaction (hand-tagged included — the tables don't record who set a tag)
- **Split transactions:** original stays in main table, splits in `split_transactions`, merged in service layer. Every merged split part carries its parent's `parent_unique_id` / `parent_category` / `parent_tag` / `parent_amount`, so the part never loses the tag it came from. The two over-time breakdowns (`/analytics/expenses-by-category-over-time`, `/analytics/income-by-source-over-time`) report per period `split_from: {series: {parent series: amount}}` — the money a split carried onto a series from a parent labelled otherwise. The Income & Expenses card reads it two ways (`splitOrigins.ts`): a tooltip line "split from <parent> · ₪X" by default, and a **"By original tag"** toggle that draws that money back under its parent as a pseudo-series hatched in the split tag's colour (period totals unchanged). The transactions table marks a part with `SplitPartBadge`, which lists the parent and its sibling parts. Display only, one level deep.
- **A linked refund carries its purchase's tag:** `RefundTagAlignmentService` (`backend/services/refund_tag_alignment.py`). `POST /pending-refunds/{id}/link` refuses a refund tagged apart from the purchase unless the caller passes `retag=true` (the link dialog asks first); retagging moves the whole refund when the link covers it, otherwise carves the linked part into a split and pins the link to it (`refund_links.refund_split_id`) — a multi-purchase refund ends up one part per purchase plus a leftover that keeps its own tag. Retagging a purchase (any tag write, tagging rules included) cascades to its linked refunds and the reply counts them in `refunds_retagged`, which the frontend toasts; tagging rules, even with `overwrite`, never touch a linked refund. Re-splitting or reverting a refund unpins its links rather than deleting them. Links made before this rule surface through `GET /pending-refunds/tag-mismatches` as a chip on the Refunds view, fixed by `POST .../tag-mismatches/fix` after a preview
- **Savings goals:** a goal is a **virtual earmark** over money already in the tracked bank and cash accounts — never added to net worth, never invested (goals are **cash earmarks only**; investment goals were removed in `2a03db5febd7`). A goal holds **what you put into it** — dated, signed `savings_goal_entries` ("Add money" / "Take out") — **plus the income its saved-into rule or income links claim, less the spending its spending rule or links pay for** (refunds net; card purchases count). **Free cash** = bank + cash − everything the goals hold. **Nothing moves on its own and nothing restates the past** (since 2026-10, migration `31ce8f3f673d`, which replaced the automatic surplus waterfall and carried its allocations over as `migrated` entries so every goal kept its balance): a goal changes only because you moved money or a transaction tied to it happened. A goal with income of its own may spend ahead of it (`owed`, repaid as the income lands); any other goal pays only with what it holds and the rest of a bill is free cash's for good. Free cash can go **negative** (red, with the shortfall) — the card offers a one-click **"Cover it"** that applies `cover_plan` (lowest in the list gives back first, never more than a goal holds) only after you confirm; waiting for income is the other way out. Each goal can carry a `monthly_amount`; the card suggests the month's remainder (`suggested_this_month`, or what the target date needs) and "Fund" / "Fund all" put it in, top of the list first, never past free cash. List order (priority) only orders "fund all" and the cover plan. The target date is a deadline, not a window (past it and short: "short · target date passed", `is_past_due`); the start month bounds what rules and links claim. Closing hands a goal's money back as a `close` entry, reopening restores it. Only incoming money can be a contribution link — setting money aside is an entry. One income can feed only one goal. The dashboard card is default-visible as of layout `v5` (`useDashboardLayout.ts`); its month-by-month panel (`GET /savings-goals/timeline`) is **collapsed by default** and fetches nothing until opened, with Monthly (each goal's change) / Cumulative (month-end balance) bars, free cash stacked on top, and a **clickable legend** (click hides, double-click isolates, the y-axis refits). The goal list **scrolls in place** past ~26rem only once the cap hides about a row (`useScrollCap`; `.claude/rules/frontend_pitfalls.md` → "Capped Scroll Regions"). **Above the goals the card shows this year's savings** (`YearlySavingsSection`, `GET /savings-goals/yearly`, `PUT /savings-goals/yearly/{year}/target`, table `yearly_savings_targets`): what each calendar year *saved* — income minus spending, measured, independent of what goals hold — against one target per year, on the Income & Expenses card's basis (card purchases when made, not the bill; `Ignore` transfers left out; matched refunds in the purchase's month — so with no goal income the two show the same yearly net), with the even-pace position today, what each remaining month needs and past years. Once a goal pays for something its row headlines what it saved (not what is left), adds "X left to spend", and draws the spent part of the bar striped in the goal's color. Investing counts as saved (a withdrawal is neutral until spent, so a spent withdrawal can make a year negative); loans count as income/spending; a goal's own income (its saved-into rule or income links) and the bills it pays are left out, except bills beyond that income. Full rules: `.claude/rules/savings_goals.md`
- **Recurring-charge classification:** a candidate must land in one of five non-overlapping cadence bands (monthly / bimonthly / quarterly / semiannual / annual — each with its own tight tolerance, so a gap between two bands is *not* a cadence; **nothing below a month is a cadence** — weekly and fortnightly rhythms only ever matched habits, not billing), clear the interval-regularity gate (`MAX_INTERVAL_MAD_CV = 0.15` in `backend/services/recurring_detection.py`, the pure detection module `RecurringService` orchestrates; a robust median-absolute-deviation spread measured against the demo history: every genuine commitment scores ≤ 0.133, the tightest ordinary shopping 0.208), and qualify on one of two amount paths — `fixed` (≥75% of charges within ±15%) or `metered` (a consumption bill: ±50%, but needing a tighter schedule and ≥6 sightings, because a varying amount is no evidence). Day-of-month anchoring only scores a candidate, never rejects one (real bills slip 5–6 days around weekends and month ends). Every candidate carries a `confidence` (0..1 over regularity, interval shape, day anchoring, amount stability and evidence count) that ranks the review list, and an `amount_kind`.
- **Recurring charges are confirmed, not assumed:** `RecurringService` only *detects* candidates. Each candidate carries a `confirmation` of `pending` / `confirmed` / `dismissed`, stored per normalized merchant key in `recurring_decisions`. Only **confirmed** items are acted on — the budget Overview's fixed/variable split and `committed_remaining`, the forecast's safe-to-spend, and the `newRecurring` / `priceIncrease` insight cards all read `get_confirmed_items()`. `get_recurring()` returns everything (dismissed only with `include_dismissed=True`) so the dashboard can ask. Verdicts are set through `POST /analytics/recurring/decisions`; `pending` undoes one. A verdict survives new charges, re-detection and amount drift because it is keyed by the same normalized label detection groups on. **Writing a verdict runs no detection at all.** `set_decisions` is a pure write: it validates the decision value and the key, then applies the whole batch in one commit. It deliberately does *not* check the key against a fresh detection — that cost a full pass per verdict, on a cache its own previous commit had just discarded, and was wrong on its own terms: a verdict is keyed by the normalized label precisely so it can outlive detection, so a key detection does not produce *today* is the case the design is for, not an error. Rejecting it turned a slightly stale list in the browser into a 404, which the card showed as the verdict springing back to "needs review". `label` / `amount` / `cadence` are stored for audit, read by nothing, and sent by the client that already has them on screen. The card patches its own cached summary from the verdict (`recurringOptimistic.ts`) so the row moves on click instead of after the dashboard-wide refetch, and **ended charges are hidden behind a "show ended" toggle** — they are already out of `total_monthly` and committed spend, so they are history rather than commitments. No verdict is final: "show dismissed" lists what was ruled out with its amount and cadence and restores it to review, and a confirmed charge can be sent back to review or dismissed outright. The card left beta and is default-visible as of dashboard layout `v4`, whose migration un-hides it for layouts that only hid it under the beta policy (`useDashboardLayout.ts`).
- **Recurring *income* is detected too, and the forecast leans on it instead of an average:** the same cadence machinery runs over income rows (`RecurringService.get_recurring_income`), so a salary, an allowance or a benefit is a *stream* with a schedule. Income gets a third amount path the expense side does not — `variable`, which drops the amount band entirely and qualifies on schedule alone (the metered path's tighter spread and ≥6 sightings). A salary with overtime or a benefit recomputed monthly varies by a multiple; demanding an amount band only ever *dropped* income, and income the forecast drops is income it assumes will never arrive. That is safe because a variable stream is planned around `expected_amount` — the 25th percentile of its last 6 occurrences, not its median — so the schedule earns it its place and the amount can only understate it. Income streams carry **no confirm/dismiss verdict**: the asymmetry is deliberate, since a false-positive *charge* silently shrinks safe-to-spend while a false-positive *stream* only nudges a figure already read at its low end. `Ignore` rows are excluded — a standing transfer between the user's own accounts is the most metronomic thing in most histories and no income at all. `get_income_due_remaining` answers the forecast's actual question: what does this month still owe? A monthly stream owes its expected amount less what it has already paid this month (which also absorbs a 30-day period drifting out of a 31-day month); longer cadences are read off `next_expected_date`. **`get_cash_flow_forecast` therefore computes `expected_income = actual_income + recurring_income_due`**, and only falls back to a trend — the **median**, never the mean, of the last 6 complete months — when no stream is detected at all (`income_basis` says which). The mean is what made this card wrong: a household that banked a year of wedding gifts in one month was told for the next three that it earned ₪166k/month and would save ₪145k this month, on a ₪22k salary, with ₪20k/day "safe to spend".
- **The forecast measures money-in and money-out on their own terms:** `actual_expenses` and the trend behind `expected_expenses` are itemized, CC-deduped, project-excluded spend — the same figure the Budget page shows. `current_bank_balance` and the `daily` trajectory are what the *account* did, where a card statement lands as one debit for last month's shopping. Mixing the two is what made "expenses so far" read as last month's card bill (₪16.5k of bills paid against ₪6.9k actually bought). Two more rules on the expense side: confirmed recurring charges are taken **out** of the daily trend and added back at their own due dates (`committed_remaining`), so a bill is counted once rather than smeared on top of itself; and the trend projection runs over the days the data has *not seen* rather than the days left on the calendar — a scrape that stopped a week ago is a week of unknown spending, not a week of savings. **Staleness is per account** (`RunningMonth.project` in `backend/services/running_month.py`): each account's sync day comes from `scraping_history` keyed by `(provider, account_name)` — the exact join the scraper writes — its share of the household's typical month comes from the last 6 complete months, and each slice is projected over *its own* unsynced days. A card current to the 23rd beside a bank current to the 5th is two different holes in the month; shares sum to 1, so equal freshness collapses back to the plain `baseline/days × unobserved`. The edge must come from the scrape trail and **never from the last transaction on file** — a household that spent nothing for three days leaves the same gap at the end of the ledger as an account that stopped syncing three days ago, and only one is missing data. Insurance is excluded (scraped, but produces no budget transactions), a never-synced account is skipped (it was equally absent from the trend baseline), and an account with no credential at all — cash, manual entries — is current by definition. `observed_through` stays the weakest link, for the card's caption and the still-due window (`running_month.still_due`: `observed_through <= expected <= month_end`), which the forecast, the budget Overview's `charges_due` and the income side all share, as they share the median-of-complete-months baseline (`running_month.typical`) — expenses included: `avg_monthly_expenses`, which every insight floor scales by, is that median too, not a 3-month mean. The card names both: "incl. X still due" under expected income, and "data through <date>" when a sync is behind.
- **Insight cards are unexplained *and* material:** the dashboard strip (`InsightsService`, `backend/services/insights/` — one module per rule over a shared, memoized `InsightContext`; `core.assemble` alone does one-event-one-card, ordering and the cap) only surfaces what the budget does not already account for. Spend in a **project** category (planned lumpy spending) or a **yearly** envelope (lumpy by design) never becomes a `categorySpike` or a `largeTransaction`, a category still inside its **monthly** budget is not a spike either, and a **confirmed recurring** charge is never a large-charge surprise (rent is big every month). A spike's baseline is the **median** of the last 3 months and the category must appear in at least 2 of them — no trend, no deviation. A large charge must also be a record for **its own category** over the trailing 6 months, and is dropped when a spike already covers that category (one event, one card). Every floor scales with the household: shekel minimums are `max(absolute, share of typical monthly outflow)`, and the pace card ignores a gap under 5% of expected income or one a running project accounts for. Cards sort by severity, then by the size of the money involved, capped at 6. Each card carries a stable `key` and can be **dismissed** (`POST /analytics/insights/dismiss`, stored in `insight_dismissals`, undone by `.../restore`). The key encodes what the card is *about* — a month for the running-month cards, a `source`+`unique_id` for a large charge, a merchant and price for a repriced subscription — so a dismissal lapses exactly when that changes, and filtering happens *before* each rule's cap so a dismissal frees its slot for the runner-up. Finally, the strip carries only what no other card says: `InsightsStrip` drops the pace cards while the `forecast` card is visible and the recurring cards while the `recurring` card is, since which cards are on screen is a browser-local layout preference the backend cannot see.
- **Early-retirement calculator (`backend/services/fire/`):** the engine behind the `/early-retirement` page and the dashboard's retirement card — a reverse-engineered clone of the zekestories reference calculator, which replaced the app's earlier real-terms retirement model. The user's plan is the calculator's own flat form, saved in `fire_scenarios` and filled from tracked data by `FirePlanService` (`backend/services/fire_plan_service.py`): cash, one portfolio row per open investment, one keren row per hishtalmut fund, the pension funds, one loan row per liability, and the median month's spending and income. Single-value fields in the plan's `linked` list, and rows whose hidden `*Source` field names a tracked account, are refreshed from tracked data on every read; typing over one detaches it, and a row whose account is gone is dropped. Until a plan is saved one is derived on the fly, seeded from the old `retirement_goals` row (age → date of birth, target age, both spending figures); with no date of birth the projection answers `needs_setup`. Monthly simulation in real shekels to a hard-coded **age 81**; growth is `((1+return)(1-fee))**(1/12)` with the fee **multiplicative**, and the model is **two-phase** — at retirement a withdrawal portfolio (and any study fund) switches from the user's return to a confidence-derived "decumulation return": the author's Trinity fit `SWR% = 379/(confidence^0.6·years^0.5)` turned into a real return by **the reference's own Newton-Raphson, early stop included** (`decumulation.py`: from 5%, stop at |f| < 1e-4 — the stop is what bends the 12–18-year knee, and it reproduces all ~2,000 cells measured off the reference, any confidence, fractional too). The surface is read at the **bridge** (`bridge.py`): the wait to the statutory age (67/65), shortened by a pension claimed at 60 according to how much of the post-60 spending it covers, and — past 60 — polluted by a month index the reference adds to the wait (cloned on purpose). Exposed at `POST /api/fire/calculate` (the page's Calculate button; `/fire-calculator` now redirects to `/early-retirement`). A form missing a date of birth it needs — the person's, or the partner's once a partner is on the plan — answers `needs_setup` on both that route and the saved plan's projection (`reference_form.is_runnable`), never a 500. Parity is proven against live probes of the reference: `research/zeke_retire_calc/lab.py` runs an `experiments/<family>.py` against the site, records each answer as a gzipped fixture, and replays it; `parity.py` diffs every fixture on all three charts plus net worth, and `test_corpus_parity.py` asserts each one (≤0.1% of peak net worth). `canary.py` re-asks the live site ~20 of those questions monthly (`.github/workflows/fire-canary.yml`), so a formula the author changes is noticed. **Read `research/zeke_retire_calc/notes/` (18 is the current bridge/surface account) before changing any constant** — several are counter-intuitive (no age-60 capital-gains exemption, but a couple's gains are taxed on the older spouse; the gemel ceiling is 76,449/yr; Bituach Leumi is a flat 2,757 stepping to 2,911.5 at 80, plus a 1,386 spouse increment while one partner is eligible and the other is not).

## Code Style

- Python: type hints on every parameter and return, NumPy-style docstrings on every module, public class and function — enforced by ruff (`ANN` + `D` rules in `pyproject.toml`), which `tests/backend/unit/test_code_quality.py` and the CI backend job run over `backend/`
- TypeScript: strict mode, no unused locals/parameters
- Tests: always use test classes, every test needs a docstring
- Dialogs: build on `<Modal>`, which locks the page and scrolls its own body. A hand-rolled `fixed inset-0` overlay must do the same — `useScrollLock`, `modal-overlay`, a capped panel, a `min-h-0 overflow-y-auto overscroll-contain` body — or a tall dialog gets clipped and scrolling it moves the page behind (`frontend/src/modalScrolling.test.ts` enforces it; `.claude/rules/frontend_pitfalls.md` → "Dialogs Scroll Themselves")
- Search boxes: `inputMode="search"`, `enterKeyHint="search"`, `autoComplete="off"`, never `autoFocus`, focused from code only off touch screens with `preventScroll: true`, and a search box in a floating panel positions it with `useAnchoredPanel` — or the phone keyboard makes the screen jump (`frontend/src/searchBoxes.test.ts` enforces it; `.claude/rules/frontend_pitfalls.md` → "Search Boxes and the On-Screen Keyboard")
- Cards fill their row: a card or control strip in a page's column of cards is `w-full`, with its label inside it and its content spread across it — never a small box parked at one end of an empty row (`.claude/rules/frontend_pitfalls.md` → "Cards Fill Their Row")
- Loading is not empty: an empty-state message ("No projects found", "No data") renders only once the query feeding it has settled — while it is `isPending`, show `<LoadingSpinner />` (`components/common/LoadingSpinner.tsx`) or the page's skeleton. A defaulted `const { data = [] } = useQuery(...)` is the usual way this breaks (`.claude/rules/frontend_pitfalls.md` → "Loading Is Not Empty"; `frontend/e2e/loading-states.spec.ts`)
- No business logic in routes or components — services handle all logic
- No direct DB access outside repositories
- No raw axios calls in components — go through `frontend/src/services/api.ts`
- No obvious comments, no dead code
- Commits: Conventional Commits (Commitizen)

## Branch & PR Workflow

- **PRs target `main`.** Feature branches branch off `main` and merge back into `main`. CI on a PR to `main` runs backend pytest, frontend lint/build/vitest, **the full 4-shard Playwright e2e suite**, and the Schemathesis API-fuzz job. The merge triggers `release.yml`: commitizen bumps the version and builds the Windows installer + GitHub release. macOS bundles are no longer built in CI — see `.claude/rules/installation_and_updates.md`.
- Use a Conventional Commits subject on the merge — it drives the Commitizen version bump, and every feature merge now cuts a release.
- **`dev` is dormant, not the default target.** The repo used to stage feature branches on `dev` and ship via `dev → main` release merges; that stopped being practised around 2026-07 and `dev` has since fallen far behind `main`. Don't branch from it or target it. `ci.yml` still gates the e2e job on `dev` as well as `main`, so the old flow would work if revived — but revive it deliberately, don't drift back into it. See `.claude/rules/ci_and_release.md`.

## Pre-PR Checklist

Run these locally and get them **all green before opening a PR** — CI runs the same checks and a red PR wastes a round-trip. Run from the repo root unless noted. See `.claude/rules/ci_and_release.md` (CI parity) and `.claude/rules/testing.md` (e2e details).

```bash
# 1. Backend lint + tests (full suite — matches CI's backend job)
poetry run ruff check backend && poetry run ruff format --check backend
poetry run pytest

# 2. Frontend lint + type-check/build + unit tests (matches CI). NOTE: this
#    does not type-check frontend/e2e/ — tsconfig.app.json includes only
#    `src` and tsconfig.node.json only `vite.config.ts`, and ESLint here
#    isn't type-aware. e2e type errors surface only when Playwright runs
#    the spec (step 3).
cd frontend && npm run lint && npm run build && npm test && cd ..

# 3. Frontend e2e (Playwright). Prefer the isolated runner on a multi-core box:
#    it starts its own servers, so no with_server.py wrapper.
cd frontend && npm run test:e2e:isolated && cd ..

# Serial fallback (single core, or debugging a cross-spec ordering problem).
# Needs BOTH servers up, hence the orchestrator.
python .claude/scripts/with_server.py -- bash -c \
  "cd frontend && npm run test:e2e"
```

**e2e projects & parallelism.** Demo Mode itself is per-client (declared via
the `X-FAD-Demo` header, sourced from each browser's `fad_demo_mode`
localStorage flag) — but the demo **database file** is still process-global:
every client that sends the header reads and writes the same on-disk demo DB.
That's why the suite is still organized into Playwright projects sequenced by
a shared setup: `demo-setup` builds the demo DB file **once** (via
`enableDemoMode`'s idempotent `POST /api/testing/demo/prepare` call),
`read-only` holds write-free specs, `mutating` holds the rest — **and every
mutating spec must call `resetDemoData()` in its own `beforeAll`** to get
pristine data for the file. That reset is load-bearing and easy to forget:
`enableDemoMode(page)` only seeds a browser's localStorage flag, and
`demo/prepare` is idempotent, so nothing else rebuilds the shared demo DB
between files. Omit it and a predecessor's writes leak into your assertions
(this is exactly how `transactions.spec.ts`'s bulk-eraser test started
failing only when run after its siblings). A rebuild is ~22 ms — under a
second across the whole project. Finally,
`demo-teardown` rebuilds the demo DB from its frozen snapshot at the end
(`POST /api/testing/demo/reset`) so it's pristine for the next run. read-only
and mutating are both plain, shardable projects (CI runs one 4-way split of
the spec files — see below); each spec self-heals its own browser's Demo Mode flag in its
own `beforeAll`, so any order or per-shard interleaving is safe.

**`playwright.config.ts` is serial (`workers: 1`, `fullyParallel: false`)** —
that is a correctness constraint (the shared demo DB), not a tuning choice, and
it is why a plain `npm run test:e2e` takes **~4 min for ~99 tests on a 12-core
Mac**: the average test is only ~2.4 s, but nothing overlaps. Reach for
`npm run test:e2e:isolated` (below) rather than raising `workers`.

The `read-only` project *can* fan
out across workers (`npm run test:e2e:parallel`), but profiling (in the Plotly
era — charts are now lightweight Recharts SVG, so re-profile before relying on
these numbers) showed the suite is **CPU-bound on browser-side chart
rendering** (the backend answers in <1 s; a demo-DB rebuild is ~0.08 s). On a
resource-constrained box (e.g. the web sandbox, 4 cores) two concurrent
Chromium instances rendering charts saturated the CPU, so parallel came in
*slower* than serial (~7.3–8.4 m vs ~6.0 m) with flaky timeouts. Parallel
helps only where the CPU has spare cores; broad speedup needs per-worker
isolated backends. Keep the default serial. **A spec
may only join the `READ_ONLY_SPECS` list in `playwright.config.ts` if it
performs zero backend writes** — one writing spec there corrupts every parallel
sibling. Add a write to a listed spec? Move it out of the list in the same
change.

**True parallel speedup on multi-core dev boxes: `npm run test:e2e:isolated`**
(`.claude/scripts/e2e_parallel_isolated.py`). It starts N isolated
(backend + frontend) pairs — each its own port + `FAD_USER_DIR` demo DB — and
runs `--shard=i/N` once per pair, pinned via `BASE_URL` + `E2E_API_BASE`. No
shared DB → no cross-shard races → every shard runs concurrently.

**Measured 2026-09-05 on a 12-core M-series Mac (8P+4E): 72 s for 4 shards vs
~240 s serial — 3.3×.** This is the local default in the checklist above; CI
keeps its single-backend-per-job 4-shard matrix, but packs its shards the same
way (below) and serves the production build rather than the dev server.

**The runner only ever drives servers it started.** A shard pinned to a
leftover server from a previous run silently tests *that* checkout's source —
specs fail here and pass in isolation, which is exactly how a stale frontend on
:5273 once broke a `toHaveCount(0)` assertion for a DOM node the current source
no longer renders. Four guards keep ownership honest: children run in their own
process group (`start_new_session`) and are torn down with `killpg`, so
`npm run dev`'s `vite` child cannot survive its npm parent; **ports are
allocated, not assumed** — 8100/5273 are only where the search starts
(`--backend-port-base` / `--frontend-port-base`, or `E2E_BACKEND_PORT_BASE` /
`E2E_FRONTEND_PORT_BASE`), and the allocator walks up to the first port it can
*bind*, naming who held the one it skipped, so **several worktrees can run the
suite at once**; Vite is launched with `--strictPort`, so a taken port is a
hard exit rather than a silent fall-forward to 5277+, and a server that loses
the probe-to-bind race is retried on fresh ports; and readiness means *our*
server answered — the backend must have created `data.db` inside that shard's
`FAD_USER_DIR`, which a squatter cannot fake. Server stdout/stderr go to
`$TMPDIR/e2e-isolated-<worktree>-<hash>/{backend,frontend}-N.log`, never
`/dev/null`, so a bind failure is readable — that directory is keyed per
checkout so concurrent runs cannot clobber each other's JSON reports, which
feed the committed timings file. If a run is `kill -9`'d, its orphans survive
and later runs simply allocate around them; `--reclaim-ports` kills the
holders of the preferred ports, so use it only when you know they are yours
and not a neighbouring worktree's live run.

The runner does **not** use Playwright's `--shard`, which splits by test count
and left one shard at 31 s beside another at 1.5 m — the slowest sets the wall
clock, so a third of the parallelism was idle. It packs spec files by recorded
duration instead (longest-first greedy), passing each shard an explicit file
list; every shard now lands within a few seconds of the others. Each run
rewrites `.claude/scripts/e2e_shard_timings.json`, which is **committed on
purpose**: absolute times are machine-specific but the ratios are not, so a
fresh clone gets balanced shards on its first run. A new spec with no recorded
time is assumed to take the median. The timings are only rewritten when a run
measured ≥80 % of the suite, so a `--grep` cannot shrink the table; forwarding
a positional filter falls back to `--shard`. Because each shard is given
explicit files, `demo.setup.ts` and `demo.teardown.ts` must be in every
shard's list — their projects match nothing otherwise and Demo Mode is never
enabled. CI uses the same packing: each matrix job runs
`playwright test $(python3 ../.claude/scripts/e2e_shard_files.py N 4)` —
count-based `--shard=N/4` had left one job at 2.5 min of tests beside another
at 1 min. CI also runs against `vite build` + `vite preview` instead of
`npm run dev` (each test's fresh browser context otherwise re-fetches hundreds
of unbundled dev modules; ~16 % faster per test), which is why the config sets
`serviceWorkers: "block"` — the production build's PWA worker would otherwise
serve `/api` reads from its cache. Every direct-to-backend
API call in a spec must go through the env-driven `API_BASE` exported from
`frontend/e2e/helpers.ts` (never hardcode `http://localhost:8000`) or that call
will hit the wrong shard's backend.

**Avoid redundant `waitForLoadState("networkidle")`.** It waits for every
straggler request + 500 ms quiet (~2 s of dead time warm, more cold), but
Playwright's `expect().toBeVisible()`/`.click()`/`.fill()`/`.waitFor()` already
auto-wait for the element the test needs. Drop the `networkidle` — *unless* the
test then does a genuinely non-waiting read (`.count()`, `.all()`,
`.isVisible()`, `evaluateAll()`, `page.evaluate()`) or a *negative* assertion
(`toHaveCount(0)`), which can race or pass vacuously against an unrendered page.
A locator's `.textContent()`/`.getAttribute()`/`.inputValue()`/`.evaluate()`
*do* auto-wait, so a `networkidle` guarding those is already redundant. Where a
wait is genuinely needed, prefer a positive anchor
(`await expect(target.first()).toBeVisible()`) over `networkidle`; keep
`networkidle` only when zero is a legitimate result. See
`.claude/rules/testing.md`.

- **Run the whole suite, not just the one test you touched.** Backend `pytest` has a 40 % coverage gate — a targeted run needs `--no-cov` (see Commands), but the pre-PR run is the full suite with coverage on.
- **Look at the pages you touched at desktop widths too** (1440px and 1920px), not only on a phone — `python .claude/scripts/with_server.py -- node .claude/scripts/desktop_audit.cjs <out-dir>` screenshots every page. Desktop layout bugs pass every functional test (`.claude/rules/frontend_pitfalls.md` → "Desktop Layout").
- **e2e is required, not optional** — `npm test` (vitest) and e2e (`playwright test`) are different layers. e2e specs live in `frontend/e2e/` and drive the real UI in Demo Mode; type-checking and unit tests miss the focus-trap / click-outside / query-invalidation bugs UI patches introduce. Every UI patch must add or update an e2e spec (see the CLAUDE.md "UI Testing" section).
- **Adding e2e coverage? Extend the page's journey test, don't add a new `test()`.** Cold page navigations dominate suite runtime (each `test()` pays a fresh ~30 s dashboard/budget boot), so new read-only checks go into the existing single-load journey test as a labeled block. A separate `test()` is only for backend writes, a different pre-boot env (localStorage seed, `page.route()` stubs, `language=he`), or when the journey hits the size cap (~100 lines — don't build mega-tests either). Full decision checklist: `.claude/rules/testing.md` → "Adding a new e2e test".
- **Sandbox (Claude Code on the web) gotcha:** a bare `npx playwright test` fails because the bundled Chromium lags `package.json`. Point Playwright at the installed full-chrome binary via `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` — full procedure in `.claude/rules/testing.md` → "Running e2e specs". **Verified green is the only "verified"** — a browser that failed to launch means the spec did not run.
- **Fresh worktree:** the first backend command auto-bootstraps `.venv/` (~90 s); frontend deps need a manual `cd frontend && npm install`. See "Environment Setup" above.
- Use a Conventional Commits subject on the PR merge (drives the Commitizen version bump).

## API

- Base URL: `http://localhost:8000`
- Docs: `http://localhost:8000/docs`
- Frontend proxies `/api/*` to backend via Vite config
- Custom exceptions (`backend/errors.py`, all inherit `AppException`): `EntityNotFoundException` (404), `EntityAlreadyExistsException` (409), `ValidationException` (400), `BadRequestException` (400). Raise them in repositories/services — routes stay free of try/except for domain errors.

## UI Testing

When smoke-testing UI changes in the browser, **enable Demo Mode first** (toggle in Settings — click Settings in the sidebar). Demo Mode is per-client: the toggle only affects the current browser profile (it sets a localStorage flag sent as the `X-FAD-Demo` header), so it switches that browser to a separate demo database with pre-built sample data without touching real financial data or any other client on the same backend. Remember to disable it when done.

**REQUIRED for every UI patch (including small ones):** Drive the actual user
flow with the Playwright MCP before marking the fix resolved, and add an e2e
spec under `frontend/e2e/`. Type-checking and reasoning miss the bugs UI
patches usually contain (focus traps, click-outside handlers, keyboard-induced
reposition, query invalidation remounting). Full procedure in
`.claude/rules/testing.md` → "Verifying UI patches with Playwright" (includes
how to run e2e via `with_server.py` and the Claude-Code-on-the-web Chromium
`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` override needed when `npx playwright
install` can't fetch a browser).

## Scraper Framework

The `scraper/` package at the project root is a pure-Python scraper framework using Playwright and httpx, replacing the old Node.js integration. It provides:

- **20 provider scrapers** (12 banks + 6 credit cards + 2 insurances — the Pension Clearing House and the deprecated HaPhoenix) in `scraper/providers/`
- **Base classes:** `BrowserScraper` (Playwright lifecycle + form login; its `fetch_get`/`fetch_post` run inside the page context so they carry session cookies), `ApiScraper` (httpx only, no browser)
- **Backend integration:** `backend/scraper/adapter.py` bridges async scrapers to the sync pipeline; `backend/services/scrape_ingestion.py` turns a successful result into saved, tagged rows
- **Demo mode:** Automatically redirects to dummy scrapers that generate fake data
- **Adding a new provider:** use the `scraper-development` skill (read-only live-site exploration, then codegen). Manually: create a class in `scraper/providers/banks/` or `credit_cards/`, register in `scraper/models/credentials.py` PROVIDER_CONFIGS, and export in the `__init__.py`
- **Import caveat:** `backend/scraper/` and root `scraper/` share a name. Backend code uses `_import_scraper_module()` helper (in `adapter.py`) to resolve root package. Test dirs use `test_scraper/` prefix to avoid pytest collision.

## PWA / Offline Cache

The frontend ships as a PWA — service worker precaches the build, persists the React Query cache to IndexedDB, and shows toasts for SW lifecycle events.

- **Service worker:** generated by `vite-plugin-pwa` (`generateSW` mode — config in `frontend/vite.config.ts`, there is no `src/sw.ts`). Runtime-caches `/api` GETs (NetworkFirst, 30 s network timeout); excludes `/api/credentials/*`, `/api/scraping/*`, `/api/backups` and more (see the `urlPattern` filter). **The timeout is not what makes offline work** — NetworkFirst falls back the moment a request *errors*; it only bounds a connection that is up and silent, so it must sit above any plausible backend recompute. At its old 4 s it read "the server is still computing" as "the network is down": every derived analytics read passes 4 s on a real database, and *always* does right after a write (the commit discards `data_cache`, so the next read pays the full recompute), so the refetch following a write was answered with the body from *before* it — confirming a recurring charge put it back in "needs review" seconds later, permanently. Guard: `frontend/src/serviceWorkerCaching.test.ts`.
- **Query persistence:** `frontend/src/queryClient.ts` — `idb-keyval` async persister + the app-wide mutation cache from `queryInvalidation.ts`. Bump `PERSIST_BUSTER` when API response shapes change. Every snapshot write re-serializes the whole cache, so it is throttled to 3 s and `isBulkyQuery` keeps out what is large and cheap to re-ask: transaction lists other than the default merged one, every monthly budget analysis but the current month's, and the retirement projection. (The service worker's cache is per-URL and unaffected.)
- **Every write cancels the reads that predate it.** The mutation cache's `onMutate` drops any query already fetching *and already holding data*, then sweeps 200 ms after the write settles. A read in flight when a write starts was computed against the pre-write state, and React Query only supersedes an older fetch with a newer *fetch* — a `setQueryData` patch is not a fetch, so without this the older response lands on top and restores what the user just changed. A query with no data yet is left alone (nothing to overwrite, and cancelling it would restart a page's first load). The sweep is on `onSettled`, not `onSuccess`, so a failed write still re-issues what it cancelled. The cancel runs again on success (a read started mid-write may predate the commit), which is what lets every later refetch pass `cancelRefetch: false` and *join* one already under way rather than restarting it; restarting sent every budget read three times per retag. Every read a write cancelled is asked again by the sweep whatever the write's plan skips or limits — the cancel put its old data back. A call that writes nothing a read shows (2FA submit, the idempotent cash-balance migration) is a plain call, not a mutation. Guard: `frontend/src/queryInvalidation.test.ts`.
- **A write refreshes what it changed, what's on screen first.** A mutation's `onMutate` may return `{ refresh: RefreshPlan }` (`queryInvalidation.ts`): `first` — mounted queries refetched the moment the write succeeds, before anything else — and `skip` — reads the write cannot have changed, neither refetched nor marked stale. The sweep (`refreshInOrder`) invalidates the rest only once `first` is back; a failed write ignores its plan and refreshes everything; a burst skips only what every write in it skips. The browser runs six requests at a time, so without ordering the ~25 post-write refetches queued the month the user just retagged in behind the trend, the alerts and every dashboard card. Every tagging write — the table's bulk tag/clear, `RecentTransactionsFeed`'s inline tag/clear (the dashboard card and every budget pool), `TransactionEditorModal` — takes its plan from `patchBudgetForRetag`: the months whose cached analysis listed the row go first, every other cached month and `UNCHANGED_BY_RETAG` (rules, categories, accounts, app status) are skipped, and a row no cached month listed (tagged from the Transactions page) widens `first` to every month. `widenForCascade` drops the month scoping when the reply's `refunds_retagged` says linked refunds moved too; cash balances are skipped unless a cash row was retagged. Tagging writes (table and feed) also patch every cached transaction list in `onMutate` (`writePlans.ts` → `patchTransactionLists`; whole rows only, never split parts) and restore it on error; deletes take their rows off the lists the same way. The other shared plans live in `writePlans.ts`: `REFUND_WRITE_PLAN` (mark/cancel/close/unlink a refund: refunds and budget months first; never static reads, holdings, cash, the retirement plan), `REFUND_LINK_PLAN` (link / fix tag mismatches), `UNCHANGED_BY_ROW_WRITE` (create/edit/delete a row). Narrower ones sit with their write: a month override refreshes only budget reads plus insights and the forecast, a recurring verdict the Overview and forecast first and never rows/goals/balances, an insight dismissal and a refund note only their own list (`only`). Every write in `TransactionsTable`, `RecentTransactionsFeed` and on the Transactions page is a mutation (the feed's month move and refund actions, `SplitTransactionModal` and `TransactionFormModal` included), so no host passes `onTransactionUpdated` / `onSuccess` refetches — invalidating there as well would refetch exactly what the plan skips. The Transactions page's service filters `select` over the one merged list rather than fetching their own.
- **A retag moves the budget row on click.** `components/budget/budgetOptimistic.ts` re-runs the backend's claim order (`ledger.assign_claims`: project category, then a yearly rule, then the most specific monthly rule, else Other Expenses; non-expense categories leave every pool) for each retagged row against every cached monthly analysis, moving the row and its net cost before the request is sent, and restores them if the write fails. It knows projects from `projects-status` (the Monthly view loads it for this) and yearly rules only from a cached Yearly tab; split parts and date/amount edits are left to the server. Guard: `budgetOptimistic.test.ts` and `e2e/budget-retag-refresh.spec.ts` (holds every analysis response, asserts the row has already moved, then that only its month was fetched again). **Every other row action answers on click the same way**, through the one engine behind it (`applyRowChanges`: each listed row a write reaches becomes zero or more rows, each claimed afresh, plus rows arriving from another month): a delete takes the row out (`patchBudgetForDelete`), a split puts its parts in its place in the budget and every transaction list and closes the dialog as the request goes out (`patchBudgetForSplit`, `splitInTransactionLists`), a month move takes the row out of one month and into the other's claiming rule (`patchBudgetForMonthMove`, inside `planMonthMove`), and a refund write (`writePlans.ts`: `markPendingRefund`, `cancelPendingRefund`, `closePendingRefund`, `patchRefundLink`) patches the refund list behind every row's badge, each month's awaiting-refunds section, and what the purchase nets to — marked: less the expected amount; cancelled: gross again; closed: less what came back; a link made or removed moves only the refund's totals and status (an open refund already counts what it expects back). A refund's own netting and split parts' refunds are left to the server. Guard: `writePlans.test.ts`, `budgetOptimistic.test.ts`, `e2e/budget-instant-actions.spec.ts` (holds the write itself and asserts the list and figures already changed). **Every write gives feedback on click, and no failure is silent** — full rules in `.claude/rules/frontend_writes.md`. A write whose result the cache can predict answers on click: its `onMutate` patches and returns `restore` (that key, not `previous`/`snapshot`), its `onError` calls it. A write only the server can answer puts a `PendingButton` (`components/common/PendingButton.tsx`: disabled, `aria-busy`, spinning in place of its icon) on its trigger, and its dialog closes in `onSuccess`, never on submit. The mutation cache's `onError` dispatches `write-failed`, which `useWriteFailedToast` turns into one toast per burst — "…so it was undone" for a write that returned `restore`, "couldn't save" for one with no `onError` of its own; a write that reports its own failure sets `meta: { reportsOwnError: true }`. Guards: `src/pendingButtons.test.ts` (a plain `<button>` disabled on a waiting write's pending flag fails), `queryInvalidation.test.ts`, `e2e/budget-instant-actions.spec.ts`.
- **The Monthly tab loads the viewed month first.** Its neighbours (−1, +1, −2, +2) are prefetched only once the viewed month has arrived, one at a time (`components/budget/prefetchNeighbourMonths.ts`, shared with the dashboard card's Monthly tab, which used to prefetch eleven months at once): requests that run together share the server's CPU, and fired with it they made the viewed month arrive third (6.5 s cold, vs 1.4 s). **Never a month after the current one** — the first read of an empty current/future month auto-fills it, a write that discards the server cache and would copy rules mid-edit; navigating there still fetches it. An auto-fill (`copied_from`) marks the other cached months stale with `refetchType: "active"` rather than refetching every one. Pending refunds and month overrides only decorate the rule lists, so the budget views fetch them once a list is expanded. Server-side, `BudgetService.get_claims` — the whole-history claim ledger every budget read aggregates from — is shared through `data_cache`, so the first read after a write builds it and the month, its neighbours, the trend and the alerts reuse it (~0.5 s → ~0.15 s a month). The same goes for the other whole-history reads: `TransactionsService.get_data_for_analysis` (a copy per caller), the savings-goal context (`savings_goals.context`, read-only — every `/budget/analysis` month carries it), every investment's valuation inputs (`investments.valuation_inputs`, one bulk pass behind the investments, net-worth and retirement reads) and the cash-flow forecast (keyed by the day, so the insights strip reuses the route's). The trend and the alerts sum rule spend through `_month_totals` without listing transactions. Auto-fill returns before its `rollback()` when there is no earlier month/year to copy, because any rollback discards the whole cache.
- **Budget, goal, category and account writes carry plans too, and never invalidate on their own.** Monthly/yearly/project rule writes take `monthlyRulePlan` / `yearlyRulePlan` / `projectPlan`, savings-goal writes `savingsGoalPlan` (`components/budget/budgetPlans.ts`): the edited month / year / project (or free cash) first, and the families the write cannot reach skipped — rules never touch the ledger, investments, cash or goals, and only insights and the forecast among analytics; a project create/delete reaches every analytics read that excludes projects. Investments use `investmentPlan`; liabilities, tagging rules, categories, data sources, Early Retirement and settings name theirs inline (`only: []` for a write that changes nothing else, e.g. "Check now"; a disconnect that wipes data names no plan and refreshes everything). Nothing returns a promise from `onSuccess`/`onSettled` (TanStack awaits it, holding a row's pending state and the sweep until the refetch lands). Reads are never mutations: `POST /fire/calculate` is a plain call and a provider's login fields a `fetchQuery`. Answer-on-click patches: yearly close/delete, goal links, snapshot edits, insurance renames, icon changes, tagging-rule deletes, and inline category/tag creation (`useCategoryTagCreate` puts the name in the cached map before the request and no longer awaits the map's refetch). `GoalLinkAction` reads the goal list from the cache and fetches it only when its popover opens. Guards: `budgetPlans.test.ts`, `investmentPlans.test.ts`, `e2e/budget-requests.spec.ts`.
- **A restored snapshot is revalidated, never trusted.** `App.tsx` invalidates the whole cache once the IndexedDB restore finishes. The snapshot is written through a throttle, so it can predate the last write, and restored entries keep their original fetch time — so anything younger than `staleTime` used to be shown as fresh and never refetched, and a reload right after retagging brought back the pre-write budget. Only entries older than the tab's boot are invalidated: `App.tsx` also calls `prefetchRoute` for the opening route at boot (its page chunk and reads, alongside the restore instead of after it), and those are already current. Guard: `e2e/budget-retag-refresh.spec.ts`.
- **When adding endpoints:** decide if the response is sensitive / real-time / normal and update both the SW URL filter AND the persister `shouldDehydrateQuery` rule. Never one without the other.
- **Detailed rules:** `.claude/rules/frontend_pwa.md`

## Internationalization (Hebrew/English)

- **Bilingual UI:** Full Hebrew + English support via `i18next` / `react-i18next`
- **RTL:** Automatic direction switching. Use Tailwind CSS 4 logical properties (`ps-*`, `pe-*`, `ms-*`, `me-*`, `text-start`, etc.) instead of physical `left`/`right`
- **All user-visible strings** must use `t("section.key")` — no hardcoded text. Add keys to both `en.json` and `he.json`
- **Numbers in RTL:** Wrap with `dir="ltr"` inside translated text
- **Detailed rules:** `.claude/rules/frontend_i18n.md`

## Gotchas

- **Provider policy IDs are display strings, not stable keys** — HaPhoenix restyled the parenthesised internal ID it appends to Keren Hishtalmut policy numbers (`007-916-407357 (8296857)` → `(08296857)`) in 2026-09 without any account changing. That string is the identity key for `insurance_accounts.policy_id`, `investments.insurance_policy_id`, the investment tag and the `"<policy>_<date>_<amount>"` transaction dedup key, so exact-string matching forked a duplicate account, a duplicate investment (double-counting KH in net worth) and the whole deposit history. Run any incoming policy ID through `scraper/utils/policy_ids.py`: `normalize_policy_id` for what you persist, `policy_id_key` for matching. Never rewrite a stored policy ID after creation — other tables join on that exact string
- **The Pension Clearing House (`mislaka`) supersedes HaPhoenix (`hafenix`)** — `SUPERSEDED_INSURANCE_PROVIDERS` in `backend/constants/providers.py`. HaPhoenix is gone from `insurance_providers` (the "add account" list) but stays in the scraper registry, so an existing credential keeps scraping. The clearing house prints HaPhoenix's `007-925-053655` as `7-925-053655-0`; `policy_id_key` drops that `-0` sub-account suffix so the two match. Its scrape *adopts* a HaPhoenix policy rather than forking it: `InsuranceIngestion.before_rows` (`backend/services/scrape_ingestion.py`) → `InsuranceAccountService.claim_policies` re-keys the scrape onto the stored policy ID and moves HaPhoenix's deposits to the clearing-house credential (history the clearing house cannot report survives; its portal keeps only ~2 monthly reports). Insurance deposits dedup **without** `provider` (`InsuranceRepository.unique_columns`), so a deposit either source reports is one row — keep the deposit identifier `"<policy_id_key>_<value date>_<total>"` identical across both scrapers or the takeover re-inserts history. `InsuranceAccountService.upsert` lets a superseded provider refresh only a policy's balance, and ignores any balance older than the stored one (clearing-house balances are month-end, HaPhoenix's mid-month). A synced KH investment keeps its tag across the takeover. Every portal read on the clearing house is a `POST`, as are its paid actions (ordering reports, CreditGuard payments) — `MislakaScraper._api` refuses anything outside `_READ_ENDPOINTS`. Data that belongs to no single policy travels on `ScrapingResult.extras` (filled from `BaseScraper.extras`): the clearing house's household summary per monthly report — forecast monthly pension and lump sum at retirement, total savings, disability and survivor cover, subscription expiry — lands in `clearing_house_reports` (one row per credential and report month, `GET /insurance-accounts/clearing-house-reports`), so the forecast history outlives the portal's two-month retention. Per-policy extras (YTD profit, last month's fee, the power-of-attorney holder, the pension forecast's assumed return, loans against the policy) live in `insurance_accounts.details`. A loan against a policy is mirrored onto the Liabilities page by `LiabilitiesService.sync_insurance_loans` (tag `Pension Loan <policy>`, keyed by `liabilities.insurance_loan_key` so a re-scrape updates it, paid off once the provider reports a zero balance). The demo's insurance data comes from the clearing house too; `CredentialsService.seed_demo_credentials` seeds the demo credential a second time, beside the snapshot, and must name the same provider
- **`unique_id` is a per-table auto-increment** — bank #5 and credit-card #5 are different transactions. Never key merged/cross-table data by bare `unique_id`; always pair it with the table (`source` / `source_table`). See `.claude/rules/backend_repositories.md` → "unique_id Is Per-Table"
- Passwords stored in OS Keyring, never in YAML or code. Non-sensitive credential fields (usernames, ID numbers, card digits) are Fernet-encrypted in the DB (`backend/utils/crypto.py`, key in the OS Keyring); the legacy `credentials.yaml` is deleted on startup after migration. All keyring access goes through `backend/utils/keyring_store.py` — never import `keyring` directly elsewhere
- Insecure keyring backends (null/plaintext) are rejected on credential writes — CI/sandboxes opt in via `PYTHON_KEYRING_BACKEND` or `FAD_ALLOW_INSECURE_KEYRING=1`
- **API access control** (`backend/utils/auth.py` + middlewares in `backend/middleware/security.py`): every request needs an allowlisted `Host` header (DNS-rebinding guard; extend via `ALLOWED_HOSTS` env, `*` disables the Host check only — never the CSRF Origin check); non-loopback clients — and loopback requests a local reverse proxy relayed (any `X-Forwarded-*` / `Forwarded` / `X-Real-IP` / `Via` / `CF-Connecting-IP` / `True-Client-IP` / `Tailscale-User-Login` header; raw TCP forwarders like `ssh -L` are undetectable, so never use one) — need `Authorization: Bearer <token>` on `/api/*`, except a `tailscale serve`-relayed request whose `Tailscale-User-Login` is in `TAILNET_ALLOWED_USERS` **and that arrived on the `TAILNET_INGRESS_PORT` listener** (`./start.sh prod` sets both — the owner's login, and a second loopback port that `.claude/scripts/serve_app.py` opens and only `tailscale serve` targets, so another local proxy can't relay a forged identity — and runs uvicorn with proxy headers off so the peer stays loopback) (token from `FAD_API_TOKEN` or `~/.finance-analysis/api_token`; frontend picks it up once via `?apiToken=` URL param). `./start.sh prod` now binds 127.0.0.1 — expose with `BIND_HOST=0.0.0.0`, which auto-generates the token and prints the tokenized URL
- **CSRF guard** (`auth.origin_allowed` + `enforce_same_origin_for_writes` in `backend/middleware/security.py`): loopback trust means any site the user visits can reach the API from their browser, and CORS only blocks *reading* the reply — a cross-origin `POST` still executes, and a body sent with **no `Content-Type`** (a `Blob` with an empty type) is parsed by FastAPI as JSON, dodging the preflight `application/json` would have forced. So `POST/PUT/PATCH/DELETE` on `/api/*` require a same-site `Origin`, or none at all (curl / the desktop app / Playwright's request context send none). Adding a route needs no extra work; just don't reintroduce a browser-reachable write that bypasses `/api/`
- **Dev server loop on Windows (`--loop backend.utils.event_loop:reload_loop_factory`):** under `--reload`, uvicorn runs the server on a `select()`-based `SelectorEventLoop`, and a burst of sockets (several scrapes plus status polling) used to kill the worker with `WinError 10055` or `too many file descriptors in select()`. The factory keeps the Selector loop but swaps in a selector that backs off on buffer exhaustion and polls above 512 fds. Don't switch it to a `ProactorEventLoop`: the reloader shares one listening socket across workers, a socket can join only one IOCP, and the first reload's worker then fails every accept with `WinError 87`. `./start.sh` (dev), `npm run backend` and the VS Code Backend task pass the flag; `./start.sh prod` (`prod_server.py`) and the packaged app run without `--reload`, so uvicorn already gives them a Proactor loop. Proactor has its own failure mode: one failed accept (same `WinError 10055`) makes asyncio close the listening socket for good, leaving a live process that serves nothing — so `prod_server.py` probes `/health` every 10 s and restarts uvicorn after 3 consecutive misses, not only when the process exits
- SQLite uses `NullPool` and `check_same_thread=False` for FastAPI compatibility
- SQLite stores booleans as `0`/`1` integers — in React JSX, `{0 && <Component />}` renders "0". Always use `!!value &&` or `value > 0 &&` for SQLite boolean fields in JSX conditionals
- Frontend `TransactionsTable.tsx` serves only the Transactions page; budget pools list their rows with the dashboard's `RecentTransactionsFeed` (`embedded`, via `TransactionCollapsibleList.tsx`), so a change to the feed shows on both the dashboard and the budget page
- Scraping has a 5-minute timeout per run and no automatic retry; there is no daily rate limit (the `scraping_history` watermark only shapes the next window)
- CORS only allows localhost:5173 by default, and nothing at all under `ENVIRONMENT=production` (prod serves its SPA same-origin; configurable via `CORS_ORIGINS` env var). `npm run dev -- --host` exposes the whole API to the LAN without a token (the Vite proxy relays from loopback with no proxy headers) — don't
- A closed investment's zero is **derived on read, never stored**: `ValuationTimeline` (`backend/services/investments/timeline.py`) places it on the last transaction date (or the newest snapshot, if later), so a withdrawal landing after the close simply moves it and no write path has to keep anything in step. It appears in the snapshot list as a read-only `source="closed"` row with `id: null`; reopen the investment to change it. Stored `closed` rows from the old scheme were dropped by migration `b2d4f6a8c0e1`. See `.claude/rules/kpi_calculations.md` → "Closing an investment"
- Investment balance snapshots override transaction-based balance when present (snapshot-first, transaction fallback)
- Alembic migrations run on startup (`backend/main.py` lifespan → `backend/startup.py` → `backend/migrations_runner.py`, `alembic upgrade head`) AFTER `Base.metadata.create_all` — they must be idempotent (fresh DBs already have current-model tables), set `down_revision` to the current head, and use `op.batch_alter_table(..., recreate="always")` to drop SQLite constraints/columns
- **Demo Mode is per-client, not per-process.** A client declares it with the
  `X-FAD-Demo: 1` request header; the frontend stores the flag in
  localStorage (`fad_demo_mode`) and sends it from the axios interceptor. The
  backend keeps zero per-client state — a middleware in `backend/middleware/demo.py` binds the
  header to a `ContextVar`, and `AppConfig.is_demo_mode` reads it. Two
  clients on one backend can therefore browse different databases at once.
  Absent or malformed header means real mode.
- **Two demo clients still share one demo database.** Per-client *mode*
  isolation is not per-client *data* isolation; shared-backend Playwright
  shards still need `e2e_parallel_isolated.py`.
- **`ContextVar` does not cross the TestClient portal thread.** In a backend
  test, put a request into demo mode with the header
  (`headers={"X-FAD-Demo": "1"}`), or pin the whole process with
  `AppConfig._forced_mode = True` and restore it in teardown. Calling
  `set_demo_mode()` and then issuing a `test_client` request does nothing.
- **A demo DB built by an older version keeps that version's schema.** Startup migrations (`create_all` + `alembic upgrade`) only ever run against the database the process opened — the real one — and `POST /api/testing/demo/prepare` deliberately does not rebuild an existing demo DB. So a table or column added since a user last rebuilt their demo database would otherwise never appear there, and every read of it answers 500 in demo mode only. `prepare` now runs `Base.metadata.create_all` + `sync_missing_columns` against the demo engine on every call; it is additive, so the demo data survives.
- **Demo data is no longer rebuilt on every toggle.** `POST
  /api/testing/demo/prepare` is idempotent (builds only when the demo DB is
  absent); `POST /api/testing/demo/reset` forces a rebuild and discards every
  demo-mode change for every client.
- **Vercel serverless (`index.py` → `backend/main.py` lifespan):** the `if is_vercel(): yield; return` guard (`backend/runtime.py`) MUST stay at the very top of `lifespan`, before any import that transitively pulls in `keyring` — `backend/startup.py` keeps its keyring-backed imports inside its functions for the same reason (`scraping_service` → `credentials_repository` → `import keyring`). `keyring` is intentionally absent from the Vercel `requirements.txt` (no OS keyring in the sandbox; demo mode never scrapes), so any keyring-backed import placed above the guard crashes cold start with `ModuleNotFoundError: No module named 'keyring'` → the whole function 500s with `FUNCTION_INVOCATION_FAILED` on every route (it fails in lifespan, so it takes down all routes). Regression guard: `tests/backend/unit/test_vercel_lifespan.py`
- **Vercel demo sandboxes are per-visitor and Blob-backed.** `index.py` sets `FAD_DEMO_SESSIONS=1`; the frontend sends a per-browser `X-FAD-Demo-Session` id on every request and the middleware routes demo requests to `demo_env/sessions/<id>/demo_data.db`, revalidating against Vercel Blob on every request and mirroring the whole file back after each successful write. **`BLOB_READ_WRITE_TOKEN` is required on Vercel**: without it sandboxes are instance-local, a write on one instance is invisible to reads on another, and the layout shows the amber "Demo changes are not being saved" notice (`DemoSandboxNotice`). `GET /api/testing/demo_mode_status` → `blob_configured` tells you with one curl whether the token reached the function. `vercel.json` sets `"fluid": true` so one warm instance serves a visitor's whole burst. Never enable `FAD_DEMO_SESSIONS` locally or under Playwright — the e2e suite depends on one shared demo file. Full rules: `.claude/rules/vercel_demo.md`
- **OneZero requires a Cloudflare mTLS client certificate** (since ~2026-08): its API hosts 403 with an "Attention Required" block page before login unless the request presents a client cert. The cert is bundled+shared in the OneZero app (not per-account — generic `O=One Zero` subject, no personal identifiers), so we vendor the extracted PEMs at `scraper/providers/banks/onezero_mtls/` and `OneZeroScraper.initialize()` builds an mTLS httpx client from them. If OneZero scraping starts 403ing, the cert likely rotated or expired (current one valid until 2027-08-05) — re-extract per `.claude/rules/onezero_mtls.md`. The cert is public-by-construction (extractable from the free app), so committing it exposes nothing about any account.

## Agent skills

### Issue tracker

Issues and specs live as local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), recorded as a `Status:` line in each issue file. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one root `CONTEXT.md` plus `docs/adr/`, created lazily by `/domain-modeling`. See `docs/agents/domain.md`.
