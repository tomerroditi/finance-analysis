---
paths:
  - "frontend/e2e/**/*"
  - "frontend/playwright.config.ts"
  - ".claude/scripts/e2e_*"
  - ".claude/scripts/with_server.py"
  - "tests/scripts/test_e2e_parallel_isolated.py"
---
# Playwright e2e: Projects, Parallelism and Waiting

How the suite is organised, why it is serial by default, and how the isolated
runner makes it fast. How to write or place a test is in `testing.md`.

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
and mutating are both plain, shardable projects (CI splits the spec files over
its lanes — see below); each spec self-heals its own browser's Demo Mode flag in its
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
runs its own list of spec files on each pair, pinned via `BASE_URL` + `E2E_API_BASE`. No
shared DB → no cross-shard races → every shard runs concurrently.

**Measured 2026-09-05 on a 12-core M-series Mac (8P+4E): 72 s for 4 shards vs
~240 s serial — 3.3×.** It is the local default in the checklist above and what
CI runs: job `i` of 8 passes `--job i/8 --shards 3`, and the suite is packed over
all 24 lanes at once. A lane waits more than it computes, so the default is three
per 4 cores: on 4 cores, four lanes did twice the work of two in 1.3× the time.

**It tests a production build**, made once per run into its own log directory —
never `frontend/dist`, which a prod server on the same checkout may be serving.
Each test's fresh browser context re-fetches hundreds of modules from a dev
server (~16 % slower per test). `--dev-server` serves the source through Vite
when you want readable stack traces.

**The runner only ever drives servers it started.** A shard pinned to a
leftover server from a previous run silently tests *that* checkout's source —
specs fail here and pass in isolation, which is exactly how a stale frontend on
:5273 once broke a `toHaveCount(0)` assertion for a DOM node the current source
no longer renders. Four guards keep ownership honest: children run in their own
process group (`start_new_session`) and are torn down with `killpg`, so no
child outlives its parent; **ports are
allocated, not assumed** — 8100/5273 are only where the search starts
(`--backend-port-base` / `--frontend-port-base`, or `E2E_BACKEND_PORT_BASE` /
`E2E_FRONTEND_PORT_BASE`), and the allocator walks up to the first port it can
*bind*, naming who held the one it skipped, so **several worktrees can run the
suite at once**; Vite is launched with `--strictPort`, so a taken port is a
hard exit rather than a silent fall-forward to 5277+, and a server that loses
the probe-to-bind race is retried on fresh ports (`--bypass-lock` is
there because Vite 8.4+ otherwise refuses a second server per checkout); and readiness means *our*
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
enabled. A lane can be no shorter than its longest spec file, so split a file
that grows past ~15 s. The config sets `serviceWorkers: "block"` because the
production build's PWA worker would otherwise serve `/api` reads from its
cache. Every direct-to-backend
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
