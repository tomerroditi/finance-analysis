#!/usr/bin/env python3
"""
Print the test files for one CI pytest shard, packed by recorded duration.

CI splits the backend suite across machines the way it splits the e2e specs
(``e2e_parallel_isolated.pack_shards``): slowest file first, onto whichever
shard is lightest, by the CPU seconds in ``pytest_shard_timings.json``. A file
the table does not know gets the median, so a new test file needs nothing.

Usage (from the repo root)::

    pytest $(python3 .claude/scripts/pytest_shard_files.py 2 5)

    # Refresh the table after the suite's shape changed:
    pytest --junitxml=/tmp/junit.xml
    python3 .claude/scripts/pytest_shard_files.py --record /tmp/junit.xml
"""

import json
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

from e2e_parallel_isolated import REPO_ROOT, pack_shards

TIMINGS_PATH = Path(__file__).resolve().parent / "pytest_shard_timings.json"


def test_files() -> list[str]:
    """Every test module pytest collects, relative to the repo root."""
    return sorted(
        path.relative_to(REPO_ROOT).as_posix()
        for path in (REPO_ROOT / "tests").rglob("*.py")
        if path.name.startswith("test_") or path.name.endswith("_test.py")
    )


def shard_files(index: int, total: int) -> list[str]:
    """The files of shard ``index`` (1-based) out of ``total``."""
    try:
        timings = json.loads(TIMINGS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        timings = {}
    return pack_shards(test_files(), timings, total)[index - 1]


def record(junit: Path) -> None:
    """Rewrite the timings table from a full run's junit report."""
    # A junit classname is dotted: the module, then any test classes.
    modules = {path[: -len(".py")].replace("/", "."): path for path in test_files()}
    totals: dict[str, float] = defaultdict(float)
    for case in ET.parse(junit).getroot().iter("testcase"):
        parts = case.get("classname", "").split(".")
        while parts and ".".join(parts) not in modules:
            parts.pop()
        if parts:
            totals[modules[".".join(parts)]] += float(case.get("time", 0))
    rounded = {path: round(seconds, 2) for path, seconds in sorted(totals.items())}
    TIMINGS_PATH.write_text(json.dumps(rounded, indent=2) + "\n", encoding="utf-8")
    print(f"Recorded {len(rounded)} files -> {TIMINGS_PATH.name}")


def main() -> int:
    args = sys.argv[1:]
    if len(args) == 2 and args[0] == "--record":
        record(Path(args[1]))
        return 0
    if len(args) != 2 or not all(arg.isdigit() for arg in args):
        print(__doc__, file=sys.stderr)
        return 2
    index, total = map(int, args)
    if not 1 <= index <= total:
        print(f"shard index {index} is outside 1..{total}", file=sys.stderr)
        return 2
    print(" ".join(shard_files(index, total)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
