"""Tests for the /api/testing utility endpoints."""

import pytest
from sqlalchemy.orm import Session

from backend.config import AppConfig
from backend.database import get_engine
from backend.models.base import Base


@pytest.fixture(autouse=True)
def _clear_forced_mode():
    """Ensure no test leaks a process-wide demo pin into its neighbours."""
    AppConfig._forced_mode = None
    yield
    AppConfig._forced_mode = None


def _isolate_demo_user_dir(tmp_path, monkeypatch) -> None:
    """Point ``FAD_USER_DIR`` at a throwaway directory for this test.

    ``build_demo_database`` forces real demo context and opens a session
    against whatever path ``AppConfig`` resolves — outside this isolation
    that is the developer's *actual* ``~/.finance-analysis/demo_env``, which
    a test must never touch. ``prepare_demo_database`` is mocked away in
    these tests (it is the thing under test's orchestration, not its own
    file-copy logic), so nothing else creates the schema the seeding step
    queries; pre-create it here to stand in for that mocked-out call.
    """
    monkeypatch.setenv("FAD_USER_DIR", str(tmp_path))
    config = AppConfig()
    token = config.set_demo_mode(True)
    try:
        Base.metadata.create_all(get_engine())
    finally:
        config.reset_demo_mode(token)


class TestDemoModeStatus:
    """Tests for the demo-mode status endpoint."""

    def test_reports_header_derived_mode(self, test_client):
        """Verify the status echoes the mode resolved for this request."""
        response = test_client.get(
            "/api/testing/demo_mode_status", headers={"X-FAD-Demo": "1"}
        )
        assert response.status_code == 200
        assert response.json() == {
            "demo_mode": True,
            "forced": False,
            "sandboxed": False,
            "durable": False,
            "blob_configured": False,
        }

    def test_reports_forced_when_pinned(self, test_client):
        """Verify a pinned deployment advertises that clients cannot opt out."""
        AppConfig._forced_mode = True
        response = test_client.get("/api/testing/demo_mode_status")
        assert response.json() == {
            "demo_mode": True,
            "forced": True,
            "sandboxed": False,
            "durable": False,
            "blob_configured": False,
        }


class TestDemoSchemaSync:
    """A demo database built by an older version is upgraded, not rebuilt."""

    def test_missing_table_is_created_without_touching_the_data(
        self, tmp_path, monkeypatch
    ):
        """A table added after the demo DB was built appears, and rows survive."""
        import sqlalchemy as sa

        from backend.constants.tables import Tables
        from backend.demo_setup import sync_demo_schema

        _isolate_demo_user_dir(tmp_path, monkeypatch)
        config = AppConfig()
        token = config.set_demo_mode(True)
        try:
            engine = get_engine()
            # Stand in for an older schema: the table this version added is
            # gone, and the demo data it should keep is present.
            with engine.begin() as conn:
                conn.execute(
                    sa.text(f"DROP TABLE {Tables.INSIGHT_DISMISSALS.value}")
                )
                conn.execute(
                    sa.text(
                        f"INSERT INTO {Tables.CASH.value} "
                        "(id, date, description, amount, source, created_at, updated_at) "
                        "VALUES ('demo-1', '2026-09-01', 'COFFEE', -12.0, "
                        "'cash_transactions', '2026-09-01', '2026-09-01')"
                    )
                )
            assert Tables.INSIGHT_DISMISSALS.value not in sa.inspect(
                engine
            ).get_table_names()

            sync_demo_schema()

            engine = get_engine()
            assert Tables.INSIGHT_DISMISSALS.value in sa.inspect(
                engine
            ).get_table_names()
            with engine.connect() as conn:
                kept = conn.execute(
                    sa.select(sa.func.count()).select_from(
                        sa.table(Tables.CASH.value)
                    )
                ).scalar_one()
            assert kept == 1
        finally:
            config.reset_demo_mode(token)


    def test_rows_and_columns_from_before_a_feature_are_brought_forward(
        self, tmp_path, monkeypatch
    ):
        """Old budget rules get a kind, and a retired column stops blocking goals."""
        import sqlalchemy as sa

        from backend.demo_setup import sync_demo_schema
        from backend.services.savings_goals import SavingsGoalService

        _isolate_demo_user_dir(tmp_path, monkeypatch)
        config = AppConfig()
        token = config.set_demo_mode(True)
        try:
            with get_engine().begin() as conn:
                conn.execute(sa.text("ALTER TABLE budget_rules DROP COLUMN period_type"))
                conn.execute(
                    sa.text(
                        "INSERT INTO budget_rules (name, amount, category, tags, year, "
                        "month, created_at, updated_at) VALUES ('Food', 100, 'Food', "
                        "'all_tags', 2026, 9, '2026-09-01', '2026-09-01')"
                    )
                )
                conn.execute(sa.text("DROP TABLE savings_goals"))
                conn.execute(
                    sa.text(
                        "CREATE TABLE savings_goals (id INTEGER PRIMARY KEY, "
                        "name TEXT NOT NULL, target_amount REAL NOT NULL, "
                        "current_amount REAL NOT NULL, target_date TEXT, "
                        "created_at DATETIME, updated_at DATETIME)"
                    )
                )

            sync_demo_schema()

            with get_engine().connect() as conn:
                kind = conn.execute(
                    sa.text("SELECT period_type FROM budget_rules")
                ).scalar_one()
            assert kind == "monthly"
            with Session(get_engine()) as db:
                goals = SavingsGoalService(db).create(name="Trip", target_amount=500)
            assert [g["name"] for g in goals] == ["Trip"]
        finally:
            config.reset_demo_mode(token)


class TestDemoPrepare:
    """Tests for the idempotent demo-database prepare endpoint."""

    def test_builds_when_missing(self, test_client, tmp_path, monkeypatch):
        """Verify a first call creates the demo database."""
        _isolate_demo_user_dir(tmp_path, monkeypatch)
        calls = []
        monkeypatch.setattr(
            "backend.demo_setup.prepare_demo_database",
            lambda: calls.append("built"),
        )
        monkeypatch.setattr(
            "backend.routes.testing.demo_database_exists", lambda: False
        )

        response = test_client.post("/api/testing/demo/prepare")

        assert response.status_code == 200
        assert response.json()["created"] is True
        assert calls == ["built"]

    def test_is_a_noop_when_present(self, test_client, monkeypatch):
        """Verify a second call does not rebuild and wipe a live demo session."""
        calls = []
        monkeypatch.setattr(
            "backend.demo_setup.prepare_demo_database",
            lambda: calls.append("built"),
        )
        monkeypatch.setattr(
            "backend.routes.testing.demo_database_exists", lambda: True
        )

        response = test_client.post("/api/testing/demo/prepare")

        assert response.json()["created"] is False
        assert calls == []

    def test_existing_database_has_its_schema_brought_up_to_date(
        self, test_client, monkeypatch
    ):
        """A demo DB from an older version gains tables added since, keeping its data."""
        calls = []
        monkeypatch.setattr(
            "backend.demo_setup.prepare_demo_database",
            lambda: calls.append("built"),
        )
        monkeypatch.setattr("backend.routes.testing.demo_database_exists", lambda: True)
        synced = []
        monkeypatch.setattr(
            "backend.routes.testing.sync_demo_schema", lambda: synced.append("synced")
        )

        response = test_client.post("/api/testing/demo/prepare")

        assert response.json()["created"] is False
        assert calls == []
        assert synced == ["synced"]

    def test_refuses_when_forced(self, test_client, monkeypatch):
        """Verify a pinned deployment never rebuilds on a client's request."""
        calls = []
        monkeypatch.setattr(
            "backend.demo_setup.prepare_demo_database",
            lambda: calls.append("built"),
        )
        AppConfig._forced_mode = True

        response = test_client.post("/api/testing/demo/prepare")

        assert response.status_code == 200
        assert calls == []


class TestDemoReset:
    """Tests for the unconditional demo-database reset endpoint."""

    def test_resets_only_the_bound_sandbox(self, test_client, monkeypatch):
        """Verify a sandboxed request resets its own copy, never the shared DB.

        With ``FAD_DEMO_SESSIONS=1`` and a well-formed session header, the
        middleware binds the visitor's sandbox; reset must route to the
        store for that id and leave the shared-database rebuild untouched,
        even on a pinned deployment.
        """
        from backend import demo_sessions

        built = []
        monkeypatch.setattr(
            "backend.demo_setup.prepare_demo_database",
            lambda: built.append("built"),
        )
        monkeypatch.setenv(demo_sessions.SESSIONS_ENV, "1")
        AppConfig._forced_mode = True

        class RecordingStore:
            durable = False

            def __init__(self):
                self.reset_ids = []
                self.persisted = []

            def sync(self, session_id):
                return None

            def reset(self, session_id):
                self.reset_ids.append(session_id)

            def persist(self, session_id):
                self.persisted.append(session_id)
                return True

            def enter(self, session_id):
                pass

            def leave(self, session_id):
                pass

        store = RecordingStore()
        demo_sessions.set_store(store)
        try:
            response = test_client.post(
                "/api/testing/demo/reset",
                headers={demo_sessions.SESSION_HEADER: "visitor-0123456789abcdef"},
            )
        finally:
            demo_sessions.set_store(None)

        assert response.status_code == 200
        assert store.reset_ids == ["visitor-0123456789abcdef"]
        assert built == []

    def test_rebuilds_unconditionally(self, test_client, tmp_path, monkeypatch):
        """Verify reset rebuilds even when the demo database already exists."""
        _isolate_demo_user_dir(tmp_path, monkeypatch)
        calls = []
        monkeypatch.setattr(
            "backend.demo_setup.prepare_demo_database",
            lambda: calls.append("built"),
        )
        monkeypatch.setattr(
            "backend.routes.testing.demo_database_exists", lambda: True
        )

        response = test_client.post("/api/testing/demo/reset")

        assert response.status_code == 200
        assert calls == ["built"]

    def test_refuses_when_forced(self, test_client, monkeypatch):
        """Verify a pinned deployment refuses a client-triggered rebuild."""
        calls = []
        monkeypatch.setattr(
            "backend.demo_setup.prepare_demo_database",
            lambda: calls.append("built"),
        )
        AppConfig._forced_mode = True

        response = test_client.post("/api/testing/demo/reset")

        assert response.status_code == 200
        assert calls == []


class TestDemoPrune:
    """Tests for the cron-only sandbox pruning endpoint."""

    def test_is_absent_without_cron_secret(self, test_client, monkeypatch):
        """Verify the route 404s on deployments that never configured a secret."""
        monkeypatch.delenv("CRON_SECRET", raising=False)
        response = test_client.get("/api/testing/demo/prune")
        assert response.status_code == 404

    def test_rejects_wrong_bearer(self, test_client, monkeypatch):
        """Verify a bad or missing bearer is refused before any deletion."""
        monkeypatch.setenv("CRON_SECRET", "s3cret")
        assert test_client.get("/api/testing/demo/prune").status_code == 401
        response = test_client.get(
            "/api/testing/demo/prune", headers={"Authorization": "Bearer nope"}
        )
        assert response.status_code == 401

    def test_prunes_with_valid_bearer(self, test_client, monkeypatch):
        """Verify the cron's bearer runs the prune and reports the count."""
        from backend import demo_sessions

        monkeypatch.setenv("CRON_SECRET", "s3cret")

        class PruningStore:
            def prune(self):
                return 3

        demo_sessions.set_store(PruningStore())
        try:
            response = test_client.get(
                "/api/testing/demo/prune", headers={"Authorization": "Bearer s3cret"}
            )
        finally:
            demo_sessions.set_store(None)

        assert response.status_code == 200
        assert response.json() == {"deleted": 3}
