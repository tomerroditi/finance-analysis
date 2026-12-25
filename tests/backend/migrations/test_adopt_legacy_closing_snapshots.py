"""Tests for the migration that labels legacy closing snapshots as ``closed``.

Closing an investment has always written a zero snapshot, but before the
``closed`` source existed it was stored as ``manual``. Only ``closed``
snapshots follow an investment's transactions when a later one lands, so the
legacy zeros have to be recognised first.
"""

import pytest
import sqlalchemy as sa
from alembic import command

from tests.backend.migrations.alembic_helpers import query, upgrade_from

PREV_REVISION = "c1a3e5b7d9f2"
REVISION = "d4e6f8a0b2c4"

_SCHEMA = """
CREATE TABLE investments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,
    tag TEXT NOT NULL,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    is_closed INTEGER DEFAULT 0,
    closed_date TEXT,
    created_date TEXT NOT NULL,
    UNIQUE(category, tag)
);
CREATE TABLE investment_balance_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    investment_id INTEGER,
    date TEXT,
    balance REAL,
    source TEXT,
    UNIQUE(investment_id, date)
);
"""

# (investment id, tag, is_closed, [(date, balance, source), ...])
_INVESTMENTS = (
    (1, "Legacy Close", 1, [("2024-06-01", 5000.0, "manual"), ("2024-12-08", 0.0, "manual")]),
    (2, "Open Fund", 0, [("2024-12-08", 0.0, "manual")]),
    (3, "Valued Last", 1, [("2024-01-01", 0.0, "manual"), ("2024-06-01", 800.0, "manual")]),
    (4, "Already Closed", 1, [("2025-03-01", 0.0, "closed")]),
)


@pytest.fixture
def legacy_db(db_url):
    """Create a temp DB holding closed and open investments with zero snapshots."""
    engine = sa.create_engine(db_url)
    with engine.begin() as conn:
        for statement in filter(None, (s.strip() for s in _SCHEMA.split(";"))):
            conn.exec_driver_sql(statement)
        for inv_id, tag, is_closed, snapshots in _INVESTMENTS:
            conn.exec_driver_sql(
                "INSERT INTO investments (id, category, tag, type, name, is_closed, created_date) "
                "VALUES (?, 'Investments', ?, 'etf', ?, ?, '2024-01-01')",
                (inv_id, tag, tag, is_closed),
            )
            for snap_date, balance, source in snapshots:
                conn.exec_driver_sql(
                    "INSERT INTO investment_balance_snapshots "
                    "(investment_id, date, balance, source) VALUES (?, ?, ?, ?)",
                    (inv_id, snap_date, balance, source),
                )
    engine.dispose()
    return db_url


def _sources(url):
    """Return ``{(investment_id, date): source}`` for every snapshot."""
    rows = query(
        url, "SELECT investment_id, date, source FROM investment_balance_snapshots"
    )
    return {(inv_id, snap_date): source for inv_id, snap_date, source in rows}


class TestAdoptLegacyClosingSnapshots:
    """Tests for relabelling a closed investment's final zero as ``closed``."""

    def test_final_zero_of_a_closed_investment_becomes_closed(self, legacy_db):
        """Verify the legacy close zero is relabelled and earlier snapshots are not."""
        upgrade_from(legacy_db, PREV_REVISION, REVISION)

        sources = _sources(legacy_db)
        assert sources[(1, "2024-12-08")] == "closed"
        assert sources[(1, "2024-06-01")] == "manual"

    def test_open_investment_zero_is_left_alone(self, legacy_db):
        """Verify a zero snapshot on an open investment is a real valuation, not a close."""
        upgrade_from(legacy_db, PREV_REVISION, REVISION)

        assert _sources(legacy_db)[(2, "2024-12-08")] == "manual"

    def test_zero_that_is_not_the_final_snapshot_is_left_alone(self, legacy_db):
        """Verify a closed investment whose newest snapshot is non-zero keeps every label."""
        upgrade_from(legacy_db, PREV_REVISION, REVISION)

        sources = _sources(legacy_db)
        assert sources[(3, "2024-01-01")] == "manual"
        assert sources[(3, "2024-06-01")] == "manual"

    def test_upgrade_is_idempotent(self, legacy_db):
        """Verify running the relabel twice changes nothing further."""
        cfg = upgrade_from(legacy_db, PREV_REVISION, REVISION)
        first = _sources(legacy_db)
        command.downgrade(cfg, PREV_REVISION)
        command.upgrade(cfg, REVISION)

        assert _sources(legacy_db) == first
        assert first[(4, "2025-03-01")] == "closed"
