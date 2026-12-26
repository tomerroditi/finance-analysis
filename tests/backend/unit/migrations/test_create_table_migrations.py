"""Tests for the migrations that only add a table."""

import pytest
import sqlalchemy as sa

from backend.models.applied_data_fix import AppliedDataFix
from backend.models.canceled_card import CanceledCard
from backend.models.fire_scenario import FireScenario
from backend.models.imported_account import ImportedAccount
from backend.models.insight_dismissal import InsightDismissal
from backend.models.pending_refund import RefundLeftoverDismissal
from backend.models.recurring_decision import RecurringDecision
from tests.backend.unit.migrations.migration_helpers import run_upgrade

_APPLIED_DATA_FIXES = "a9c1e3f5b7d9_add_applied_data_fixes"

# (migration file, model of the table it adds, columns it must create)
_CASES = [
    pytest.param(
        _APPLIED_DATA_FIXES,
        AppliedDataFix,
        {"id", "name", "created_at", "updated_at"},
        id="applied_data_fixes",
    ),
    pytest.param(
        "b7d9f1a3c5e2_add_fire_scenarios",
        FireScenario,
        {"fields", "linked", "created_at", "updated_at"},
        id="fire_scenarios",
    ),
    pytest.param(
        "c5b7e9d1f3a8_add_insight_dismissals",
        InsightDismissal,
        {"key", "created_at", "updated_at"},
        id="insight_dismissals",
    ),
    pytest.param(
        "f4a6c8e0b2d5_add_recurring_decisions",
        RecurringDecision,
        {"normalized", "decision", "label"},
        id="recurring_decisions",
    ),
    pytest.param(
        "d7c9e1a3b5f2_add_refund_leftover_dismissals",
        RefundLeftoverDismissal,
        {"refund_source", "refund_transaction_id", "created_at", "updated_at"},
        id="refund_leftover_dismissals",
    ),
    pytest.param(
        "a7c3e9f1b5d8_add_imported_accounts",
        ImportedAccount,
        {"service", "provider", "account_name", "mapping_json", "last_import_date"},
        id="imported_accounts",
    ),
    pytest.param(
        "b9e1a3c5d7f0_add_canceled_cards",
        CanceledCard,
        {"provider", "account_name", "account_number", "created_at", "updated_at"},
        id="canceled_cards",
    ),
]


@pytest.fixture
def legacy_conn(tmp_path):
    """Connection to an empty database that predates every one of these tables."""
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
    with engine.connect() as conn:
        yield conn
    engine.dispose()


class TestCreateTableMigrations:
    """Each migration creates its table and is safe to re-run."""

    @pytest.mark.parametrize("migration, model, columns", _CASES)
    def test_creates_table_on_legacy_schema(
        self, legacy_conn, migration, model, columns
    ):
        """A DB predating the feature gains the table with the expected columns."""
        run_upgrade(legacy_conn, migration)

        created = sa.inspect(legacy_conn).get_columns(model.__tablename__)
        assert columns <= {c["name"] for c in created}

    @pytest.mark.parametrize("migration, model, columns", _CASES)
    def test_rerun_is_a_no_op(self, db_session, migration, model, columns):
        """A fresh DB already has the table from create_all — running is harmless."""
        run_upgrade(db_session.connection(), migration, times=2)

        assert db_session.query(model).count() == 0

    def test_applied_data_fixes_name_is_unique(self, legacy_conn):
        """The fix ledger cannot record the same fix twice."""
        run_upgrade(legacy_conn, _APPLIED_DATA_FIXES)

        uniques = sa.inspect(legacy_conn).get_unique_constraints("applied_data_fixes")
        assert [u["column_names"] for u in uniques] == [["name"]]
