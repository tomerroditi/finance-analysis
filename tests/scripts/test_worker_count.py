"""Unit tests for the worker count ``-n auto`` resolves to."""

import pytest

from tests.worker_count import runs_serially


class TestRunsSerially:
    """Only a run naming one or two ordinary test files skips the workers."""

    @pytest.mark.parametrize(
        "args",
        [
            ["tests/a/test_x.py"],
            ["tests/a/test_x.py", "tests/b/test_y.py"],
            ["tests/a/test_x.py::TestX::test_one", "tests/a/test_x.py::TestX::test_two"],
            ["tests/a/test_x.py::TestX", "tests/a/test_x.py", "tests/b/test_y.py"],
        ],
    )
    def test_small_runs_are_serial(self, args: list[str]) -> None:
        """Node ids of one file count as that one file."""
        assert runs_serially(args)

    @pytest.mark.parametrize(
        "args",
        [
            [],
            ["tests"],
            ["tests/a/test_x.py", "tests/b"],
            ["tests/a/test_x.py", "tests/b/test_y.py", "tests/c/test_z.py"],
            ["tests/backend/unit/fire/test_corpus_parity.py"],
        ],
    )
    def test_larger_runs_keep_the_workers(self, args: list[str]) -> None:
        """The whole suite, a directory, three files or the slow corpus stay parallel."""
        assert not runs_serially(args)
