---
paths:
  - ".github/**/*"
  - "pyproject.toml"
---
# CI & Release Pipeline

How GitHub Actions are wired up. Read this before touching anything in
`.github/workflows/`.

## Workflows and their responsibilities

| Workflow                 | Trigger                | Purpose                                          |
|--------------------------|------------------------|--------------------------------------------------|
| `.github/workflows/ci.yml`     | `pull_request` (any base), manual | Validate every PR — backend pytest + frontend lint, type-check, build, vitest; **the full Playwright e2e suite across 4 parallel shards** on PRs targeting `main` or `dev`; the Schemathesis API-fuzz job on PRs targeting `main`. **Each job runs only when the PR changes a file that can change its result** (see "Jobs run only when their inputs changed" below) — a knowledge-only PR runs none of them. Fails the PR if anything breaks. |
| `.github/workflows/build-smoke.yml` | `pull_request` to main touching `build/`, `backend/`, `scraper/`, deps, or the workflow itself; manual | Build the Windows bundle on `windows-latest` and run its in-bundle smoke test + `--uninstall-cleanup` CLI + bundle-size cap. Green/red signal only — no artifacts uploaded, so it trades fidelity it doesn't need for speed: the frontend (`vite build`, no `tsc -b` — `ci.yml` type-checks) and the NSIS install run in the background during `poetry install`, and the installer is compiled uncompressed (`build_app.py --uncompressed-installer`; LZMA over the bundle was ~80 s of a ~4.5 min job). Like `release.yml` it installs `poetry install --only main,build` — never the dev group, which PyInstaller would follow optional imports into; `excludes` in `build/finance_analysis.spec` keeps a local dev-venv build identical. |
| `.github/workflows/release.yml`| `push` to main         | `commitizen` bump, build the Windows installer (**no macOS artifact** — see `installation_and_updates.md`), smoke-test it, attach to the GitHub release. |
| `.github/workflows/fire-canary.yml` | monthly schedule (15th), manual | Re-send ~20 recorded scenarios to the live zekestories.com calculator and fail if the early-retirement engine no longer agrees within 0.1% (`research/zeke_retire_calc/canary.py`). Not a PR gate — it tests an external site, not our diff. The fresh answers are kept as an artifact. |

The split exists because:

1. **PRs need fast feedback.** `release.yml` drags installer steps that
   PRs don't care about, so PRs run the lighter `ci.yml` instead.
2. **Releases must be gated by a green test run.** `release.yml` itself
   runs no tests — the gate is the PR that landed the commit on `main`
   (`ci.yml`'s e2e job runs on every PR targeting `main` or `dev`; the
   fuzz job on every PR targeting `main`).

Don't merge them into one workflow.

## Jobs run only when their inputs changed

`ci.yml` and `codeql.yml` each start with a `changes` job that lists the files
the PR changes (`git diff HEAD^1 HEAD` on the merge commit GitHub checks out)
and pipes them through `.claude/scripts/ci_changed_areas.py`. Every other job
is gated on one of its outputs:

| The PR changes | Jobs that run |
|----------------|---------------|
| Knowledge only — `*.md` anywhere, `docs/`, `.claude/rules/`, other workflows, editor config | none |
| `backend/`, `scraper/`, `pyproject.toml`, `poetry.lock`, `alembic.ini` | backend, e2e, API fuzz |
| `tests/`, `research/`, `build/`, `index.py`, `vercel.json`, `requirements.txt`, `.claude/scripts/*.py` | backend |
| `frontend/` | frontend, e2e |
| `frontend/**/*.test.ts(x)`, the vitest config | frontend |
| `frontend/package.json`, `package-lock.json`, `ruleOverlapCases.json` (pytest reads them) | frontend, e2e, backend |
| `.github/workflows/ci.yml` | every `ci.yml` job |
| `ci_changed_areas.py` itself, or a path no rule names | everything |

CodeQL follows the file type instead: a `.py` anywhere analyses Python, a
`.ts`/`.tsx`/`.js`/`.html` analyses JavaScript/TypeScript, and a PR with
neither analyses nothing. Pushes to `main`, the weekly run and manual runs
always analyse both — never add `paths` to CodeQL's `push` trigger, the
Security tab needs an analysis of every commit on `main`.

`RULES` in the script is the whole policy, first match wins. Three things to
keep true:

- **A job that starts reading a file outside its own tree needs a rule.** The
  backend suite already reads frontend files (the version manifests, the
  shared rule-overlap cases); a new such read with no rule means a
  frontend-only PR skips the pytest that would have caught it. Add the path
  above the directory rule it is carved out of, and a case to
  `tests/scripts/test_ci_changed_areas.py`.
- **It fails towards running.** A path no rule names, an empty diff, or a
  `changes` job that failed all turn every job on — the gates read
  `!cancelled() && needs.changes.outputs.<job> != 'false'`, so only an
  explicit `false` skips. Keep that shape on a new job; `== 'true'` would skip
  on a failed `changes`. A new job also needs its output listed in the
  `changes` job's `outputs:` — the wiring tests in that file catch a gate
  naming an output the script does not print.
- **A skipped job is not a red or a missing check.** No ruleset requires a
  status check on `main` today. If one is ever added, require the job names
  as they are: a job skipped by `if:` reports "skipped", which satisfies a
  required check (a workflow skipped by trigger-level `paths:` would not,
  which is why the filter lives in a job and not in `on:`).

`build-smoke.yml` filters with trigger-level `paths:` instead — it is one job
that nothing requires.

## What runs on a PR (`ci.yml`)

Subject to the filter above:

- Backend: `poetry run ruff check backend`, `poetry run ruff format --check backend`,
  `poetry run pytest` (the ruff pair is also asserted by
  `tests/backend/unit/test_code_quality.py`, so a local pytest run catches it)
- Frontend: `npm run lint`, `npm run build` (`tsc -b && vite build`),
  `npm test` (vitest)
- **E2E: `npx playwright test` sharded 4 ways** (`E2E (Playwright, shard N/4)`),
  against the production build (`vite build` + `vite preview`), each job given
  the spec files `.claude/scripts/e2e_shard_files.py` packs for it by the
  durations in `e2e_shard_timings.json`.
  This runs the **entire** `frontend/e2e/` suite, not just the specs you added.
  A red shard blocks the merge.

**Every job that runs must be green before merging.** After you push, don't assume green just
because your own new spec passed locally — the e2e job runs every spec, so a
change that removes or restructures shared UI can break a spec you never
touched (e.g. removing a chart from a page breaks the merged page journey
specs — `investments.spec.ts`, `liabilities.spec.ts`, `dashboard.spec.ts` —
which look for `.recharts-wrapper` on that page).
Before pushing a change to a shared component, grep `frontend/e2e/` for the
`data-card-id` / testid / selector you're changing. After pushing, run
`gh pr checks <PR#>` and fix any red check — that's part of the task, not
optional follow-up.

Add a step here when you land a new lint or static-analysis tool that should
block merges. Do **not** add release-only steps (installer builds, DMG signing)
here — they belong in `release.yml`.

## Conventional commits & version bumping

`release.yml` uses [Commitizen](https://commitizen-tools.github.io/commitizen/)
for semver bumps based on commit messages:

| Commit prefix         | Bump  |
|-----------------------|-------|
| `fix:`, `perf:`       | patch |
| `feat:`               | minor |
| `BREAKING CHANGE:` (in body) or `!:` | major |
| `chore:`, `docs:`, `refactor:`, `test:`, `style:` | none  |

The bump commit `bump: version X.Y.Z → A.B.C [skip ci]` is excluded from
re-triggering the release pipeline by the `if: !startsWith(... 'bump:')`
check on release.yml's `get-version` job.

## Branch & PR workflow

Feature branches target **`main`**. Branch off `main`, merge back into `main`.

- Open a PR against `main`. Let `ci.yml` run its gate — pytest + lint +
  build + vitest, the 4-shard Playwright e2e suite, and the Schemathesis
  API-fuzz job (the last two are gated on the base branch, and `main`
  triggers both), each only when the PR touches something it reads.
- Merge with a conventional-commit subject. That subject drives the version
  bump, and since every feature merge lands on `main`, **every feature merge
  cuts a release**: the merge triggers `release.yml`, commitizen bumps the
  version, and the Windows installer is built and attached to the GitHub
  release. Use `chore:`/`docs:`/`refactor:`/`test:`/`style:` when a change
  should not bump the version.

If a release fails partway (e.g. the NSIS step), do not retry by
force-pushing. Open a follow-up PR with a `fix:` commit and merge that.

### `dev` is dormant

The repo used to stage feature branches on `dev` and ship via `dev → main`
release merges. That stopped being practised around 2026-07 — every PR since
targets `main` directly — and `dev` has fallen ~100 commits behind. **Don't
branch from `dev` or target it.**

`ci.yml` still gates its e2e job on `github.base_ref == 'dev'` as well as
`'main'`, so the staging flow would still be validated if someone revived it.
Revive it deliberately if you want it back; the risk is drifting into it by
accident and landing work on a branch that never ships.

One thing is genuinely stranded there: PR #220's frontend dependency
auto-bootstrap (`.claude/scripts/bootstrap_frontend.sh` plus its `start.sh`
and `frontend/package.json` wiring) was merged to `dev` on 2026-08-22 and
never reached `main`. Port it in a fresh PR against `main` rather than
resurrecting the `dev → main` merge for it.

If you do revive `dev`, note that GitHub's "Automatically delete head
branches" setting (Settings → General → Pull Requests) deletes the head
branch of every merged PR, which silently kills `dev` after each `dev → main`
merge. Protect it with a branch ruleset that restricts deletion (Settings →
Rules → Rulesets → target `dev` → "Restrict deletions"); feature branches
still get auto-cleaned. Re-create it from `main` with
`git push origin main:dev` if it disappears.

## Local pre-flight

Before opening a PR, locally run what CI runs to avoid the round-trip:

```bash
poetry run pytest
cd frontend && npm run lint && npm run build && npm test
```

For partial loops while iterating:

```bash
poetry run pytest tests/backend/unit/services/test_xyz.py
cd frontend && npm test -- --run path/to/spec.test.ts
```
