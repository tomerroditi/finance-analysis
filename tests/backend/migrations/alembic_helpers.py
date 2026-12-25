"""Run one Alembic revision against a throwaway SQLite database.

Pair these with the ``db_url`` fixture (``conftest.py``): it points Alembic's
online ``env.py`` at the temporary file instead of the user's real data DB.
"""

from pathlib import Path

import sqlalchemy as sa
from alembic import command
from alembic.config import Config

_ALEMBIC_DIR = Path(__file__).resolve().parents[3] / "backend" / "alembic"


def alembic_config(url: str) -> Config:
    """Build an Alembic ``Config`` pointed at the project's migrations."""
    cfg = Config()
    cfg.set_main_option("script_location", str(_ALEMBIC_DIR))
    cfg.set_main_option("sqlalchemy.url", url)
    return cfg


def upgrade_from(url: str, previous: str, revision: str) -> Config:
    """Stamp ``previous`` and upgrade to ``revision``; return the config used."""
    cfg = alembic_config(url)
    command.stamp(cfg, previous)
    command.upgrade(cfg, revision)
    return cfg


def execute(url: str, *statements: str) -> None:
    """Run ``statements`` in one transaction."""
    engine = sa.create_engine(url)
    try:
        with engine.begin() as conn:
            for statement in statements:
                conn.exec_driver_sql(statement)
    finally:
        engine.dispose()


def query(url: str, sql: str) -> list[tuple]:
    """Run one read query and return its rows as tuples."""
    engine = sa.create_engine(url)
    try:
        with engine.connect() as conn:
            return [tuple(row) for row in conn.exec_driver_sql(sql).fetchall()]
    finally:
        engine.dispose()


def column_names(url: str, table: str) -> set[str]:
    """Return the column names of ``table``."""
    engine = sa.create_engine(url)
    try:
        return {c["name"] for c in sa.inspect(engine).get_columns(table)}
    finally:
        engine.dispose()
