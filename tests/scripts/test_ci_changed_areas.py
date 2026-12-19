"""
Unit tests for .claude/scripts/ci_changed_areas.py — the map from a pull
request's changed files to the CI jobs that have to run.

A wrong answer here is silent in the expensive direction: a job that should
have run is skipped and the PR reads green. So the cases below pin each
cross-tree dependency the map knows about, and that anything it does not know
turns every job on.
"""

from __future__ import annotations

import importlib.util
import io
import re
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
_SPEC = importlib.util.spec_from_file_location(
    "ci_changed_areas", ROOT / ".claude" / "scripts" / "ci_changed_areas.py"
)
areas = importlib.util.module_from_spec(_SPEC)
sys.modules["ci_changed_areas"] = areas
_SPEC.loader.exec_module(areas)

WORKFLOWS = ROOT / ".github" / "workflows"


def _jobs(*paths: str) -> frozenset[str]:
    """Return the jobs the given changed paths call for."""
    return areas.needed(list(paths))[0]


class TestKnowledgeOnlyChanges:
    """Tests for changes no job reads."""

    def test_rules_docs_and_claude_md_run_nothing(self):
        """Verify a knowledge-only PR (the files of PR #469) skips every job."""
        assert (
            _jobs(
                ".claude/rules/general.md",
                ".claude/rules/prod_server.md",
                "CLAUDE.md",
                "docs/development-setup.md",
            )
            == frozenset()
        )

    def test_markdown_inside_a_code_tree_is_still_knowledge(self):
        """Verify a README or research note does not wake its directory's jobs."""
        assert (
            _jobs(
                "frontend/README.md",
                "research/zeke_retire_calc/notes/18-bridge-rule.md",
                ".claude/skills/scraper-development/SKILL.md",
            )
            == frozenset()
        )

    def test_other_workflows_and_editor_config_run_nothing(self):
        """Verify files no PR job exercises are skipped."""
        assert (
            _jobs(
                ".github/workflows/release.yml",
                ".github/dependabot.yml",
                ".vscode/tasks.json",
                "start.sh",
                ".claude/scripts/windows_autostart.ps1",
            )
            == frozenset()
        )

    def test_one_code_file_among_docs_still_runs_its_jobs(self):
        """Verify knowledge files never mask a real change beside them."""
        assert areas.BACKEND in _jobs("CLAUDE.md", "backend/main.py")


class TestBackendChanges:
    """Tests for changes to the server and its tests."""

    def test_server_code_runs_pytest_e2e_and_fuzz_but_not_frontend(self):
        """Verify a backend change skips only the frontend job."""
        assert _jobs("backend/services/budget/ledger.py") == {
            areas.BACKEND,
            areas.E2E,
            areas.API_FUZZ,
            areas.CODEQL_PYTHON,
        }

    @pytest.mark.parametrize(
        "path", ["scraper/base.py", "pyproject.toml", "poetry.lock", "alembic.ini"]
    )
    def test_everything_the_server_boots_from_counts_as_server_code(self, path):
        """Verify the scraper, dependencies and migration config wake e2e too."""
        assert {areas.BACKEND, areas.E2E, areas.API_FUZZ} <= _jobs(path)

    def test_a_test_file_runs_pytest_only(self):
        """Verify a backend test does not start a browser or a fuzz run."""
        assert _jobs("tests/backend/unit/test_config.py") == {
            areas.BACKEND,
            areas.CODEQL_PYTHON,
        }

    @pytest.mark.parametrize(
        "path",
        [
            "research/zeke_retire_calc/fixtures/baseline.json.gz",
            "build/app_entry.py",
            "index.py",
            "vercel.json",
            "requirements.txt",
            ".claude/scripts/prod_server.py",
        ],
    )
    def test_files_pytest_reads_outside_its_tree_run_pytest(self, path):
        """Verify the parity fixtures, packaging and Vercel entry wake pytest."""
        assert areas.BACKEND in _jobs(path)
        assert areas.E2E not in _jobs(path)

    def test_the_fuzz_script_runs_the_fuzz_job(self):
        """Verify changing how Schemathesis is called re-runs it."""
        assert _jobs("scripts/run_schemathesis.sh") == {areas.API_FUZZ}


class TestFrontendChanges:
    """Tests for changes to the frontend and its tests."""

    def test_source_runs_frontend_and_e2e_but_not_pytest(self):
        """Verify a frontend change skips pytest and the API fuzz."""
        assert _jobs("frontend/src/pages/Budget.tsx") == {
            areas.FRONTEND,
            areas.E2E,
            areas.CODEQL_JS,
        }

    def test_a_playwright_spec_runs_e2e(self):
        """Verify an e2e spec runs the suite it belongs to (and is linted)."""
        assert {areas.FRONTEND, areas.E2E} <= _jobs("frontend/e2e/budget.spec.ts")

    def test_a_vitest_file_does_not_start_playwright(self):
        """Verify a unit test, which is not in the bundle, skips e2e."""
        assert _jobs("frontend/src/queryInvalidation.test.ts") == {
            areas.FRONTEND,
            areas.CODEQL_JS,
        }

    @pytest.mark.parametrize(
        "path",
        [
            "frontend/package.json",
            "frontend/package-lock.json",
            "frontend/src/components/transactions/ruleOverlapCases.json",
        ],
    )
    def test_frontend_files_pytest_reads_also_run_pytest(self, path):
        """Verify the version manifests and shared rule cases wake pytest."""
        assert {areas.BACKEND, areas.FRONTEND, areas.E2E} <= _jobs(path)

    def test_the_i18n_checker_runs_the_job_that_calls_it(self):
        """Verify the frontend job re-runs when its key checker changes."""
        assert areas.FRONTEND in _jobs(".claude/scripts/check_i18n_keys.py")

    def test_the_shard_packer_runs_e2e(self):
        """Verify the e2e job re-runs when its spec packing changes."""
        assert areas.E2E in _jobs(".claude/scripts/e2e_shard_files.py")
        assert areas.E2E in _jobs(".claude/scripts/e2e_shard_timings.json")


class TestFailsTowardsRunning:
    """Tests for what happens when the map cannot answer."""

    def test_an_unclassified_path_runs_everything(self):
        """Verify a new top-level directory is tested until it is classified."""
        assert _jobs("CLAUDE.md", "newthing/module.py") == areas.EVERYTHING

    def test_a_nested_lockfile_is_not_the_root_one(self):
        """Verify patterns without a wildcard match the exact path only."""
        assert areas.classify("tools/poetry.lock") is None

    def test_an_empty_diff_runs_everything(self):
        """Verify a diff that reported nothing is not read as nothing changed."""
        assert _jobs() == areas.EVERYTHING
        assert _jobs("", "  ") == areas.EVERYTHING

    def test_the_map_itself_runs_everything(self):
        """Verify a change to the filter cannot skip the jobs it gates."""
        assert _jobs(".claude/scripts/ci_changed_areas.py") == areas.EVERYTHING

    def test_a_workflow_runs_its_own_jobs(self):
        """Verify editing a workflow runs that workflow in full."""
        assert _jobs(".github/workflows/ci.yml") == frozenset(areas.CI_JOBS)
        assert _jobs(".github/workflows/codeql.yml") == frozenset(
            areas.CODEQL_LANGUAGES
        )

    def test_windows_separators_are_normalised(self):
        """Verify a backslash path is classified like its forward-slash form."""
        assert _jobs("backend\\main.py") == _jobs("backend/main.py")


class TestCodeqlLanguages:
    """Tests for the CodeQL language list."""

    def test_language_follows_the_file_type_not_the_directory(self):
        """Verify a script outside the main trees is still analysed."""
        assert areas.CODEQL_JS in _jobs(".claude/scripts/desktop_audit.cjs")
        assert areas.CODEQL_PYTHON in _jobs("scripts/generate_demo_data.py")

    def test_data_files_are_not_analysed(self):
        """Verify a lockfile or a locale file starts no CodeQL job."""
        jobs = _jobs("poetry.lock", "frontend/src/locales/en.json")
        assert not jobs & set(areas.CODEQL_LANGUAGES)


class TestOutput:
    """Tests for the ``$GITHUB_OUTPUT`` lines and the CLI."""

    def test_render_lists_every_job_and_the_language_matrix(self):
        """Verify the output carries one flag per job and a JSON language list."""
        out = areas.render(frozenset({areas.BACKEND, areas.CODEQL_PYTHON}))
        assert out.splitlines() == [
            "backend=true",
            "frontend=false",
            "e2e=false",
            "api_fuzz=false",
            'codeql_languages=["python"]',
        ]

    def test_cli_reads_the_diff_from_stdin(self, monkeypatch, capsys):
        """Verify the script answers for the paths piped into it."""
        monkeypatch.setattr(sys, "stdin", io.StringIO("CLAUDE.md\ndocs/x.md\n"))
        assert areas.main([]) == 0
        out = capsys.readouterr().out
        assert "backend=false" in out
        assert "codeql_languages=[]" in out

    def test_cli_all_flag_turns_everything_on(self, monkeypatch, capsys):
        """Verify ``--all`` ignores stdin, for runs that have no diff."""
        monkeypatch.setattr(sys, "stdin", io.StringIO("CLAUDE.md\n"))
        assert areas.main(["--all"]) == 0
        out = capsys.readouterr().out
        assert "false" not in out
        assert 'codeql_languages=["python", "javascript-typescript"]' in out


class TestWorkflowWiring:
    """Tests that the workflows read outputs this script actually prints."""

    @pytest.mark.parametrize("workflow", ["ci.yml", "codeql.yml"])
    def test_every_gate_names_an_output_the_script_prints(self, workflow):
        """Verify no job is gated on a misspelt output.

        A gate comparing a missing output to ``'false'`` is always true, so a
        typo would not fail anything — the job would just never be skipped.
        """
        text = (WORKFLOWS / workflow).read_text(encoding="utf-8")
        printed = {
            line.split("=")[0] for line in areas.render(frozenset()).splitlines()
        }
        gated = set(re.findall(r"needs\.changes\.outputs\.(\w+)", text))
        exported = set(re.findall(r"steps\.areas\.outputs\.(\w+)", text))
        assert gated, f"{workflow} gates no job on the changed-areas output"
        assert gated <= exported <= printed

    def test_every_ci_job_is_gated(self):
        """Verify each ci.yml job the script names has a gate reading it."""
        text = (WORKFLOWS / "ci.yml").read_text(encoding="utf-8")
        gated = set(re.findall(r"needs\.changes\.outputs\.(\w+)", text))
        assert gated == set(areas.CI_JOBS)
