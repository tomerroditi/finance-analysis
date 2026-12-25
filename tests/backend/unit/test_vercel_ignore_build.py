"""Tests for the Vercel build filter (``scripts/vercel_ignore_build.sh``).

Vercel skips a deployment when the script exits 0 and builds it when it
exits 1, so the two codes are asserted literally: swapping them would either
freeze the demo or bring back a deployment per push.
"""

import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[3]
SCRIPT = PROJECT_ROOT / "scripts" / "vercel_ignore_build.sh"

SKIP = 0
BUILD = 1

pytestmark = pytest.mark.skipif(
    os.name == "nt" or not all(map(shutil.which, ("bash", "git", "node"))),
    reason="the filter runs on Vercel's Linux image (bash, git, node)",
)


class Repo:
    """A throwaway git repository shaped like this project."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self.git("init", "-q", "-b", "main")
        self.write("backend/app.py", "one")
        self.write("frontend/src/App.tsx", "one")
        self.write_version("1.0.0")
        self.base = self.commit("feat: start")

    def git(self, *args: str) -> str:
        """Run git in the repository and return its trimmed output."""
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
        return subprocess.run(
            ["git", *identity, *args],
            cwd=self.path,
            check=True,
            capture_output=True,
            text=True,
        ).stdout.strip()

    def write(self, name: str, text: str) -> None:
        """Write a file, creating its folders."""
        target = self.path / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text)

    def write_version(self, version: str, dependency: str = "1.0.0") -> None:
        """Write the files a release bump rewrites."""
        self.write("pyproject.toml", f'version = "{version}"')
        self.write(
            "frontend/package.json",
            json.dumps({"version": version, "dependencies": {"dep": dependency}}),
        )
        self.write(
            "frontend/package-lock.json",
            json.dumps(
                {
                    "version": version,
                    "packages": {
                        "": {"version": version},
                        "node_modules/dep": {"version": dependency},
                    },
                }
            ),
        )

    def commit(self, message: str) -> str:
        """Commit everything and return the new SHA."""
        self.git("add", "-A")
        self.git("commit", "-q", "-m", message)
        return self.git("rev-parse", "HEAD")

    def decide(self, previous: str = "", env: str = "production") -> int:
        """Run the filter for HEAD and return its exit code."""
        return subprocess.run(
            ["bash", str(SCRIPT)],
            cwd=self.path,
            check=False,
            capture_output=True,
            env={
                "PATH": os.environ["PATH"],
                "VERCEL_ENV": env,
                "VERCEL_GIT_COMMIT_MESSAGE": self.git("log", "-1", "--format=%B"),
                "VERCEL_GIT_PREVIOUS_SHA": previous,
            },
        ).returncode


@pytest.fixture
def repo(tmp_path: Path) -> Repo:
    """Return a repository with one deployed commit."""
    return Repo(tmp_path)


class TestProduction:
    """Tests for pushes to ``main``."""

    @pytest.mark.parametrize(
        "path",
        ["backend/app.py", "frontend/src/App.tsx", "requirements.txt", "vercel.json"],
    )
    def test_demo_change_builds(self, repo, path):
        """Verify a change to anything the demo runs is deployed."""
        repo.write(path, "two")
        repo.commit("feat: change")
        assert repo.decide(repo.base) == BUILD

    @pytest.mark.parametrize(
        "path",
        [
            "README.md",
            "tests/test_x.py",
            "frontend/e2e/a.spec.ts",
            "frontend/src/App.test.tsx",
        ],
    )
    def test_change_outside_the_demo_skips(self, repo, path):
        """Verify docs and tests do not cost a deployment."""
        repo.write(path, "two")
        repo.commit("test: change")
        assert repo.decide(repo.base) == SKIP

    def test_version_bump_skips(self, repo):
        """Verify the bump commit after every merge is not deployed."""
        repo.write_version("1.0.1")
        repo.commit("bump: version 1.0.0 → 1.0.1 [skip ci]")
        assert repo.decide(repo.base) == SKIP

    def test_dependency_update_builds(self, repo):
        """Verify a real dependency change is not mistaken for a bump."""
        repo.write_version("1.0.0", dependency="2.0.0")
        repo.commit("fix(deps): update dep")
        assert repo.decide(repo.base) == BUILD

    def test_bump_builds_when_the_merge_before_it_never_deployed(self, repo):
        """Verify a merge whose build was cancelled still reaches the demo.

        Vercel cancels a running build when a newer commit arrives, and the
        bump lands about a minute after every merge.
        """
        repo.write("backend/app.py", "two")
        repo.commit("feat: merged")
        repo.write_version("1.1.0")
        repo.commit("bump: version 1.0.0 → 1.1.0 [skip ci]")
        assert repo.decide(repo.base) == BUILD

    @pytest.mark.parametrize("previous", ["", "0" * 40])
    def test_unknown_previous_deployment_builds(self, repo, previous):
        """Verify the filter deploys when it has nothing to compare with."""
        assert repo.decide(previous) == BUILD


class TestPreview:
    """Tests for pushes to any other branch."""

    def test_preview_is_opt_in(self, repo):
        """Verify a branch push deploys only when its message asks for it."""
        repo.write("backend/app.py", "two")
        repo.commit("feat: change")
        assert repo.decide(env="preview") == SKIP
        repo.write("backend/app.py", "three")
        repo.commit("feat: change [preview]")
        assert repo.decide(env="preview") == BUILD


class TestVercelConfig:
    """Tests for the parts of ``vercel.json`` that save function time."""

    @pytest.fixture
    def config(self) -> dict:
        """Return the parsed ``vercel.json``."""
        return json.loads((PROJECT_ROOT / "vercel.json").read_text())

    def test_build_filter_is_wired_up(self, config):
        """Verify Vercel runs the script, and the script exists."""
        assert config["ignoreCommand"] == "bash scripts/vercel_ignore_build.sh"
        assert SCRIPT.is_file()

    @pytest.mark.parametrize(
        ("path", "served_statically"),
        [
            ("/transactions", True),
            ("/wp-login.php", True),
            ("/api/tagging/categories", False),
            ("/health", False),
            ("/assets/old-chunk.js", False),
        ],
    )
    def test_only_the_backend_paths_reach_the_function(
        self, config, path, served_statically
    ):
        """Verify page addresses and scanner probes are answered by the CDN."""
        (rewrite,) = config["rewrites"]
        assert rewrite["destination"] == "/index.html"
        matched = re.fullmatch(rewrite["source"], path) is not None
        assert matched is served_statically

    def test_function_keeps_what_it_runs(self, config):
        """Verify the bundle filter drops no file the backend reads."""
        excluded = config["functions"]["index.py"]["excludeFiles"]
        folders = {
            pattern.removesuffix("/**") for pattern in excluded.strip("{}").split(",")
        }
        assert folders.isdisjoint({"backend", "scraper", "frontend/dist"})
