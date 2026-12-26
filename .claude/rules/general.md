# Finance Analysis Dashboard — Architecture Context

Always-on companion to `CLAUDE.md`. **`CLAUDE.md` is canonical** for commands,
environment setup, key conventions (transaction signs, categories, budgets,
tagging, savings goals, retirement), code style, the branch/PR workflow, and
the gotcha list — this file deliberately does not repeat any of it. What lives
here is the layer contract, how data moves, the security model, and the map of
the tree.

## Layer contract

```
Routes (FastAPI) -> Services (Business Logic) -> Repositories (Data Access) -> SQLite
Pages (Routing)  -> Components (UI Logic)     -> services/api.ts -> Zustand / TanStack Query
```

- **Routes** own HTTP concerns only. Pydantic request/response schemas are
  declared inline in the route file, not in `models/`.
- **Services** orchestrate business logic and call repositories. All logic
  lives here — never in a route or a component.
- **Repositories** own *every* DB operation (SQLAlchemy ORM, Repository
  Pattern). Nothing outside them touches a session.
- **Models** (`backend/models/`) are SQLAlchemy ORM schemas only.

## How data moves

1. **Sources** — `scraper/` providers, imported CSV/XLSX files, manual entries.
2. **Ingestion** — `backend/scraper/adapter.py` runs a scrape;
   `scrape_ingestion.py` saves its rows, then auto-tags, links card bills and
   rebalances the account; insurance also syncs policies, their loans and Keren
   Hishtalmut investments (`backend_scraper.md`, `insurance_policies.md`).
3. **Storage** — one table per kind of transaction, plus balances and
   investment snapshots (`backend_repositories.md`).
4. **User decisions** — tags, splits, refunds, budget months and goals, kept in
   the DB and applied when rows are read (`tagging_rules.md`,
   `split_transactions.md`, `savings_goals.md`).
5. **Figures** — services merge the tables and derive every number; card bills
   and card purchases are never both counted (`kpi_calculations.md`,
   `budget.md`, `recurring_and_forecast.md`).
6. **Pages** — read through `services/api.ts` into the TanStack Query cache
   (`frontend_pages.md`, `frontend_writes.md`, `frontend_pwa.md`).

## Security model

- **Passwords** live in the OS Keyring, never in code or config. Every
  keyring access goes through `backend/utils/keyring_store.py` — service
  names, demo namespacing, get/set/delete, the field-encryption key, and
  insecure-backend validation. No other backend module imports `keyring`
  directly; the one exception is `backend/uninstall/cleanup.py`, which keeps
  a lazy import so the standalone uninstall CLI stays best-effort (a
  drift-guard test pins its constants to the store).
- **Non-sensitive credential fields** (usernames, ID numbers, card digits)
  are Fernet-encrypted at rest via `backend/utils/crypto.py`.
- **Routes must not echo exception text in 5xx bodies** — it can carry SQL
  fragments, file paths, or secrets. Let the global handler return the opaque
  body and log the detail. Never log credentials.
- **Dependency scanning:** `.github/dependabot.yml` (npm + pip + actions,
  weekly) and `.github/workflows/codeql.yml` (Python + TypeScript,
  `security-extended`). Workflows declare least-privilege `permissions:`;
  only the two release jobs opt up to `contents: write`.
- Network access model (loopback trust, bearer token, `ALLOWED_HOSTS`, CSRF
  on writes) is in `CLAUDE.md` → Gotchas.

## Adding a feature

**New API route:** define it in `backend/routes/` → logic in a service →
data via a repository → add the endpoint to `frontend/src/services/api.ts`
(paths must match the route *exactly*, trailing slash included — see
`api_paths.md`). `python .claude/scripts/scaffold_feature.py <name>`
generates the boilerplate. If the response is sensitive, real-time, or a
read-only POST, update the PWA cache lists too (`frontend_pwa.md`).

**New UI page/component:** `frontend/src/pages/` or `components/`, Tailwind
CSS 4 with logical properties, TanStack Query for fetching, `t("...")` for
every user-visible string in both locale files.

## Tree

```
backend/       constants/ routes/ services/ repositories/ models/ scraper/
               resources/ (default-category YAML) uninstall/ utils/ alembic/
               middleware/ (security + demo-mode middlewares)
               main.py (app + lifespan) startup.py router_registry.py
               exception_handlers.py spa.py runtime.py migrations_runner.py
               database.py demo_setup.py errors.py
scraper/       Pure-Python provider framework (Playwright + httpx) — 20 providers
frontend/src/  components/ pages/ services/ hooks/ stores/ context/ utils/
               locales/ queryClient.ts
tests/backend/ unit/ routes/ integration/ migrations/
fad/           DEPRECATED legacy Streamlit package — ignore
```

Scoped rule files in `.claude/rules/` load automatically when you open a file
they cover (`paths:` frontmatter). Read one directly when you need its domain
without touching the code: `backend_services.md`, `backend_repositories.md`,
`backend_scraper.md`, `frontend_components.md`, `frontend_pages.md`,
`frontend_design.md`, `frontend_pitfalls.md`, `frontend_writes.md`, `frontend_navigation.md`, `frontend_responsive.md`, `frontend_i18n.md`,
`frontend_i18n_checklist.md`, `frontend_utils.md`, `frontend_pwa.md`,
`api_paths.md`, `testing.md`, `ci_and_release.md`, `kpi_calculations.md`,
`savings_goals.md`, `split_transactions.md`,
`budget.md`, `tagging_rules.md`, `recurring_and_forecast.md`,
`early_retirement.md`, `insurance_policies.md`, `e2e.md`,
`installation_and_updates.md`, `onezero_mtls.md`, `backend_resources.md`,
`vercel_demo.md`, `prod_server.md`.
