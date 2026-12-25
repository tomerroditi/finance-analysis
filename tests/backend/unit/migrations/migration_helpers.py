"""Run a single migration module's ``upgrade`` without Alembic's env."""

import importlib.util
from pathlib import Path
from types import ModuleType

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

_VERSIONS = Path(__file__).resolve().parents[4] / "backend/alembic/versions"


def load_migration(name: str) -> ModuleType:
    """Import the migration file called ``name`` (without ``.py``)."""
    spec = importlib.util.spec_from_file_location(name, _VERSIONS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def run_upgrade(conn: sa.Connection, name: str, *, times: int = 1) -> None:
    """Run the migration's ``upgrade`` on ``conn``, ``times`` times over."""
    migration = load_migration(name)
    with Operations.context(MigrationContext.configure(conn)):
        for _ in range(times):
            migration.upgrade()
