"""Tests for the migration that drops stored ``closed`` snapshots.

Valuation derives a closed investment's zero on every read, so the stored
copies the old close path wrote are removed; every other snapshot stays.
"""

import pytest
import sqlalchemy as sa
from alembic import command

from tests.backend.migrations.alembic_helpers import query, upgrade_from

PREV_REVISION = "a9c1e3f5b7d9"
REVISION = "b2d4f6a8c0e1"

_SNAPSHOTS = (
    (1, "2024-06-01", 5000.0, "manual"),
    (1, "2024-12-08", 0.0, "closed"),
    (2, "2024-12-08", 0.0, "manual"),
    (2, "2025-01-01", 1200.0, "scraped"),
    (3, "2025-02-01", 900.0, "calculated"),
)


@pytest.fixture
def snapshots_db(db_url):
    """Create a temp DB holding snapshots of every source."""
    engine = sa.create_engine(db_url)
    with engine.begin() as conn:
        conn.exec_driver_sql(
            "CREATE TABLE investment_balance_snapshots ("
            "id INTEGER PRIMARY KEY AUTOINCREMENT, investment_id INTEGER, "
            "date TEXT, balance REAL, source TEXT, UNIQUE(investment_id, date))"
        )
        for row in _SNAPSHOTS:
            conn.exec_driver_sql(
                "INSERT INTO investment_balance_snapshots "
                "(investment_id, date, balance, source) VALUES (?, ?, ?, ?)",
                row,
            )
    engine.dispose()
    return db_url


def _rows(url: str) -> set[tuple]:
    """Return every snapshot as ``(investment_id, date, balance, source)``."""
    return set(
        query(
            url,
            "SELECT investment_id, date, balance, source FROM investment_balance_snapshots",
        )
    )


class TestDropStoredClosingSnapshots:
    """Tests for removing the stored closing zeros."""

    def test_only_closed_rows_are_dropped(self, snapshots_db):
        """Verify the ``closed`` row goes and every other source stays."""
        upgrade_from(snapshots_db, PREV_REVISION, REVISION)

        assert _rows(snapshots_db) == {r for r in _SNAPSHOTS if r[3] != "closed"}

    def test_upgrade_is_idempotent(self, snapshots_db):
        """Verify a second pass changes nothing further."""
        cfg = upgrade_from(snapshots_db, PREV_REVISION, REVISION)
        first = _rows(snapshots_db)

        command.downgrade(cfg, PREV_REVISION)
        command.upgrade(cfg, REVISION)

        assert _rows(snapshots_db) == first
