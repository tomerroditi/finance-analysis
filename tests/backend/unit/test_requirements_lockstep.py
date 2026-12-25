"""``requirements.txt`` (Vercel) pins what ``pyproject.toml`` (everything else) pins.

Vercel installs the demo from ``requirements.txt``; every other install comes
from the poetry lock. The two files are edited by hand, and Dependabot bumps
only one of them, so an exact pin can move in one and not the other.
"""

import re
from pathlib import Path

import tomllib

REPO_ROOT = Path(__file__).resolve().parents[3]


def _exact_pins_in_requirements() -> dict[str, str]:
    """Return ``{package: version}`` for every ``==`` line."""
    text = (REPO_ROOT / "requirements.txt").read_text(encoding="utf-8")
    return dict(re.findall(r"^([A-Za-z0-9_.-]+)==([^\s#]+)", text, re.MULTILINE))


def _exact_pins_in_pyproject() -> dict[str, str]:
    """Return ``{package: version}`` for every runtime dependency pinned exactly."""
    with (REPO_ROOT / "pyproject.toml").open("rb") as handle:
        deps = tomllib.load(handle)["tool"]["poetry"]["dependencies"]
    return {
        name: spec.removeprefix("==")
        for name, spec in deps.items()
        if isinstance(spec, str) and spec.startswith("==")
    }


class TestRequirementsLockstep:
    """The two dependency files agree wherever both pin exactly."""

    def test_exact_pins_match(self):
        """A pin bumped in one file is bumped in the other."""
        requirements = _exact_pins_in_requirements()
        assert requirements, "requirements.txt pins nothing exactly any more"
        assert requirements == _exact_pins_in_pyproject()
