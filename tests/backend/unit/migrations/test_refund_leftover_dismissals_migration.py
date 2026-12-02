"""Tests for the refund_leftover_dismissals table migration."""

import importlib.util
from pathlib import Path

import sqlalchemy as sa


def _load_migration():
    """Import the refund_leftover_dismissals migration module by file path."""
    path = (
        Path(__file__).resolve().parents[4]
        / "backend/alembic/versions/d7c9e1a3b5f2_add_refund_leftover_dismissals.py"
    )
    spec = importlib.util.spec_from_file_location("refund_leftover_dismissals_mig", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestRefundLeftoverDismissalsMigration:
    """The migration creates the dismissal table and is safe to re-run."""

    def test_creates_table_on_legacy_schema(self, tmp_path):
        """A DB predating the feature gains the table with the expected columns."""
        from alembic.migration import MigrationContext
        from alembic.operations import Operations

        engine = sa.create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
        mig = _load_migration()
        with engine.connect() as conn:
            ctx = MigrationContext.configure(conn)
            with Operations.context(ctx):
                mig.upgrade()
            conn.commit()

            inspector = sa.inspect(conn)
            assert "refund_leftover_dismissals" in inspector.get_table_names()
            columns = {
                c["name"] for c in inspector.get_columns("refund_leftover_dismissals")
            }
            assert {
                "refund_source",
                "refund_transaction_id",
                "created_at",
                "updated_at",
            } <= columns

        engine.dispose()

    def test_rerun_is_a_no_op(self, db_session):
        """A fresh DB already has the table from create_all — running is harmless."""
        from alembic.migration import MigrationContext
        from alembic.operations import Operations

        mig = _load_migration()
        ctx = MigrationContext.configure(db_session.connection())
        with Operations.context(ctx):
            mig.upgrade()
            mig.upgrade()

        from backend.models.pending_refund import RefundLeftoverDismissal

        assert db_session.query(RefundLeftoverDismissal).count() == 0

    def test_revises_the_current_head(self):
        """The migration chains onto the head it was written against."""
        assert _load_migration().down_revision == "b2d4f6a8c0e1"
