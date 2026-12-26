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
import time
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[3]
SCRIPT = PROJECT_ROOT / "scripts" / "vercel_ignore_build.sh"

SKIP = 0
BUILD = 1

LONG_AGO = 72
JUST_NOW = 1

pytestmark = pytest.mark.skipif(
    os.name == "nt" or not all(map(shutil.which, ("bash", "git", "node"))),
    reason="the filter runs on Vercel's Linux image (bash, git, node)",
)


class Repo:
    """A throwaway git repository shaped like this project."""

    def __init__(self, path: Path, deployed_hours_ago: int = LONG_AGO) -> None:
        self.path = path
        path.mkdir(parents=True, exist_ok=True)
        self.git("init", "-q", "-b", "main")
        self.git("config", "uploadpack.allowAnySHA1InWant", "true")
        self.write("backend/app.py", "one")
        self.write("frontend/src/App.tsx", "one")
        self.write_version("1.0.0")
        self.base = self.commit("feat: start", hours_ago=deployed_hours_ago)

    def git(self, *args: str, env: dict[str, str] | None = None) -> str:
        """Run git in the repository and return its trimmed output."""
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
        return subprocess.run(
            ["git", *identity, *args],
            cwd=self.path,
            check=True,
            capture_output=True,
            text=True,
            env={**os.environ, **(env or {})},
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

    def commit(self, message: str, hours_ago: int = 0) -> str:
        """Commit everything, dated ``hours_ago``, and return the new SHA."""
        when = f"{int(time.time()) - hours_ago * 3600} +0000"
        self.git("add", "-A")
        self.git("commit", "-q", "-m", message, env={"GIT_COMMITTER_DATE": when})
        return self.git("rev-parse", "HEAD")

    def shallow_clone(self, path: Path) -> "Repo":
        """Return a clone holding only HEAD, as Vercel's holds only the newest."""
        subprocess.run(
            ["git", "clone", "-q", "--depth=1", self.path.as_uri(), str(path)],
            check=True,
            capture_output=True,
        )
        clone = object.__new__(Repo)
        clone.path = path
        clone.base = self.base
        return clone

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


class TestOncePerDay:
    """Tests for the cap on how often ``main`` deploys."""

    @pytest.fixture
    def repo(self, tmp_path: Path) -> Repo:
        """Return a repository whose only commit deployed an hour ago."""
        return Repo(tmp_path, deployed_hours_ago=JUST_NOW)

    @pytest.mark.parametrize("change", ["code", "dependency"])
    def test_demo_change_waits_when_the_demo_just_deployed(self, repo, change):
        """Verify a second demo change the same day costs no deployment."""
        if change == "code":
            repo.write("backend/app.py", "two")
        else:
            repo.write_version("1.0.0", dependency="2.0.0")
        repo.commit("feat: change")
        assert repo.decide(repo.base) == SKIP

    def test_waiting_change_deploys_with_the_first_push_after_the_wait(
        self, tmp_path
    ):
        """Verify a change that waited is not lost: a later bump carries it."""
        repo = Repo(tmp_path, deployed_hours_ago=25)
        repo.write("backend/app.py", "two")
        repo.commit("feat: waited", hours_ago=20)
        repo.write_version("1.0.1")
        repo.commit("bump: version 1.0.0 → 1.0.1 [skip ci]")
        assert repo.decide(repo.base) == BUILD

    def test_wait_is_measured_from_the_last_deployment(self, tmp_path):
        """Verify the wait runs from the deployed commit, not the one before HEAD."""
        repo = Repo(tmp_path, deployed_hours_ago=23)
        repo.write("backend/app.py", "two")
        repo.commit("feat: change", hours_ago=22)
        repo.write("backend/app.py", "three")
        repo.commit("feat: change again")
        assert repo.decide(repo.base) == SKIP


class TestShallowClone:
    """Tests for a last deployment older than the commits Vercel clones."""

    @pytest.fixture
    def origin(self, tmp_path: Path) -> Repo:
        """Return the repository Vercel clones from, deployed an hour ago."""
        return Repo(tmp_path / "origin", deployed_hours_ago=JUST_NOW)

    def test_missing_commit_is_fetched_for_the_comparison(self, origin, tmp_path):
        """Verify a docs-only push skips even when the clone lacks the last deployment."""
        origin.write("README.md", "two")
        origin.commit("docs: change")
        clone = origin.shallow_clone(tmp_path / "clone")
        assert clone.decide(origin.base) == SKIP

    def test_missing_commit_still_counts_towards_the_wait(self, origin, tmp_path):
        """Verify a busy day cannot push the last deployment out of sight."""
        origin.write("backend/app.py", "two")
        origin.commit("feat: change")
        clone = origin.shallow_clone(tmp_path / "clone")
        assert clone.decide(origin.base) == SKIP

    def test_unreachable_commit_builds(self, origin, tmp_path):
        """Verify the filter deploys when the last deployment cannot be fetched."""
        origin.write("README.md", "two")
        origin.commit("docs: change")
        clone = origin.shallow_clone(tmp_path / "clone")
        clone.git("remote", "remove", "origin")
        assert clone.decide(origin.base) == BUILD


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
