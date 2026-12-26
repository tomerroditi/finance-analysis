---
paths:
  - "index.py"
  - "vercel.json"
  - "scripts/vercel_ignore_build.sh"
  - "backend/demo_sessions.py"
  - "backend/utils/vercel_blob.py"
  - "frontend/src/services/demoMode.ts"
---
# Vercel demo — per-visitor sandboxes

The live demo (`finance-analysis-fawn.vercel.app`) is a single Python
serverless function (`index.py` → `backend/main.py`) that pins demo mode
process-wide and serves SQLite out of `/tmp`. Serverless `/tmp` is
per-instance and discarded on recycle, so for a long time every visitor
shared one copy and lost their edits whenever the function went cold. That
is what `backend/demo_sessions.py` fixes.

## How it works

- **Identity.** The frontend mints a random id once per browser
  (`fad_demo_session` in localStorage, `services/demoMode.ts`) and sends it
  on every request as `X-FAD-Demo-Session`. It is sent even when the stored
  Demo Mode flag is off, because the Vercel deployment forces the mode
  server-side and never sets that flag.
- **Isolation.** With `FAD_DEMO_SESSIONS=1` (set by `index.py`) the
  `resolve_demo_mode` middleware binds a validated id into
  `AppConfig._demo_session_ctx`; `AppConfig.get_user_dir()` then resolves to
  `demo_env/sessions/<id>/`, so the visitor gets their own `demo_data.db`.
  The engine registry is keyed by path, so nothing else changes. A request
  with no id (curl, malformed header, storage-less browser) keeps the shared
  ephemeral copy exactly as before.
- **Seeding.** `index.py` prepares the shared demo DB at cold start (copy +
  date shift + hishtalmut backfill) and then `snapshot_template()` freezes
  it as `demo_env/demo_template.db`. A first-seen visitor is a `copy2` of
  that template (milliseconds). Without a template (local dev, tests) the
  store builds from the frozen snapshot straight into the sandbox dir.
- **Durability and consistency.** Blob is the source of truth, not `/tmp`.
  A serverless page load fans a dozen requests out over several instances,
  each with its own `/tmp`, so a local copy can never be trusted for the
  instance's lifetime: **every sandboxed request first revalidates its local
  file against the blob** (`GET <blob-url>?cache=0` with `If-None-Match`; a
  304 costs no transfer, a 200 replaces the file, a 404 means nothing was
  persisted yet). Concurrent requests of one visitor share a single
  revalidation per 250 ms. Every successful mutating `/api` request
  (`POST/PUT/PATCH/DELETE`, 2xx/3xx) uploads the whole sandbox file
  (~1.3 MB) to `demo-sessions/<id>.db` and records the returned etag, so the
  writing instance does not re-download its own write. Blob failures are
  logged and degrade to the local copy, never a 500 — and a 200 whose body
  is not a SQLite file (a truncated upload, an error page) is refused rather
  than written over a working sandbox. **Without
  `BLOB_READ_WRITE_TOKEN` the feature is not usable on Vercel**: sandboxes
  are instance-local, so a write served by one instance is invisible to a
  read served by another and everything vanishes on recycle. Connecting the
  store is step 1 of the setup below, not optional.
- **Read-time writes.** The savings-goal allocation ledger is materialized
  lazily by budget GETs. It is pre-computed into the template at cold start
  (`index.py`) so a fresh sandbox reads instead of racing a dozen parallel
  inserts, and `upsert_allocation` is a single `INSERT ... ON CONFLICT DO
  UPDATE` so the race is harmless when it does happen. Read-time writes are
  not uploaded (GETs never persist); they are deterministic and get
  recomputed identically on any instance.
- **Reset.** `POST /api/testing/demo/reset` with a bound id wipes only that
  visitor's copy (local + blob) and re-clones the template; the middleware
  then persists the fresh copy. The Settings "Reset demo data" button now
  works on Vercel.
- **Pruning.** `vercel.json` declares a daily cron hitting
  `GET /api/testing/demo/prune`. The route 404s unless `CRON_SECRET` is set
  and 401s without the matching bearer (Vercel sends it automatically).
  Blobs older than `FAD_DEMO_SESSION_TTL_DAYS` (default 14) are deleted.

- **When Blob is missing.** `index.py` logs a WARNING at cold start,
  `GET /api/testing/demo_mode_status` reports `blob_configured: false`
  (that flag needs no session header, so a bare `curl` answers it), and the
  layout renders `DemoSandboxNotice` — an amber "Demo changes are not being
  saved" strip — for any browser whose sandbox is not durable. The notice
  never appears locally; `frontend/e2e/demo-sandbox-notice.spec.ts` drives
  both states by stubbing the status endpoint.
- **Fluid compute.** `vercel.json` sets `"fluid": true` so one warm
  instance serves a visitor's whole request burst instead of Vercel
  spinning a fresh instance (and a fresh `/tmp`) per concurrent request.
  That makes a single visitor's session consistent even before Blob is
  connected, but not durable: cold starts still wipe `/tmp`.

## Staying inside the free plan

The Hobby plan includes 4 CPU-hours a month, counted over a rolling 30 days,
and Vercel pauses the whole account past that (it did on Dec 24, 2026).
Building is not what counts; running the function is. Each deployed version
is a separate copy with its own cold start and empty `data_cache`, so the
first page opened on it recomputes everything.

- **Previews are opt-in.** `scripts/vercel_ignore_build.sh` (the
  `ignoreCommand`) skips every branch push unless the commit message contains
  `[preview]`. Add it only to the push you want to open on a phone.
- **`main` deploys only when the demo changed** since the last version that
  deployed, so version bumps, docs, tests and CI commits skip. The demo's
  version label can therefore trail the release by one.
- **`main` deploys at most once a day** (`MIN_HOURS_BETWEEN_DEPLOYS`, 24). A
  demo change that lands sooner waits and goes out with the first push after
  the wait, so the demo can trail `main` until then. Without the cap, 104 of
  the 147 merges in the 30 days to Dec 26, 2026 would each have deployed. The
  wait is measured from the last deployed commit's own date; when that commit
  is older than the 10 commits Vercel clones, the script fetches it by SHA
  (the repository is public) and builds only if that fails.
- **Every kept deployment stores its own copy of the function**, against the
  plan's 10 GB of Functions Storage: 130 deployments held 7.12 GB on Dec 26,
  2026, about 55 MB each, nearly all of it pandas, numpy and SQLAlchemy. At
  the limit Vercel deletes the oldest by itself. Nothing in the repository
  can delete a deployment; the retention policy is a dashboard setting.
- **`dependabot/**` and `tmp/**` never deploy** (`git.deploymentEnabled`).
- **Page addresses are static.** The `rewrites` rule answers everything but
  `/api/`, `/assets/` and `/health` with `index.html` from the CDN. Without it
  a refresh on `/transactions`, and any scanner probing `/wp-login.php`, falls
  through to the Python function and can cold-start it.
- **`excludeFiles`** keeps `node_modules`, `research/` and tests out of the
  function, which also leaves room for the precompiled bytecode Vercel adds.
- To deploy a skipped commit anyway, use Redeploy in the dashboard with
  "Use project's Ignore Build Step" unticked.

`tests/backend/unit/test_vercel_ignore_build.py` pins all of this.

## Vercel project setup (one-time, not in the repo)

1. Storage → create a **Blob** store, access **private**, connect it to the
   project. This injects `BLOB_READ_WRITE_TOKEN` into the function env.
   Without it sandboxes still isolate visitors but do not survive recycles.
2. Settings → Environment Variables → add `CRON_SECRET` (any long random
   string) so the prune cron can authenticate. Hobby crons run once a day
   at an imprecise time; that is fine here.
3. Optional: `FAD_DEMO_SESSION_TTL_DAYS`, `FAD_DEMO_BLOB_ACCESS`
   (`private` default; set `public` only if the store was created public).

## Blob REST contract (no Python SDK exists)

`backend/utils/vercel_blob.py` mirrors `@vercel/blob` 2.x:

| op | request |
| --- | --- |
| put | `PUT https://vercel.com/api/blob/?pathname=<p>` + `x-api-version: 12`, `x-vercel-blob-access`, `x-allow-overwrite: 1`, `x-add-random-suffix: 0` |
| list | `GET https://vercel.com/api/blob/?prefix=&limit=&cursor=` → `{blobs, cursor, hasMore}` |
| delete | `POST https://vercel.com/api/blob/delete` body `{"urls": [...]}` |
| get | `GET https://<store>.<access>.blob.vercel-storage.com/<p>?cache=0` with `authorization: Bearer <token>`, optional `If-None-Match` (304 on hit) |

Downloads build the blob URL from the store id (parsed from the token) and
the access mode; the first successful upload reveals the store's real mode
in the returned URL and the client corrects itself if it was configured
wrong. `cache=0` bypasses the CDN so a re-uploaded pathname is never served
stale. If Vercel bumps
the API version in a way that breaks these shapes, the symptom is silent:
sandboxes stop persisting (warnings in the function logs), nothing 500s.
`tests/backend/unit/utils/test_vercel_blob.py` pins the request shapes.

## Known limits

- Two instances writing the same sandbox at the same instant are
  last-writer-wins on the upload. Reads converge on the next revalidation.
  Acceptable for a demo; Hobby concurrency is low.
- A sandbox's dates are anchored to the day it was seeded; the prune TTL
  bounds how stale a returning visitor's data can get.
- Local dev and the e2e suite keep the single shared demo DB —
  `FAD_DEMO_SESSIONS` is only set by `index.py`. Do not enable it under
  Playwright: the specs rely on `resetDemoData()` rebuilding one shared file.
- Sandbox ids are client-minted, so nothing stops one client cycling through
  fresh ids. Two bounds keep that from taking the instance down: each
  instance keeps at most `FAD_DEMO_MAX_LOCAL_SESSIONS` (default 100)
  sandboxes on disk, evicting the least recently used *idle* one
  (`enter`/`leave` around every sandboxed request; a durable sandbox is just
  restored from Blob next time), and a sandbox past `MAX_PERSISTED_BYTES`
  (16 MB) is never uploaded. Blob growth per new id is still unbounded until
  the prune cron — a per-IP rate-limit rule in the Vercel firewall is the
  remaining control, and it lives in the dashboard, not the repo.
- The SPA is served by the CDN, so FastAPI's security-header middleware
  never touches it; `vercel.json`'s `headers` block carries the same
  anti-framing / nosniff / referrer headers (a `<meta>` CSP cannot set
  `frame-ancestors`). `test_vercel_entry.py` pins them.

## Cold start and per-visitor sandboxes

- **Vercel serverless (`index.py` → `backend/main.py` lifespan):** the `if is_vercel(): yield; return` guard (`backend/runtime.py`) MUST stay at the very top of `lifespan`, before any import that transitively pulls in `keyring` — `backend/startup.py` keeps its keyring-backed imports inside its functions for the same reason (`scraping_service` → `credentials_repository` → `import keyring`). `keyring` is intentionally absent from the Vercel `requirements.txt` (no OS keyring in the sandbox; demo mode never scrapes), so any keyring-backed import placed above the guard crashes cold start with `ModuleNotFoundError: No module named 'keyring'` → the whole function 500s with `FUNCTION_INVOCATION_FAILED` on every route (it fails in lifespan, so it takes down all routes). Regression guard: `tests/backend/unit/test_vercel_lifespan.py`
- **Vercel demo sandboxes are per-visitor and Blob-backed.** `index.py` sets `FAD_DEMO_SESSIONS=1`; the frontend sends a per-browser `X-FAD-Demo-Session` id on every request and the middleware routes demo requests to `demo_env/sessions/<id>/demo_data.db`, revalidating against Vercel Blob on every request and mirroring the whole file back after each successful write. **`BLOB_READ_WRITE_TOKEN` is required on Vercel**: without it sandboxes are instance-local, a write on one instance is invisible to reads on another, and the layout shows the amber "Demo changes are not being saved" notice (`DemoSandboxNotice`). `GET /api/testing/demo_mode_status` → `blob_configured` tells you with one curl whether the token reached the function. `vercel.json` sets `"fluid": true` so one warm instance serves a visitor's whole burst. Never enable `FAD_DEMO_SESSIONS` locally or under Playwright — the e2e suite depends on one shared demo file. Full rules: `.claude/rules/vercel_demo.md`
