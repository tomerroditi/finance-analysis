"""Unit tests for .claude/scripts/pytest_shard_files.py — CI's backend split."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[2] / ".claude" / "scripts"


@pytest.fixture
def sharder(monkeypatch):
    """The script, loaded from its path: `.claude` is not an importable package."""
    monkeypatch.syspath_prepend(str(SCRIPTS))
    spec = importlib.util.spec_from_file_location(
        "pytest_shard_files", SCRIPTS / "pytest_shard_files.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TestShardFiles:
    """Splitting the suite over CI jobs."""

    @pytest.mark.parametrize("total", [1, 5, 9])
    def test_every_file_runs_exactly_once(self, sharder, total):
        """Together the shards run the whole suite, and no file twice."""
        assigned = [f for i in range(1, total + 1) for f in sharder.shard_files(i, total)]
        assert sorted(assigned) == sharder.test_files()

    def test_this_file_is_found(self, sharder):
        """Discovery reaches nested test directories."""
        assert "tests/scripts/test_pytest_shard_files.py" in sharder.test_files()


class TestRecord:
    """Refreshing the timings table."""

    def test_sums_a_files_tests_across_its_classes(self, sharder, tmp_path, monkeypatch):
        """Class-level and module-level tests both count towards their file."""
        monkeypatch.setattr(sharder, "TIMINGS_PATH", tmp_path / "timings.json")
        junit = tmp_path / "junit.xml"
        module = "tests.scripts.test_pytest_shard_files"
        junit.write_text(
            f'<testsuites><testsuite><testcase classname="{module}.TestX" time="1.5"/>'
            f'<testcase classname="{module}" time="0.5"/>'
            '<testcase classname="elsewhere.TestY" time="9"/></testsuite></testsuites>'
        )
        sharder.record(junit)
        assert json.loads((tmp_path / "timings.json").read_text()) == {
            "tests/scripts/test_pytest_shard_files.py": 2.0
        }
