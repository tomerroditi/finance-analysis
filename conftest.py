"""Root conftest — ensures the project root is on sys.path.

This is needed because the root ``scraper`` package has the same name as
``backend.scraper``, and without the project root on the path, Python's
import system cannot resolve the root package.
"""
import os
import sys

import pytest

_project_root = os.path.dirname(os.path.abspath(__file__))
if _project_root not in sys.path:
    sys.path.insert(0, _project_root)

from tests.worker_count import runs_serially  # noqa: E402


@pytest.hookimpl(optionalhook=True)
def pytest_xdist_auto_num_workers(config: pytest.Config) -> int | None:
    """Run one or two named files in-process; otherwise keep xdist's count."""
    if "PYTEST_XDIST_AUTO_NUM_WORKERS" in os.environ:
        return None
    return 0 if runs_serially(config.args) else None
