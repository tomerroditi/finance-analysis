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

**Prod runs in one of two modes — check which before you start, stop, restart or read it.** By default the user runs `./start.sh prod` in a terminal. A Windows machine may *optionally* run it as a boot task instead (`FinanceAnalysisProd`, registered by `.claude/scripts/windows_autostart.ps1 install`): a background process with no terminal, logging to a file, stopped and started through Task Scheduler. `powershell -ExecutionPolicy Bypass -File .claude\scripts\windows_autostart.ps1 status` says which mode this machine is in; `.claude/rules/prod_server.md` says what to do in each.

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
- **Rules:** `.claude/rules/` — detailed architecture docs covering services, repos, scraper, frontend (i18n, responsive, PWA/offline cache), testing, savings-goal allocation (`savings_goals.md`). Each has `paths:` frontmatter and loads automatically when you open a file it covers; `general.md` is always on and indexes the rest. **A shell read (`cat`, `sed`, `grep`) does not reliably load them** — open the rule yourself before changing an area it covers
- **Skills:** `.claude/skills/` — `scraper-development` (build a new provider), `demo-data-generation` (regenerate the demo DB), `israeli-salary-knowledge` (payroll/pension/KH reference), `sync-upstream-scraper` (port upstream scraper changes; user-invoked only)
- **Data Flow:** `frontend/src/components/dataflow/` — comprehensive map of all features and how data flows through the system (sources → ingestion → processing → storage → management → analytics → frontend). `dataFlowContent.en.ts` carries the prose and is the file to read for a quick overview of the entire application; `dataFlowData.ts` holds only the structure (which nodes exist, what connects to what) and `dataFlowContent.he.ts` mirrors the English. Adding a node means touching all three — `dataFlowContent.test.ts` fails if they drift, because nothing at runtime does (a node missing from a locale silently renders its raw id).

## Key Conventions

- **Transaction amounts:** negative = expense, positive = income or refund
- **Non-expense categories:** Ignore, Salary, Other Income, Investments, Liabilities
- **Service names:** frontend/API use plural (`banks`, `credit_cards`, `cash`, `manual_investments`) — the `Services` enum in `backend/constants/providers.py` is canonical; table names may differ (`credit_card_transactions` table vs `credit_cards` service)
- **Tags stored in budgets:** semicolon-separated (`"tag1;tag2;tag3"`). Deleting a category deletes its budget rules (a project included); deleting a tag drops it from them, and a rule left with no tag goes
- **Budget kinds:** monthly, yearly, project (`budget_rules.period_type`, never inferred). Every rule write goes through `BudgetRuleStore` (`backend/services/budget/rules.py`). Read `.claude/rules/budget.md` before changing any budget code.
- **`/budget/analysis` lists each row once:** the Total Budget entry's `data` is empty whenever another entry exists (every pool row is already under its rule or Other Expenses; a total-only month keeps its rows), and the response carries `uncategorized_count` / `uncategorized_amount`. The Monthly tab's month list is the union (`components/budget/monthTransactions.ts`, which also reads a pre-change cached response), and the Overview reads its monthly attention rows off the analysis instead of `/budget/alerts`.
- **One claim ledger behind every budget figure:** `backend/services/budget/ledger.py` gives each expense row one budget month and one owner; every tab, the trend and the Overview aggregate from it. Never compute a budget figure another way.
- **Closed projects and yearly envelopes** (`budget_rules.is_closed`) are kept, not deleted: they leave the Overview and its alerts, but their spend still counts and they go on claiming it.
- **Project ↔ monthly/yearly category exclusion:** a category can't be both project-owned and used by a monthly/yearly rule — the new-project category picker (`GET /budget/projects/available`) filters out any category already claimed by a monthly/yearly rule, and monthly/yearly rule creation blocks categories already claimed by a project. Existing overlaps (e.g. from data predating this rule) surface via `GET /budget/category-conflicts` as a chip in the Budget page's `BudgetNoticeLine` — non-blocking, dismissible.
- **Tagging rules:** no priority and no ranking — a transaction matched by rules that assign different pairs stays as it is. `apply?overwrite=true` resets hand-tagged rows too. The overlap test exists twice (`backend/services/tagging_rule_overlap.py`, `components/transactions/ruleOverlap.ts`) and must stay the same. Read `.claude/rules/tagging_rules.md` before changing any of it.
- **Navigation is four sections:** Today, Spending, Wealth, Setup — `frontend/src/components/layout/navigation.ts` (`NAV_SECTIONS`) is the one list the desktop sidebar, the phone's bottom tab bar + top-bar page tabs, and the command palette (`CommandPalette.tsx`, Ctrl/Cmd+K) all read. A new page goes there. There is no mobile drawer. Wealth opens on `/wealth` (`pages/Wealth.tsx`): net worth, investments, pension savings and debt side by side — deliberately not summed, since a study fund is both a policy and an investment and debt is not netted out of net worth — above the net-worth history. Settings is a page of Setup (`/settings`, `pages/Settings.tsx`), not a popup; it also holds the dashboard-card layout.
- **The Pension Savings page is folded by default:** `pages/Insurances.tsx` shows one headline card (`PensionHeadline`: saved so far, expected monthly pension, monthly deposits, this year's earnings), then a row per fund (`FundCard`: name, kind, balance) beside plain-language topics (`PensionExplainers`: retirement forecast, cover, costs, deposits, investment tracks), each closed to a one-line answer. Below `lg` funds and topics take turns behind two tabs. A new pension figure goes inside a fund or a topic, not on the page at rest.
- **The dashboard's "Needs you" list** (`components/dashboard/NeedsYouSection.tsx`, pinned under the KPIs) gathers every waiting decision — untagged transactions, pending recurring charges, budget alerts, open refunds, stale accounts — from reads the page already makes; absent when nothing waits. A row never leaves the dashboard: it opens a dialog over it — `TagReviewDialog` (the tagging queue), `RefundsDialog` (the whole Refunds view), `BudgetAlertsPopup`, `StaleSourcesDialog` (sync each overdue account, one-time code included) — and recurring charges bring up their own card (`/?card=recurring`). A new kind of "waiting on the user" state belongs there, not in a new badge. The navigation's counts (untagged transactions, accounts due a sync) must be answered on the page they lead to: the phone's page tabs repeat the count on the page it is about, and Data Sources opens on a notice with "Sync now" and marks each overdue account (`isStaleScrape`, `utils/lastScrapes.ts`). Dismissing that notice (`useStaleSources`, per browser) clears the navigation count and the "Needs you" row with it, never the account's mark, and lapses for an account when a later sync of it fails (`last_failed_date`) or once it syncs.
- **Untagged transactions are reviewed one at a time** in `components/transactions/TagReviewQueue.tsx` (`/transactions?review=1`, the banner's "Review one by one"): the queue is a snapshot taken at open, suggestions come from a matching tagging rule first and then the merchant's earlier tags (`tagSuggestions.ts`), and "Always tag this merchant like this" grows the rule that owns the pair or creates one — matching on an editable "description contains" text that starts as the whole description, can be trimmed to the merchant, and must stay part of that transaction's description (the dialog shows how many transactions it reaches). A text that conflicts with another rule is caught in the browser before saving (`ruleConflicts.ts` runs the backend's own test), named, and offered only fixes that leave the two rules apart *on their filters*, not just on today's rows: the full description, excluding the other rule's texts (`not_contains`, the other rule untouched), or a split by amount or by account applied to **both** rules — offered only when the other rule keeps everything it matches today. A rule that merely could overlap others on a future charge saves; the note under it (`PossibleOverlapNote`) names only the *likely* ones (`findLikelyOverlaps`: the two rules' description texts contain one another or share a word, or one of them names no description at all) — any two "contains" rules could overlap, so naming them all was noise. The manual rule editor (`RuleEditorModal`) shows the same note once a category and tag are picked, and a warning naming the rules that already tag one of its previewed transactions, before the save is refused.
- **The desktop table's occasional row actions live in a labelled menu:** a `TransactionsTable` row shows Edit, its refund/link state and one "More actions" button (`components/transactions/RowActionsMenu.tsx`, portaled and positioned with `useAnchoredPanel`); Clear, Split, Link to a savings goal and Delete are `menuitem`s behind it. A new rarely-used row action goes in the menu, with its name.
- **Phones list transactions with the feed, not the table:** below `md` the Transactions page renders `RecentTransactionsFeed` (`embedded fullPage`) with a search box and a Filters button above it; `TransactionsTable` is desktop-only. Both filter through `useTransactionFilters` and the same `FilterPanel` (account, category, tag, an expenses / income toggle, an amount range matched by size whatever the sign, date range), so a filter means the same thing on either; `?q=` seeds the search on both.
- **Themes:** dark (default) and light, `hooks/useTheme.ts` (`fa.theme` in localStorage, `data-theme` on `<html>`, applied in `main.tsx` before first paint). The light palette is one block in `index.css`; colour a new element with the CSS variables (`--surface`, `--text`, `--text-muted`…) or Tailwind tints, never a hardcoded dark hex, or it will not follow the theme.
- **Split transactions:** original stays in main table, splits in `split_transactions`, merged in service layer. A part is tagged on its own through `PUT /transactions/splits/{split_id}` (`split_ids` in a bulk tag); the amount of a split transaction cannot change until the split is undone. A budget month move or refund on the whole transaction reaches its parts (`get_override_map`, `_share_over_parts`). Every merged split part carries its parent's `parent_unique_id` / `parent_category` / `parent_tag` / `parent_amount`, so the part never loses the tag it came from. The two over-time breakdowns (`/analytics/expenses-by-category-over-time`, `/analytics/income-by-source-over-time`) report per period `split_from: {series: {parent series: amount}}` — the money a split carried onto a series from a parent labelled otherwise. The Income & Expenses card reads it two ways (`splitOrigins.ts`): a tooltip line "split from <parent> · ₪X" by default, and a **"By original tag"** toggle that draws that money back under its parent as a pseudo-series hatched in the split tag's colour (period totals unchanged). The transactions table marks a part with `SplitPartBadge`, which lists the parent and its sibling parts. Display only, one level deep. The split dialog takes plain positive amounts — an expense's parts are all spending, an income's all money in — and puts the parent's sign back when it sends them (`components/modals/splitAmounts.ts`); each part's "Fill leftover" sets it to whatever the other parts leave.
- **Transaction notes:** every transaction can carry one note of the user's own — a `note` column on each transaction table (`TransactionBase.note`, `NOTE_MAX_LENGTH = 100`, migration `c4e6a8b0d2f3`), so it travels with the row through every read and dies with it. Written through the ordinary `PUT /transactions/{id}` (`note`; `""` clears it; whitespace collapses to one line; more than 100 characters is a 400) on scraped rows as well as manual ones. A scraper never writes it, and a pending row reported again keeps it (`_reconcile_pending_rows` updates the stored row in place, so its id, tag, note, budget month and goal link all stay). **A note is on the whole transaction:** every split part carries its parent's, and a part's note is written to the parent — `utils/transactionNote.ts` (`noteTarget`), which is why budget rows now carry `parent_unique_id`. One hook writes it from anywhere, `hooks/useTransactionNote.ts`: it answers on click by walking every cache that lists rows (`writePlans.ts` → `patchTransactionNote`: transaction lists, every budget payload, refund links) and refetches nothing (`only: []`) — a note feeds no figure. Where it shows: a line of its own under the row in the desktop table (`transaction-note-row` — centred under a short description, running on in full when long; click it, or "Add a note" in the row menu, for `TransactionNoteModal`); one truncated line in a feed row, and in full as the first line of the open row's actions panel (`TransactionNote`, with "Note" among the action chips when there is none); a `NoteField` in the edit and create dialogs; the tag-review card; the link-refund pick list. The search box matches notes on both the table and the phone. The note on a refund's "received" line *is* that incoming transaction's note (the old `refund_source_notes` table was folded into the column); a pending refund's own `notes` — about the refund being awaited — is a separate thing.
- **A linked refund carries its purchase's tag:** `RefundTagAlignmentService` (`backend/services/refund_tag_alignment.py`). `POST /pending-refunds/{id}/link` refuses a refund tagged apart from the purchase unless the caller passes `retag=true` (the link dialog asks first); retagging moves the whole refund when the link covers it, otherwise carves the linked part into a split and pins the link to it (`refund_links.refund_split_id`) — a multi-purchase refund ends up one part per purchase plus a leftover that keeps its own tag. Retagging a purchase (any tag write, tagging rules included) cascades to its linked refunds and the reply counts them in `refunds_retagged`, which the frontend toasts; tagging rules, even with `overwrite`, never touch a linked refund. Splitting or re-splitting a refund pins its links to the parts they cover (`pin_links_to_parts`), reverting unpins them; neither deletes one. Links made before this rule surface through `GET /pending-refunds/tag-mismatches` as a chip on the Refunds view, fixed by `POST .../tag-mismatches/fix` after a preview
- **The Refunds view is a to-do list, not a ledger:** `components/transactions/RefundsView.tsx` (the Refunds tab of `/transactions`, rendered on the page background rather than inside the table's card) opens on **Waiting** — one `RefundCard` (`components/transactions/refunds/`) per open refund, showing what is still owed, what came back, how long it has waited and its note in full, with nothing behind a hover or an expand — and keeps resolved/closed refunds under **History**, folded to a line (a closed one reads as what happened to the money: "partly refunded" or "not refunded", with what never came). A refund whose money looks like it has arrived carries that transaction on its card ("This may be your refund") and links it in one click: `refunds/refundMatching.ts` (`suggestMatches`, also what ranks the link dialog's pick list) reads the cached merged transaction list and matches on the exact amount still owed, the purchase's merchant, a description like a refund already linked (the next instalment) or the purchase's category within 120 days — never money dated before the purchase, and one transaction is offered to one refund only. "Not this one" is a per-browser dismissal (`fad_refund_suggestions_dismissed`). Linking goes through `hooks/useLinkRefund.ts`, shared with `LinkRefundModal`, which owns the retag prompt. Close and "Stop tracking" (cancel) live in the card's labelled menu, each saying what it does to the budget. An incoming transaction linked for only part of its amount is listed above the cards ("Refund money not matched to a purchase", `refunds/LeftoverMoney.tsx`) only while such money exists — there is no permanent sources rail. Most such remainders were never refunds (the rest of a salary or a reimbursement), so each can be dismissed ("Dismiss — not a refund", a bordered button like every action in the section), or all at once: `PUT /pending-refunds/refund-sources/dismissed` records it per source transaction in `refund_leftover_dismissals` (server-side, so it holds on every device), `GET /pending-refunds/refund-sources` reports it as `leftover_dismissed`, and it changes nothing but the offer — the transaction stays linkable by hand. Dismissed remainders fold to a count and can be restored.
- **Savings goals:** a goal is a **virtual earmark** over money already in the tracked bank and cash accounts — never added to net worth, never invested (goals are **cash earmarks only**; investment goals were removed in `2a03db5febd7`). A goal holds **what you put into it** — dated, signed `savings_goal_entries` ("Add money" / "Take out") — **plus the income its saved-into rule or income links claim, less the spending its spending rule or links pay for** (refunds net; card purchases count). **Free cash** = bank + cash − everything the goals hold. **Nothing moves on its own and nothing restates the past** (since 2026-10, migration `31ce8f3f673d`, which replaced the automatic surplus waterfall and carried its allocations over as `migrated` entries so every goal kept its balance): a goal changes only because you moved money or a transaction tied to it happened. A goal with income of its own may spend ahead of it (`owed`, repaid as the income lands); any other goal pays only with what it holds and the rest of a bill is free cash's for good. Free cash can go **negative** (red, with the shortfall) — the card offers a one-click **"Cover it"** that applies `cover_plan` (lowest in the list gives back first, never more than a goal holds) only after you confirm; waiting for income is the other way out. Each goal can carry a `monthly_amount`; the card suggests the month's remainder (`suggested_this_month`, or what the target date needs) and "Fund" / "Fund all" put it in, top of the list first, never past free cash. List order (priority) only orders "fund all" and the cover plan. The target date is a deadline, not a window (past it and short: "short · target date passed", `is_past_due`); the start month bounds what rules and links claim. Closing hands a goal's money back as a `close` entry, reopening restores it. Only incoming money can be a contribution link — setting money aside is an entry. One income can feed only one goal. The dashboard card is default-visible as of layout `v5` (`useDashboardLayout.ts`); its month-by-month panel (`GET /savings-goals/timeline`) is **collapsed by default** and fetches nothing until opened, with Monthly (each goal's change) / Cumulative (month-end balance) bars, free cash stacked on top, and a **clickable legend** (click hides, double-click isolates, the y-axis refits). The goal list **scrolls in place** past ~26rem only once the cap hides about a row (`useScrollCap`; `.claude/rules/frontend_pitfalls.md` → "Capped Scroll Regions"). **Above the goals the card shows this year's net worth growth** (`NetWorthGrowthSection`, `GET /savings-goals/yearly`, `PUT /savings-goals/yearly/{year}/target`, table `yearly_savings_targets`): net worth now less the end of last year, read off the Net Worth card's own series (`AnalysisService.get_net_worth_growth_by_year`; debt not subtracted), split into what was put aside and what the investments earned, against one target per year, with past years as small bars. The part of it goals still hold is the blue end of the bar, and **"Left after goals"** is the growth without it; what a goal's tagged purchases already paid for has left net worth, so it is not subtracted again, and money put into a goal in earlier years is not this year's growth. **A goal's row shows only its progress and its "Fund" button**; a tap opens it (one at a time) for Add money, Take out, its entries and a labelled menu (Edit, Move up / down, Close, Delete), and finished goals (closed, or filled and spent) fold into one line. The parts live in `components/dashboard/goals/`. Once a goal pays for something its row headlines what it saved (not what is left), adds "X left to spend", and draws the spent part of the bar striped in the goal's color. Full rules: `.claude/rules/savings_goals.md`
- **Automatic sync is a per-account schedule worked as a queue:** `sync_schedules` (default weekly at 09:00, `GET/PUT /api/sync-schedules`, the chip on each Data Sources card) says when each account is due — its last success + interval, at or after its hour; a failed attempt retries the next day; a never-synced account waits for its first manual sync. `backend/services/sync_scheduler.py` ticks every minute in real mode only (off under `FAD_DISABLE_SYNC_SCHEDULER=1`, which the test suite sets) and `pick_next` starts at most one scrape at a time: nothing while any scrape (manual included) is working, accounts whose provider can never ask for a code first, code-needing ones last and never two at once (a OneZero account holding a stored long-term token counts as code-free) — while one is parked on its code, a no-code account may still run beside it, so the queue never waits on a person. An automatic sync that parks on its code sends a Web Push (`backend/services/push_notification_service.py`, VAPID key in `<user dir>/vapid_private.pem`, subscriptions in `push_subscriptions`, enabled per device in Settings → Notifications; `frontend/public/push-sw.js` is imported into the generated worker). No browser lets a web notification take typed input, so the notification opens `/data-sources?otp=<process_id>`, which `OtpPrompt` (mounted in `Layout`) turns into the code dialog (`autocomplete="one-time-code"`). The wait ends at the 5-minute scrape timeout.
- **Recurring charges, the cash-flow forecast and the insight cards** share one detection module and one set of baselines (medians of complete months, never means; staleness per account from the scrape trail, never from the last transaction). Only charges the user confirmed are acted on. Read `.claude/rules/recurring_and_forecast.md` before changing any of the three.
- **A loan its payments cleared is paid off by itself:** `LiabilitiesService._enrich_with_calculations` reads a liability whose payments cover its whole schedule as `is_paid_off` on its last payment's date — derived on read, never stored, so untagging a wrong payment opens it again; a date the user closed it on wins, and a pension-policy loan (`insurance_loan_key`) waits for its provider. `fully_repaid` says so to the card, which then offers no Reopen; `last_payment_date` prefills the closing dialog. The Liabilities page opens on one headline (open debt, or what the paid-off loans came to), and `UntrackedLoans` offers a loan for every Liabilities tag that has payments but no liability.
- **Whatever follows prime re-prices itself:** the sync scheduler checks the Bank of Israel rate daily (`RatesService.bring_up_to_date`). A prime-linked or variable *loan* needs nothing more — its schedule is computed on every read, and `PUT /liabilities/{id}` can change `loan_type`, which re-prices the loan over its whole history (its analysis has a Rate History tab). A prime-linked *investment* — a bank deposit (type `deposit`, the Pakam) starts out as one — stores `calculated` snapshots, rebuilt on that daily check, on create, and when its rate terms change; they are dropped when it stops following prime. Compounding restarts from every manual or scraped balance, so a balance the user recorded is never grown past.
- **Early-retirement calculator (`backend/services/fire/`):** a clone of a reference calculator, proven against recorded answers. Several constants are counter-intuitive on purpose: read `.claude/rules/early_retirement.md` and `research/zeke_retire_calc/notes/` before changing any.

## Code Style

- Python: type hints on every parameter and return, NumPy-style docstrings on every module, public class and function — enforced by ruff (`ANN` + `D` rules in `pyproject.toml`), which `tests/backend/unit/test_code_quality.py` and the CI backend job run over `backend/`
- TypeScript: strict mode, no unused locals/parameters
- Tests: always use test classes, every test needs a docstring
- Dialogs: build on `<Modal>`, which locks the page and scrolls its own body. A hand-rolled `fixed inset-0` overlay must do the same — `useScrollLock`, `modal-overlay`, a capped panel, a `min-h-0 overflow-y-auto overscroll-contain` body — or a tall dialog gets clipped and scrolling it moves the page behind (`frontend/src/modalScrolling.test.ts` enforces it; `.claude/rules/frontend_pitfalls.md` → "Dialogs Scroll Themselves")
- Back button: every overlay calls `useBackToClose(open, close)` beside `useScrollLock` (`<Modal>`, `SelectDropdown`, `MultiSelect` already do), so Back closes it instead of leaving the page; URL state is derived on every render, never copied into `useState` at mount (a same-page link and Back don't remount); a link that opens something (`?review=1`) runs once per history entry (`consumeNavigationIntent`); drill-downs push, tab switches and redirects replace (`frontend/src/backButton.test.ts`, `e2e/back-button.spec.ts`; `.claude/rules/frontend_navigation.md`)
- Same place after Back or a refresh: `useScrollRestoration` (in `Layout`) restores the scroll per history entry; filters, a table's page and other view state the URL lacks use `useEntryState`, not `useState`; never `window.scrollTo` around a `navigate` (`e2e/scroll-restoration.spec.ts`; `.claude/rules/frontend_navigation.md` → 5)
- Search boxes: `inputMode="search"`, `enterKeyHint="search"`, `autoComplete="off"`, never `autoFocus`, focused from code only off touch screens with `preventScroll: true`, and a search box in a floating panel positions it with `useAnchoredPanel` — or the phone keyboard makes the screen jump (`frontend/src/searchBoxes.test.ts` enforces it; `.claude/rules/frontend_pitfalls.md` → "Search Boxes and the On-Screen Keyboard")
- Number boxes: a form that holds a number uses `<NumberInput>` (`components/common/NumberInput.tsx`), never `<input type="number" value={n}>` with `Number(e.target.value)` — an emptied box then stores `0`, React writes it back, and typing 300 gives "0300" (`frontend/src/numberInputs.test.ts` enforces it; `.claude/rules/frontend_pitfalls.md` → "Number Boxes Keep What Was Typed")
- Text sizes: pick a role, not a size — `type-page-title`, `type-section-title`, `type-card-title`, `type-item-title`, `type-label`, `type-hero`, `type-figure`, `type-stat` (utilities in `index.css`), otherwise `text-sm` / `text-xs` / `text-2xs` (11px, the smallest). Never `text-[13px]`, `font-black`, a bare `uppercase`, or a size beside a role (`frontend/src/typeScale.test.ts` enforces it; `.claude/rules/frontend_components.md` → "Type Scale")
- Design: only colour variables `index.css` defines, white text on `--primary-solid`, every `<label>` tied to its control, motion ≤ 300ms and never on a page itself (`frontend/src/designRules.test.ts` enforces these); numbers in tables align to the right in both languages, Delete sits apart from Edit, an empty state carries its own button, labels in sentence case (`.claude/rules/frontend_design.md`)
- Cards fill their row: a card or control strip in a page's column of cards is `w-full`, with its label inside it and its content spread across it — never a small box parked at one end of an empty row (`.claude/rules/frontend_pitfalls.md` → "Cards Fill Their Row")
- Loading is not empty: an empty-state message ("No projects found", "No data") renders only once the query feeding it has settled — while it is `isPending`, show `<LoadingSpinner />` (`components/common/LoadingSpinner.tsx`) or the page's skeleton. A defaulted `const { data = [] } = useQuery(...)` is the usual way this breaks (`.claude/rules/frontend_pitfalls.md` → "Loading Is Not Empty"; `frontend/e2e/loading-states.spec.ts`)
- No business logic in routes or components — services handle all logic
- No direct DB access outside repositories
- No raw axios calls in components — go through `frontend/src/services/api.ts`
- No obvious comments, no dead code
- Commits: Conventional Commits (Commitizen)

## Branch & PR Workflow

- **PRs target `main`.** Feature branches branch off `main` and merge back into `main`. CI on a PR to `main` runs backend pytest, frontend lint/build/vitest, **the full 6-shard Playwright e2e suite**, and the Schemathesis API-fuzz job — unless the PR is knowledge-only (`**/*.md`, `docs/**`, `.claude/rules/**`), which starts neither `ci.yml` nor CodeQL (`paths-ignore`). The merge triggers `release.yml`: commitizen bumps the version and builds the Windows installer + GitHub release. macOS bundles are no longer built in CI — see `.claude/rules/installation_and_updates.md`.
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

**Before writing or debugging an e2e spec, read `.claude/rules/e2e.md`.** The
essentials: all specs share one demo database, so every mutating spec calls
`resetDemoData()` in its own `beforeAll`, only a spec with zero backend writes
may join `READ_ONLY_SPECS`, `workers` stays 1 in `playwright.config.ts`, direct
API calls go through `API_BASE` from `frontend/e2e/helpers.ts`, and a wait is a
positive anchor rather than `networkidle`.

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

When smoke-testing UI changes in the browser, **enable Demo Mode first** (toggle on the Settings page — Setup → Settings in the sidebar). Demo Mode is per-client: the toggle only affects the current browser profile (it sets a localStorage flag sent as the `X-FAD-Demo` header), so it switches that browser to a separate demo database with pre-built sample data without touching real financial data or any other client on the same backend. Remember to disable it when done.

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
- **Writes:** every write is a mutation; it cancels the reads that predate it, answers on click where the cache can predict the result, and may name a `RefreshPlan` (what to refetch first, what to skip) instead of invalidating on its own. No failure is silent. Read `.claude/rules/frontend_writes.md` before adding or changing one.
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

- **Provider policy IDs are display strings, not stable keys.** Run any incoming one through `scraper/utils/policy_ids.py` (`normalize_policy_id` to store, `policy_id_key` to match) and never rewrite a stored one. The Pension Clearing House (`mislaka`) supersedes HaPhoenix (`hafenix`) and adopts its policies. Read `.claude/rules/insurance_policies.md` before touching either.
- **`unique_id` is a per-table auto-increment** — bank #5 and credit-card #5 are different transactions. Never key merged/cross-table data by bare `unique_id`; always pair it with the table (`source` / `source_table`). See `.claude/rules/backend_repositories.md` → "unique_id Is Per-Table"
- Passwords stored in OS Keyring, never in YAML or code. Non-sensitive credential fields (usernames, ID numbers, card digits) are Fernet-encrypted in the DB (`backend/utils/crypto.py`, key in the OS Keyring); the legacy `credentials.yaml` is deleted on startup after migration. All keyring access goes through `backend/utils/keyring_store.py` — never import `keyring` directly elsewhere
- **A long secret is several keyring entries.** Windows Credential Manager refuses a credential over 2560 bytes — 1280 characters as keyring writes them — with `(1783, 'CredWrite', 'The stub received bad data')`, which is how OneZero's long-term token went unsaved on Windows and every sync asked for an SMS code. `keyring_store.set_secret` stores a value over 512 characters as `<name>::chunk<i>` entries behind a manifest (`fad-keyring-chunked:v1:<n>`) under the name itself, on every backend; `get_secret` / `delete_secret` follow the manifest, and `backend/uninstall/cleanup.py` mirrors it. Short secrets are one plain entry as before, and a long value an older build wrote whole (macOS) still reads
- Insecure keyring backends (null/plaintext) are rejected on credential writes — CI/sandboxes opt in via `PYTHON_KEYRING_BACKEND` or `FAD_ALLOW_INSECURE_KEYRING=1`
- **API access control** (`backend/utils/auth.py` + middlewares in `backend/middleware/security.py`): every request needs an allowlisted `Host` header (DNS-rebinding guard; extend via `ALLOWED_HOSTS` env, `*` disables the Host check only — never the CSRF Origin check); non-loopback clients — and loopback requests a local reverse proxy relayed (any `X-Forwarded-*` / `Forwarded` / `X-Real-IP` / `Via` / `CF-Connecting-IP` / `True-Client-IP` / `Tailscale-User-Login` header; raw TCP forwarders like `ssh -L` are undetectable, so never use one) — need `Authorization: Bearer <token>` (or the browser cookie below) on `/api/*`, except a `tailscale serve`-relayed request whose `Tailscale-User-Login` is in `TAILNET_ALLOWED_USERS` **and that arrived on the `TAILNET_INGRESS_PORT` listener** (`./start.sh prod` sets both — the owner's login, and a second loopback port that `.claude/scripts/serve_app.py` opens and only `tailscale serve` targets, so another local proxy can't relay a forged identity — and runs uvicorn with proxy headers off so the peer stays loopback) (token from `FAD_API_TOKEN` or `~/.finance-analysis/api_token`; a browser opens `/?apiToken=<token>` once and `exchange_share_link_token` answers with a redirect and an HttpOnly `fad_remote_session` cookie derived from the token, so the token never enters `localStorage` or any script — keep `apiToken` in the service worker's `navigateFallbackDenylist`, or the cached shell swallows the link). `./start.sh prod` now binds 127.0.0.1 — expose with `BIND_HOST=0.0.0.0`, which auto-generates the token and prints the tokenized URL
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
- **A demo DB built by an older version keeps that version's schema.** Startup migrations (`create_all` + `alembic upgrade`) only ever run against the database the process opened — the real one — and `POST /api/testing/demo/prepare` deliberately does not rebuild an existing demo DB. So a table or column added since a user last rebuilt their demo database would otherwise never appear there, and every read of it answers 500 in demo mode only. `prepare` runs `_bring_schema_up_to_date` (`backend/demo_setup.py`) against the demo engine on every call: it adds what is missing, drops `RETIRED_COLUMNS` and backfills the classifying columns, so the demo data survives.
- **Demo data is no longer rebuilt on every toggle.** `POST
  /api/testing/demo/prepare` is idempotent (builds only when the demo DB is
  absent); `POST /api/testing/demo/reset` forces a rebuild and discards every
  demo-mode change for every client.
- **Vercel (hosted demo):** the `if is_vercel(): yield; return` guard MUST stay at the very top of `lifespan` in `backend/main.py`, before any import that pulls in `keyring`. Never enable `FAD_DEMO_SESSIONS` locally or under Playwright. Full rules: `.claude/rules/vercel_demo.md`
- **OneZero's long-term OTP token is read back from the keyring:** `CredentialsRepository.get_credentials` merges `otpLongTermToken` in beside the password (the adapter's `_persist_refreshed_otp_token` had been writing it after every SMS login while nothing read it, so every scrape asked for a new code). A stored token OneZero rejects falls back to the SMS flow once (`OneZeroScraper.login`), and the new token replaces it. Only the scrape path reads `get_credentials`, so the token never reaches the browser
- **OneZero requires a Cloudflare mTLS client certificate** (since ~2026-08): its API hosts 403 with an "Attention Required" block page before login unless the request presents a client cert. The cert is bundled+shared in the OneZero app (not per-account — generic `O=One Zero` subject, no personal identifiers), so we vendor the extracted PEMs at `scraper/providers/banks/onezero_mtls/` and `OneZeroScraper.initialize()` builds an mTLS httpx client from them. If OneZero scraping starts 403ing, the cert likely rotated or expired (current one valid until 2027-08-05) — re-extract per `.claude/rules/onezero_mtls.md`. The cert is public-by-construction (extractable from the free app), so committing it exposes nothing about any account.

## Agent skills

### Issue tracker

Issues and specs live as local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), recorded as a `Status:` line in each issue file. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one root `CONTEXT.md` plus `docs/adr/`, created lazily by `/domain-modeling`. See `docs/agents/domain.md`.
