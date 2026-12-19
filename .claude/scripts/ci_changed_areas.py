#!/usr/bin/env python3
"""Decide which CI jobs a pull request needs from the files it changes.

Every job in ``.github/workflows/ci.yml`` and ``codeql.yml`` is gated on an
output of this script, so a job runs only when a file that can change its
result changed: a knowledge-only PR (rules, docs, ``CLAUDE.md``) runs nothing,
a backend-only PR skips the frontend lint/build, a frontend-only PR skips
pytest and the API fuzz.

Reads changed paths from stdin, one per line (repo-relative, forward
slashes), and prints ``key=value`` lines in ``$GITHUB_OUTPUT`` form::

    git diff --name-only --no-renames HEAD^1 HEAD | ci_changed_areas.py

``--all`` skips the diff and turns every job on (manual runs, pushes, the
weekly CodeQL schedule).

The map errs towards running. A path no rule names turns every job on, as
does an empty diff, so a new top-level directory is tested until someone
classifies it here. ``RULES`` is the whole policy: when a job starts reading
a file outside its own tree (a backend test loading a frontend fixture), add
that file to it.
"""

from __future__ import annotations

import argparse
import json
import sys
from fnmatch import fnmatchcase

BACKEND = "backend"
FRONTEND = "frontend"
E2E = "e2e"
API_FUZZ = "api_fuzz"
CI_JOBS = (BACKEND, FRONTEND, E2E, API_FUZZ)

CODEQL_PYTHON = "python"
CODEQL_JS = "javascript-typescript"
CODEQL_LANGUAGES = (CODEQL_PYTHON, CODEQL_JS)

EVERYTHING = frozenset(CI_JOBS) | frozenset(CODEQL_LANGUAGES)
NOTHING: frozenset[str] = frozenset()

# What runs the app: the server the e2e and fuzz jobs start, and pytest.
_SERVER = frozenset({BACKEND, E2E, API_FUZZ})
_FRONTEND = frozenset({FRONTEND, E2E})

# First matching pattern wins, so exceptions sit above the directory they are
# carved out of. ``*`` crosses ``/`` (fnmatch), so ``backend/*`` is the tree.
RULES: tuple[tuple[str, frozenset[str]], ...] = (
    # The filter itself: a wrong map must not be able to skip its own tests.
    (".claude/scripts/ci_changed_areas.py", EVERYTHING),
    (".github/workflows/ci.yml", frozenset(CI_JOBS)),
    (".github/workflows/codeql.yml", frozenset(CODEQL_LANGUAGES)),
    # Knowledge: read by people and agents, by no job.
    ("*.md", NOTHING),
    ("docs/*", NOTHING),
    (".claude/rules/*", NOTHING),
    (".scratch/*", NOTHING),
    ("LICENSE", NOTHING),
    # Tooling no PR job exercises. The other workflows trigger themselves
    # (build-smoke.yml by its own ``paths``, release.yml on push to main).
    (".github/*", NOTHING),
    (".vscode/*", NOTHING),
    (".claude/settings.json", NOTHING),
    (".claude/launch.json", NOTHING),
    ("*.gitignore", NOTHING),
    ("start.sh", NOTHING),
    ("package.json", NOTHING),
    ("icon.ico", NOTHING),
    # Frontend files pytest reads: the version manifests
    # (test_version_files_consistency.py) and the rule-overlap cases shared
    # with the backend's twin of that module (test_tagging_rule_overlap.py).
    ("frontend/package.json", _FRONTEND | {BACKEND}),
    ("frontend/package-lock.json", _FRONTEND | {BACKEND}),
    (
        "frontend/src/components/transactions/ruleOverlapCases.json",
        _FRONTEND | {BACKEND},
    ),
    # Vitest files are not in the bundle Playwright drives.
    ("frontend/*.test.ts", frozenset({FRONTEND})),
    ("frontend/*.test.tsx", frozenset({FRONTEND})),
    ("frontend/vitest.config.ts", frozenset({FRONTEND})),
    ("frontend/vitest.setup.ts", frozenset({FRONTEND})),
    ("frontend/*", _FRONTEND),
    # CI helpers, each read by the job that calls it; tests/scripts/ loads the
    # other Python ones. The shell and PowerShell launchers run in no job.
    (".claude/scripts/check_i18n_keys.py", frozenset({FRONTEND})),
    (".claude/scripts/e2e_shard_files.py", frozenset({E2E, BACKEND})),
    (".claude/scripts/e2e_shard_timings.json", frozenset({E2E, BACKEND})),
    (".claude/scripts/*.py", frozenset({BACKEND})),
    (".claude/scripts/*", NOTHING),
    ("scripts/run_schemathesis.sh", frozenset({API_FUZZ})),
    ("scripts/*", frozenset({BACKEND})),
    ("backend/*", _SERVER),
    ("scraper/*", _SERVER),
    ("pyproject.toml", _SERVER),
    ("poetry.lock", _SERVER),
    ("alembic.ini", _SERVER),
    # Read by pytest only: the suites, the early-retirement parity fixtures,
    # the packaging entry point and the Vercel entry (tests/backend/
    # test_vercel_entry.py, test_serverless_optional_deps.py).
    ("tests/*", frozenset({BACKEND})),
    ("conftest.py", frozenset({BACKEND})),
    ("research/*", frozenset({BACKEND})),
    ("build/*", frozenset({BACKEND})),
    ("index.py", frozenset({BACKEND})),
    ("vercel.json", frozenset({BACKEND})),
    ("requirements.txt", frozenset({BACKEND})),
)

# CodeQL reads source by language wherever it lives, so it follows the file
# type rather than the directory.
_CODEQL_SUFFIXES: tuple[tuple[str, tuple[str, ...]], ...] = (
    (CODEQL_PYTHON, (".py",)),
    (CODEQL_JS, (".ts", ".tsx", ".js", ".jsx", ".cjs", ".mjs", ".html")),
)


def classify(path: str) -> frozenset[str] | None:
    """Return the jobs one changed path calls for.

    Parameters
    ----------
    path : str
        Repo-relative path with forward slashes.

    Returns
    -------
    frozenset[str] | None
        The jobs and CodeQL languages to run, empty for a path no job reads,
        or ``None`` when no rule names the path.
    """
    for pattern, jobs in RULES:
        if fnmatchcase(path, pattern):
            if jobs == EVERYTHING:
                return jobs
            return jobs | _codeql_for(path)
    return None


def _codeql_for(path: str) -> frozenset[str]:
    """Return the CodeQL languages that analyse ``path``.

    Parameters
    ----------
    path : str
        Repo-relative path.

    Returns
    -------
    frozenset[str]
        Zero or one CodeQL language name.
    """
    return frozenset(
        language for language, suffixes in _CODEQL_SUFFIXES if path.endswith(suffixes)
    )


def needed(paths: list[str]) -> tuple[frozenset[str], dict[str, str]]:
    """Return every job a set of changed paths calls for.

    Parameters
    ----------
    paths : list[str]
        Changed repo-relative paths. Blank entries are ignored.

    Returns
    -------
    tuple[frozenset[str], dict[str, str]]
        The jobs and CodeQL languages to run, and for each of them the first
        path that asked for it (for the job log). An empty list, or any path
        no rule names, turns everything on.
    """
    paths = [p.strip().replace("\\", "/") for p in paths if p.strip()]
    if not paths:
        return EVERYTHING, dict.fromkeys(EVERYTHING, "(no changed files reported)")

    reasons: dict[str, str] = {}
    for path in paths:
        jobs = classify(path)
        if jobs is None:
            return EVERYTHING, dict.fromkeys(EVERYTHING, f"{path} (unclassified)")
        for job in jobs:
            reasons.setdefault(job, path)
    return frozenset(reasons), reasons


def render(jobs: frozenset[str]) -> str:
    """Format the decision as ``$GITHUB_OUTPUT`` lines.

    Parameters
    ----------
    jobs : frozenset[str]
        The jobs and CodeQL languages to run.

    Returns
    -------
    str
        One ``<job>=true|false`` line per ``ci.yml`` job, then
        ``codeql_languages`` as a JSON list for the CodeQL matrix.
    """
    lines = [f"{job}={'true' if job in jobs else 'false'}" for job in CI_JOBS]
    languages = [lang for lang in CODEQL_LANGUAGES if lang in jobs]
    lines.append(f"codeql_languages={json.dumps(languages)}")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    """Print the jobs the diff on stdin needs.

    Parameters
    ----------
    argv : list[str] | None
        Command-line arguments; ``sys.argv[1:]`` when ``None``.

    Returns
    -------
    int
        Process exit code, always 0.
    """
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--all", action="store_true", help="turn every job on without reading a diff"
    )
    args = parser.parse_args(argv)

    if args.all:
        jobs, reasons = EVERYTHING, dict.fromkeys(EVERYTHING, "(--all)")
    else:
        jobs, reasons = needed(sys.stdin.read().splitlines())

    for name in (*CI_JOBS, *CODEQL_LANGUAGES):
        why = f"run   because of {reasons[name]}" if name in jobs else "skip"
        print(f"{name:<24}{why}", file=sys.stderr)
    sys.stdout.write(render(jobs))
    return 0


if __name__ == "__main__":
    sys.exit(main())
