---
paths:
  - "tests/**/*.py"
  - "pytest.ini"
  - "conftest.py"
---

# Testing Standards

**~3,000 backend tests across ~170 files; the gate is 40% coverage**
(`fail_under = 40` in `pyproject.toml`). Run with `poetry run pytest`.
A targeted run needs `--no-cov` or the gate fails it (see `CLAUDE.md` → Commands).

**The suite runs in parallel.** `addopts` carries `-n auto --dist loadgroup`
(pytest-xdist), and coverage uses the `sysmon` core (`sys.monitoring`), which
traces for a fraction of settrace's cost. The full run with coverage takes
~30 s on 4 cores (it took ~3.5 min serial under settrace). Consequences:

- **A run that names one or two test files is serial by itself**
  (`tests/worker_count.py`, applied in the root `conftest.py`): starting the
  workers costs more than the tests. Three files, a directory or no path keep
  the workers; `-n 4` forces them. A single file that takes ~30 s+ serially
  belongs in `ALWAYS_PARALLEL` there.
- Pass `-n0` to run serially (`pdb`, `print` debugging, `-x` on the first
  failure in file order).
- **A test must not assume what ran before it on its worker.** Any
  module-level cache or registry a test asserts on must be emptied in
  `setup_method` (not only `teardown_method`), because the test before it
  may belong to another file. Re-importing a module (`importlib`) must also
  restore the parent package attribute, not just `sys.modules`. See
  `test_serverless_optional_deps.py::_reimport`.
- A module whose tests share an expensive `scope="module"` fixture pins
  itself to one worker with `pytestmark = pytest.mark.xdist_group("<name>")`,
  or each worker pays for the fixture (`test_vercel_entry.py`).

Frontend adds ~46 vitest files (colocated in `frontend/src`) and 45 Playwright
specs in `frontend/e2e/` — different layers, all three required before a PR.

```
tests/
├── conftest.py                    # Root: db_engine + db_session (in-memory SQLite)
├── backend/
│   ├── conftest.py                # Seed fixtures (transactions, budgets, tagging rules, etc.)
│   ├── unit/
│   │   ├── models/                # Per-model ORM tests (one file per model)
│   │   ├── services/              # Service tests (real DB, mock external deps)
│   │   ├── repositories/          # Repository tests (real DB)
│   │   ├── utils/                 # Utility function tests
│   │   ├── migrations/            # Alembic revision tests
│   │   ├── test_scraper/          # Scraper base + 2FA — prefixed to avoid the
│   │   │                          #   pytest name collision with root `scraper/`
│   │   └── test_config.py, test_vercel_lifespan.py, ...
│   ├── integration/               # Cross-layer pipelines (tagging, budget, splits)
│   ├── migrations/                # Migration-on-real-DB tests
│   └── routes/
│       ├── conftest.py            # Route-specific: db_engine (StaticPool) + test_client
│       └── test_*_routes.py       # API endpoint tests (happy paths + error paths)
└── build/                         # Packaging / installer tests
```

Frontend tests do NOT live here — vitest files sit next to their components
in `frontend/src/**/*.test.tsx`, e2e specs in `frontend/e2e/*.spec.ts`.

## Principles

| Rule | Details |
|------|---------|
| **Framework** | pytest + pytest-cov |
| **Grouping** | Always use test classes to group related tests |
| **Fixtures** | Shared in `conftest.py`, reduce code repetition |
| **Docstrings** | Every test class and function MUST have one |
| **Naming** | `test_<method>_<scenario>_<expected>` |
| **Independence** | Each test is self-contained; no test depends on another |

## Test Class Pattern
```python
class TestClassName:
    """Tests for ClassName functionality."""

    def test_method_does_something(self):
        """Verify method returns expected result."""
        ...
```

## Fixture Architecture

### Root conftest (`tests/conftest.py`)
Provides `db_engine` and `db_session` using in-memory SQLite. All unit/integration tests share this.
Engines come from `make_memory_engine(**create_engine_kwargs)`, which copies a
schema built once per process into each new connection through SQLite's
backup API (<1 ms, versus ~13 ms for `Base.metadata.create_all`). Use it for
any test that needs an empty in-memory DB with every table; call
`create_all` yourself only for a file-backed or partial schema.

### Seed fixtures (`tests/backend/conftest.py`)
Composable, function-scoped seed data — tests pick only what they need:

| Fixture | What it seeds |
|---------|---------------|
| `seed_base_transactions` | ~30 CC/bank/cash transactions across Jan-Mar 2024 |
| `seed_split_transactions` | Parent transactions + split children |
| `seed_prior_wealth_transactions` | Cash, manual investment, bank balances |
| `seed_untagged_transactions` | Transactions with no category/tag (for tagging rule tests) |
| `seed_project_transactions` | Wedding/Renovation project transactions + budget rules |
| `seed_budget_rules` | Monthly budget rules for Jan 2024 |
| `seed_tagging_rules` | Auto-tagging rules (Supermarket, Uber, Netflix) |
| `seed_investments` | Investment records + manual investment transactions |
| `sample_categories_yaml` | Categories-to-tags mapping dict (no DB) |

### Route conftest (`tests/backend/routes/conftest.py`)
Overrides `db_engine` with **StaticPool** (`make_memory_engine(poolclass=StaticPool)`, required for TestClient sharing the same in-memory DB) and provides `test_client` fixture with dependency overrides.

## Unit Test Patterns

### Service tests (real DB)
Services are tested with a real in-memory DB session + seed fixtures. Mock only external dependencies (Keyring, file I/O).

```python
class TestBudgetServiceValidation:
    """Tests for budget validation edge cases."""

    def test_validate_null_category_rejected(self, db_session, seed_budget_rules):
        """Verify null category triggers validation failure."""
        service = BudgetService(db_session)
        valid, msg = service.validate_rule(category=None, tags=["Groceries"], ...)
        assert not valid
```

### Repository tests (YAML-based repos use tmp_path)
```python
class TestTaggingRepositoryLoad:
    """Tests for loading categories from YAML."""

    def test_load_categories(self, tmp_path):
        """Verify categories loaded from YAML file."""
        yaml_file = tmp_path / "categories.yaml"
        yaml_file.write_text("Food:\n  - Groceries\n")
        repo = TaggingRepository(categories_path=str(yaml_file))
        assert "Food" in repo.get_categories()
```

### Config / user-dir isolation (already done for you)

`tests/conftest.py` runs an autouse `_isolated_app_config` fixture around
**every** test: it points `FAD_USER_DIR` at a per-test `tmp_path`, clears
`AppConfig()._base_user_dir_override` and `AppConfig._forced_mode`, starts
the demo `ContextVar` at `False`, and calls `backend.database.reset_engines()`
before and after. A session-wide `_in_memory_keyring` fixture (emptied per
test as `memory_keyring`) replaces the OS keyring. So:

- **Do not write per-file `reset_config` fixtures.** The old pattern saved
  the *resolved* `config._base_user_dir` and assigned it back — that pinned
  the singleton to the real `~/.finance-analysis` for the rest of the run
  and every later `monkeypatch.setenv("FAD_USER_DIR", …)` was ignored.
- Inside a test, `AppConfig()._base_user_dir = str(tmp_path)` or
  `monkeypatch.setenv("FAD_USER_DIR", …)` are both fine and both undone.
  Never save/restore `_base_user_dir` yourself; if you must inspect the pin,
  read `_base_user_dir_override` (instance attribute, `None` = un-pinned).
- Reset demo mode via the token from `config.set_demo_mode(...)` /
  `config.reset_demo_mode(token)`, not by assigning the `ContextVar` a bare
  value; leaks are cleaned up by the fixture anyway.
- Need a real (file-backed) DB for the engine registry? Use the yielded
  user dir: `def test_x(self, _isolated_app_config): ...` or simply call
  `database.get_engine()` — it lands in the tmp dir.

See "`ContextVar` does not cross the TestClient portal thread" in
`CLAUDE.md` → Gotchas: a route test that needs demo mode active during a
`test_client` request must send the `X-FAD-Demo` header on that request, or
pin `AppConfig._forced_mode = True` — setting the contextvar from the test
body has no effect on the request, which runs in a different thread.

## Route Test Patterns

### Happy path (uses test_client + seed fixtures)
```python
class TestBudgetRoutes:
    """Tests for budget API endpoints."""

    def test_get_monthly_rules(self, test_client, seed_budget_rules):
        """Verify GET returns seeded budget rules."""
        response = test_client.get("/api/budget/rules/2024/1")
        assert response.status_code == 200
        assert len(response.json()) == 4
```

### Error path (mock service to trigger exceptions)
```python
from unittest.mock import patch, MagicMock

class TestTransactionsRoutesErrors:
    """Tests for transaction route error handling."""

    def test_create_transaction_value_error(self, test_client):
        """Verify ValueError returns 400."""
        with patch("backend.routes.transactions.TransactionsService") as mock:
            mock.return_value.create_transaction.side_effect = ValueError("bad input")
            response = test_client.post("/api/transactions/", json={...})
            assert response.status_code == 400
```

**Key:** Mock at the route module level (`backend.routes.transactions.TransactionsService`), not the service module.

## Quality Guidelines
- **High coverage, high quality** — avoid "garbage tests" that don't add value
- Every test should have a clear purpose and meaningful assertion
- Test both happy paths and error paths (400, 404, 500)
- Use seed fixtures for realistic data rather than minimal stubs
- For route error tests, use `unittest.mock.patch` to mock services at the route module level

## Running Tests
```bash
poetry run pytest                                      # all tests
poetry run pytest --cov=backend --cov-report=term-missing  # with coverage
poetry run pytest tests/backend/unit/                  # unit tests only
poetry run pytest tests/backend/routes/                # route tests only
poetry run pytest tests/backend/integration/           # integration tests only
poetry run pytest -k "test_budget"                     # by keyword
```

## Verifying UI patches with Playwright (REQUIRED)

For any UI fix — **including small, "obvious" patches** like one-line state
changes, focus tweaks, event handler edits, dropdown/modal behavior — do not
ship the change with only type-checking and reasoning. Reasoning misses cases
that a real browser surfaces immediately (stale closures, focus traps, layout
shifts from the soft keyboard, click-outside handlers eating taps, query
invalidations remounting components mid-interaction).

**Before claiming a UI fix is resolved, you MUST:**

1. Start the dev servers (`python .claude/scripts/with_server.py -- <cmd>`
   or backend + frontend manually).
2. Drive the actual user flow with the Playwright MCP — open the page,
   enable Demo Mode (Settings → Demo Mode toggle, see CLAUDE.md; this only
   affects the current browser profile), and reproduce the exact
   interaction the user reported.
3. Confirm the broken behavior **and** that your patch makes it work
   end-to-end, not just that the affected component renders. Click through
   every step of the original repro.
4. Add a Playwright e2e spec under `frontend/e2e/` covering the flow so
   the regression can't return silently. The spec uses Demo Mode and the
   helpers in `frontend/e2e/helpers.ts`. Run it once locally
   (`cd frontend && npx playwright test e2e/<file>.spec.ts`).

5. Look at every page you touched at phone width **and** at desktop widths
   (1440px and 1920px). Desktop layout bugs — empty margins, a tiny scroll
   region in a big card, a chart that fills a third of its card, controls that
   move when a toolbar wraps — pass every functional test. See
   "Desktop screenshot sweep" below and `frontend_pitfalls.md` →
   "Desktop Layout".

### Desktop screenshot sweep

`.claude/scripts/desktop_audit.cjs` opens every page (and each budget tab) in
Demo Mode at 1920px and 1440px and saves full-page screenshots, so a layout
change can be checked across the app in one run:

```bash
python .claude/scripts/with_server.py -- node .claude/scripts/desktop_audit.cjs <out-dir>
```

Pass `--widths 1280,1920` or `--only budget,liabilities` to narrow it. Read the
screenshots; they assert nothing. Sidebar artifacts in a full-page shot are
expected — it is `position: fixed`, so it is captured only at the top.

### A prefilled picker is a placeholder until its options load

`SelectDropdown` shows its placeholder until its value is among the options it
has loaded, so a picker prefilled with a category reads "Select Category" until
the category list arrives. A spec that clicks "the" Select Category button then
matches two of them on a slow load (CI's production build) and fails in strict
mode. Wait for the prefilled picker to show its value first:

```ts
await expect(dialog.getByRole("button", { name: tx.category!, exact: true })).toBeVisible();
await dialog.getByRole("button", { name: /select category/i }).click();
```

### Running e2e specs (start both servers + sandbox browser override)

Specs need the **backend AND frontend dev servers** up. Don't start them
by hand — use the orchestrator, which boots both, waits for readiness,
runs your command, and tears them down:

```bash
# from repo root. PYTHON_KEYRING_BACKEND is REQUIRED in sandboxes/CI — see below.
PYTHON_KEYRING_BACKEND=keyrings.alt.file.PlaintextKeyring \
python .claude/scripts/with_server.py -- bash -c \
  "cd frontend && npx playwright test <file>.spec.ts --reporter=line"
```

**Keyring gotcha (sandboxes / headless boxes):** building the demo database
(`POST /api/testing/demo/prepare` or `/demo/reset`, called by
`enableDemoMode`/`resetDemoData`) ends with `seed_demo_credentials()`, which
writes credentials — and credential writes reject null/plaintext keyring
backends unless explicitly opted in. Without
`PYTHON_KEYRING_BACKEND=keyrings.alt.file.PlaintextKeyring` in the
**backend's** environment (CI sets it — see `ci.yml`), the first demo-DB
build 500s: the DB copy happens first, so most specs appear fine, but the
demo accounts never seed. The symptom is every credential-dependent spec
failing at once — Data Sources shows "No accounts connected", specs that
assert on account-backed endpoints (`yearly-budget`,
`project-category-exclusion`) fail their `res.ok()` checks, and the onezero /
scrape-all specs can't seed their throwaway accounts.

The orchestrator is hardened against the failure modes that produced
silently-invalid e2e runs in the past:

- **Port-conflict fail-fast:** before starting each server it checks the
  port with `lsof -nP -iTCP:<port> -sTCP:LISTEN` and aborts with the
  owning PID/command if anything is already bound (e.g. a dev server from
  another checkout / VS Code task). It never kills the other process —
  stop it yourself and re-run. After readiness it also verifies the
  listening PID belongs to its own child's process group and aborts if a
  stale server stole the port mid-startup.
- **Process-group teardown:** servers start in their own session and are
  stopped with `killpg` (SIGTERM, then SIGKILL after 5 s), so a
  `bash -c "cd frontend && npm run dev"` wrapper can't orphan
  npm/node/vite children.
- **Server logs:** each server's stdout+stderr goes to a temp file
  (`$TMPDIR/with_server_port<port>_*.log`); the path is printed at
  startup, and on startup failure the log tail is echoed for debugging.

**Sandbox browser-version gotcha (Claude Code on the web):** this
environment ships a Playwright Chromium build that lags the
`@playwright/test` version in `package.json`, so a bare
`npx playwright test` dies with *"Executable doesn't exist at
/opt/pw-browsers/chromium_headless_shell-<NNNN>/..."* and **`npx
playwright install` does not work here** (no network for the browser
CDN). Point Playwright at the chromium that *is* installed — the config
already forwards `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` into
`launchOptions.executablePath`:

```bash
# discover the installed full-chrome binary (NOT headless_shell, which is absent)
ls -d /opt/pw-browsers/chromium-*/chrome-linux/chrome | tail -1

python .claude/scripts/with_server.py -- bash -c \
  "cd frontend && PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/opt/pw-browsers/chromium-<NNNN>/chrome-linux/chrome \
   npx playwright test <file>.spec.ts --reporter=line"
```

CI and developer machines run `npx playwright install` and need none of
this; the env var is harmless when unset. **Verified green is the only
"verified"** — if the browser failed to launch, the spec did not run, no
matter what the exit summary scrolls past.

### Projects & parallelism (why the suite isn't one flat run)

Demo Mode itself is **per-client**: it's declared per request via the
`X-FAD-Demo` header — the backend branches on it per-client rather than on a
shared toggle, and the browser's copy of the flag lives in localStorage under
`fad_demo_mode` (see `helpers.ts`). What remains **process-global** is the
demo **database file** itself: every client that sends the header reads and
writes the same on-disk demo DB. That's why the suite still can't naively run
at `workers > 1` — parallel workers would race on the same rows in that one
file — and why two concurrent demo clients still share one demo database
(isolation is between demo and real traffic, not between one demo client and
another). The config (`frontend/playwright.config.ts`) handles this with four
projects sequenced by a shared setup:

```
demo-setup ─▶ read-only (parallel) ─▶ mutating (serial) ─▶ demo-teardown
```

- **`demo-setup`** builds the demo DB file once, via `enableDemoMode`'s
  idempotent `POST /api/testing/demo/prepare` call. This replaced the old
  per-file `beforeAll(enableDemoMode)` / `afterAll(disableDemoMode)` pattern,
  which forced a full demo-DB rebuild (file copy + date-shift over every
  table) at *every* file boundary.
- **`read-only`** holds specs that do **zero backend writes** (the
  `READ_ONLY_SPECS` list). They share the one demo snapshot safely, so they
  fan out across workers (`fullyParallel`). This is the main speedup — it
  overlaps the slow cold-cache page loads (13–25 s each) instead of paying
  them back to back.
- **`mutating`** holds everything else and runs **serially**. Two hooks, and
  they do different jobs — a new mutating spec needs both:
  - `beforeAll(() => resetDemoData())` rebuilds the shared demo DB so the
    file starts from pristine data. **This is what provides per-file DB
    isolation.** Nothing else does: `demo/prepare` is idempotent, and the
    old `beforeAll(enable)`/`afterAll(disable)` pair only rebuilt the DB as
    a side effect of a backend flag that no longer exists.
  - `beforeEach(({ page }) => enableDemoMode(page))` seeds that browser
    context's `fad_demo_mode` localStorage flag. It gives **no** DB
    isolation — it only makes the page send `X-FAD-Demo`.

  Skipping the reset produces a spec that passes alone and fails in suite
  order, which is expensive to diagnose — it is how `transactions.spec.ts`'s
  bulk-eraser test began failing after a sibling cleared the category it
  asserts on. A rebuild is ~22 ms.
- **`demo-teardown`** rebuilds the demo DB from its frozen snapshot at the
  very end (`resetDemoData()`, i.e. `POST /api/testing/demo/reset`),
  discarding whatever `mutating`'s specs wrote so the DB is pristine again.

Run it with the npm script:

```bash
python .claude/scripts/with_server.py -- bash -c \
  "cd frontend && PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/opt/pw-browsers/chromium-<NNNN>/chrome-linux/chrome \
   npm run test:e2e"
```

`npm run test:e2e` is a bare `playwright test` — it runs every project
**serially** and is always safe. read-only and mutating are both plain,
shardable projects (CI splits the spec files by recorded duration); each
spec self-heals its own browser's Demo Mode flag in its own `beforeAll` (a
no-op once the flag is already set), so they can run in any order or
interleave within a shard without one spec's teardown pulling the demo DB out
from under another. The `demo-setup` project builds the demo DB file once up
front, which also lets the `read-only` project fan out across workers safely
(no worker races to build the file for the first time).

A spec whose backend calls go straight to the API rather than through the UI
(`request.newContext()`) does **not** inherit the page's localStorage flag —
it must pass `extraHTTPHeaders: { "X-FAD-Demo": "1" }` when creating that
context, or it silently reads/writes the **real** database instead of demo
data.

**Do not make `read-only` a dependency of `mutating`.** Playwright never shards
dependency projects — they run in full in every shard — so a `mutating ->
read-only` dependency makes CI run the entire (slow, chart-heavy) read-only
project once per shard instead of sharding it. Self-healing `beforeAll`s
are what keep interleaving safe, not a project dependency.

**Why not parallel by default?** `npm run test:e2e:parallel` runs
`--project=read-only --workers=50%` then `--project=mutating --workers=1
--no-deps`. Profiling (from the Plotly era — charts are now much lighter
Recharts SVG, so these numbers are stale and worth re-measuring) showed the
suite was **CPU-bound on browser-side chart rendering**, not the servers —
the backend answers even the heaviest analytics endpoint in <1 s, and a
demo-DB rebuild is ~0.08 s. On the web sandbox (4 cores) two concurrent
Chromium instances each rendering Plotly saturated the CPU, so the parallel
read-only phase came in **slower** than serial (measured 7.3–8.4 m vs
~6.0 m) with flaky timeouts. Client-side parallelism can't beat a
per-test render cost when the box is already CPU-bound, *and* even 2 workers
against one backend saturate the serialized SQLite path. Use
`test:e2e:parallel` only where the CPU can sustain the concurrency.

**Real across-the-board parallel speedup — `npm run test:e2e:isolated`.** The
fix for the shared-backend ceiling is to remove the sharing:
`.claude/scripts/e2e_parallel_isolated.py` starts **N fully isolated
(backend + frontend) pairs**, each with its own port and its own
`FAD_USER_DIR` (hence its own demo SQLite), then runs Playwright
once per pair on its own list of spec files — each shard pinned to its backend via `BASE_URL` (browser
origin) and `E2E_API_BASE` (the env var `frontend/e2e/helpers.ts` reads for
Node-side API calls). With no shared DB there are **zero cross-shard races**,
so every shard runs concurrently and the only ceiling is real CPU cores. It
auto-picks a shard count (3 per 4 cores, clamped 2–8); override with
`--shards N`, and forward Playwright args after `--`
(`… e2e_parallel_isolated.py --shards 4 -- categories`). CI runs the
same script, each job taking its part with `--job i/N`. It needs the worktree's
`.venv` (auto-detected) and `frontend/node_modules`. Details: `e2e.md`.

**Ports are allocated, not fixed — several worktrees can run it at once.**
`--backend-port-base` / `--frontend-port-base` (env: `E2E_BACKEND_PORT_BASE` /
`E2E_FRONTEND_PORT_BASE`) set where the search *starts*, defaulting to 8100 /
5273; the allocator then walks upward to the first port it can actually bind,
prints who held the one it skipped (command, pid, and working directory — so
you can see which worktree), and pins that shard's `BASE_URL` /
`VITE_BACKEND_URL` to what it got. Nothing is killed by default: a busy port
usually belongs to a neighbouring worktree's live run. `--reclaim-ports` kills
the holders of the preferred ports instead — only reach for it when you know
they are your own orphans. Logs and JSON reports live in
`$TMPDIR/e2e-isolated-<worktree>-<hash>/`, keyed per checkout so concurrent
runs cannot overwrite each other's reports (`collect_timings` reads those back
into the committed timings file). Unit tests for the allocation logic:
`tests/scripts/test_e2e_parallel_isolated.py`.

What this does *not* isolate: CPU (N worktrees × N shards each all drive
Chromium — halve `--shards` when sharing a box) and the OS keyring's shared
`finance-analysis-app-demo` namespace.

**Vitest files share a worker unless they touch shared state.**
`vitest.config.ts` reads every test file and isolates only those that mock a
module, reset the module registry, or write browser storage, a DOM property or a
store directly (`TOUCHES_SHARED_STATE`); the rest run one after another in one
context, which took the suite from 57 s to 23 s on 4 cores. So module-level state in
`src/` outlives a test file. A test that passes alone and fails in the suite is
leaking from a file before it: reproduce with
`npx vitest run --project shared --maxWorkers=1 --sequence.shuffle.files --sequence.seed=N`,
then restore the state in the leaking file, reset it in `vitest.setup.ts`, or
extend the pattern.

**Backend test engines share compiled SQL.** `make_memory_engine`
(`tests/conftest.py`) hands every engine one statement cache; a test that builds
its own engine with `create_engine` recompiles everything it runs.

**Prefer auto-waiting assertions over `waitForLoadState("networkidle")`.** A
bare `networkidle` after navigation waits for *every* straggler request plus a
500 ms quiet window — measured ~2 s of dead wait on a warm dashboard, far more
cold. Playwright's `expect(...).toBeVisible()`, `.click()`, `.fill()`, and
`.waitFor()` already auto-wait for the specific element the test needs, so a
following `networkidle` is usually redundant. Drop it — **unless** the test
then does a *genuinely non-waiting* read, which can race the render.

Know which reads auto-wait, because it's narrower than it looks. A `locator`'s
`.textContent()`, `.getAttribute()`, `.inputValue()`, `.boundingBox()`, and
`.evaluate()` **do** auto-wait for the element to attach — so a `networkidle`
guarding one of those is already redundant and safe to drop. The reads that do
**not** wait are `.count()`, `.all()`, `.isVisible()`/`.isEnabled()`,
`locator.evaluateAll()`, and `page.evaluate()` — plus **negative** auto-retrying
assertions (`toHaveCount(0)`, `not.toBeVisible()`), which pass *vacuously*
against a page that hasn't rendered yet. Before one of those, keep an explicit
wait — best as a positive anchor (`await expect(target.first()).toBeVisible()`,
or `await expect(target).toHaveCount(n)`) rather than `networkidle`. The one
case with no safe substitute is a `.count()`/`.isVisible()` where **zero is a
legitimate answer** (a loop walking months until one has no rows, an
"if this optional banner is present" guard) — those must keep `networkidle`.
Two sweeps have trimmed 60 redundant waits this way (read-only phase ~6.8 m →
~6.0 m); the survivors are the zero-is-valid guards.

**Adding a spec to `READ_ONLY_SPECS`:** only if it performs *no* backend
writes — no POST/PUT/DELETE, no form submit, no create/edit/delete/move of
data. Opening a popover, toggling a view, switching a chart tab, and
navigation are all fine. One writing spec in that list corrupts every
sibling running in parallel, so when in doubt leave it out (unlisted specs
run serially, which is always safe). If you add a write to a spec that's
already in the list, move it out in the same change.

**Authoring gotchas that cost a debugging loop here:**
- The **Auto Tagging "New Rule" / "Apply Rules" buttons live inside a
  collapsed side panel** — click `getByRole("button", { name: /^Auto
  Tagging$/ })` to open it *before* the buttons exist. See
  `auto-tagging-service-operator.spec.ts` for the pattern.
- Helper is `navigateTo(page, path)` (not `gotoPage`); demo toggles are
  `enableDemoMode` / `disableDemoMode` from `frontend/e2e/helpers.ts`.
- Specs go **directly in `frontend/e2e/`**, not a `specs/` subdir.
- The rule editor renders mobile + desktop layout variants at once;
  filter option/button locators with `.filter({ visible: true })`.

**Never** mark a UI patch resolved on the strength of a one-line code change
plus `tsc -b`. The bug, by definition, was something static analysis missed.

**E2E test conventions:**
- Place specs under `frontend/e2e/<feature>.spec.ts`.
- Wrap related cases in `test.describe(...)`. Toggle Demo Mode in
  `beforeAll` / `afterAll` using `enableDemoMode` / `disableDemoMode`.
- Prefer role-based locators (`getByRole("button", { name: ... })`,
  `getByRole("option")`) over CSS selectors — they survive markup churn.
- For inline editors / popovers / dropdowns, assert that the panel stays
  open across mutations when it should, and that the displayed value
  updates after each selection.

### Adding a new e2e test — the cost model, and where the assertions go

The dominant cost of this suite is **cold page navigations**, not
assertions. Every `test()` gets a fresh browser context, so each test pays
its page's full cold load — on the dashboard that's ~30 s of queued React
Query requests; /budget and /investments are similar. A 2024-style suite of
tiny one-assertion tests spent ~90 % of its wall-clock re-loading the same
pages; the 2026 consolidation (149 → 84 tests) cut suite time mostly by
deleting repeat navigations, not assertions. Keep it that way:

**Default: extend an existing journey test, don't add a new `test()`.**
Every page already has a single-load "journey" test that chains its
read-only assertions (e.g. `budget.spec.ts` "tabs, month navigation, trend
chart, …on one load", `transactions.spec.ts` "table, pagination, …",
`categories.spec.ts`, `investments.spec.ts`, `data-sources.spec.ts`,
`dashboard-block-sizes.spec.ts`). If your new coverage is a read-only
check against a page that already has a journey test, append a clearly
`// --- labeled ---` block to that journey at the point in the flow where
the UI state matches. Same rule inside a new feature: N related read-only
checks = one test with N labeled blocks, not N tests.

**When a separate `test()` IS warranted** (any one of these):
- It **mutates backend state** (POST/PUT/DELETE, form submit). Mutations
  need their own test so a failure mid-journey can't corrupt unrelated
  assertions, and so the read-only journey stays eligible for
  `READ_ONLY_SPECS`.
- It needs a **different pre-boot environment**: seeded localStorage
  layout, `language=he` init script, `page.route()` stubs, a different
  viewport *at load time*. (Post-load viewport changes don't count — the
  layout is CSS/media-query driven, so resize mid-test instead of paying
  a second load; see `dashboard-block-sizes.spec.ts`.)
- Its failure mode is **noisy/flaky in a way you don't want blocking**
  the journey's clearer signal (e.g. drag-and-drop, timing-sensitive
  polling).
- The journey test is already at the size cap (below).

**When a separate FILE is warranted:** a new page/feature area with no
existing spec, a different demo-lifecycle need (credential seeding like
`onezero-resend.spec.ts`, opt-in envs like `empty-state.spec.ts`), or the
existing file has hit the cap.

**The cap — don't build mega-tests or mega-files.** A journey test should
stay under roughly **~100 lines / ~10 labeled assertion blocks**, and a
file under **~250 lines**. Past that, debugging a red test means bisecting
a wall of steps, retries replay the whole chain, and one flaky step blocks
too much signal. Split by user intent (e.g. "browse/read" journey vs.
"edit" flows), never by "one assertion per test".

**Ordering inside a journey:** put the assertions least likely to disturb
state first (pure reads → open/close panels → viewport resize → anything
that toggles persistent UI state). If a step you're adding could leave the
page in a state that breaks later blocks, put it last or give it its own
test.

**Checklist before adding a `test()` / file:**
1. Does a journey test for this page exist? → append a labeled block.
2. Does the check need its own pre-boot env or a write? → own `test()` in
   the page's existing file.
3. New page or new lifecycle? → new file (and decide `READ_ONLY_SPECS`
   membership — see above).
4. Never re-assert what the journey already covers (page loads, nav
   visible, first chart renders) — that's the duplication the
   consolidation removed.

## Verifying RTL & responsive — full coverage matrix

A "single pass at desktop English" is **not** enough. Most of our
production bugs (ellipsis chopping the wrong end, signed-number bidi
flips, layout overflows) only show up under one combination of
`(viewport, language)`. Before claiming an audit is complete, drive the
patched flow under **all four**:

|             | English (LTR)    | Hebrew (RTL)   |
|-------------|------------------|----------------|
| Desktop     | 1440 × 900       | 1440 × 900     |
| Mobile      | 375 × 812        | 375 × 812      |

Workflow:

1. Enable Demo Mode (so test data is consistent).
2. For each page in the app: drive the user flow at desktop EN, switch
   to Hebrew via Settings → Language → עברית, repeat. Resize to
   375 × 812, repeat both languages.
3. Run `audit/audit-script.js` (the programmatic auditor) on each
   matrix cell. It catches:
   - SVG paths with `NaN` (broken charts)
   - Translation-key leaks like `transactions.envelopeNamePlaceholder`
   - Signed numbers without `dir="ltr"`
   - Duplicate currency symbols
   - Document-level horizontal overflow
4. For RTL specifically, look at every element with `truncate` or
   `line-clamp` that holds dynamic data — the auditor flags ellipsis
   landing at the wrong end.

If any of the four cells surfaces an issue that the others didn't,
that's the bug class to add a regression test for.

> When changing test structure, naming conventions, or global fixtures, update this rule file.

**Markers.** `pyproject.toml` registers one pytest marker — `sensitive`
("tests that pull sensitive data from the internet"). Nothing uses it today;
tag a test with it rather than inventing a second name if you add one that
hits a real provider.
