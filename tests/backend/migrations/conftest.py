"""Fixtures for tests that run real Alembic revisions."""

import pytest


@pytest.fixture
def db_url(tmp_path, monkeypatch) -> str:
    """URL of a temporary SQLite file that Alembic's ``env.py`` targets.

    ``env.py`` asks ``backend.database.get_database_url`` where to run, so that
    function is patched: without it a test would migrate the real data DB.
    """
    url = f"sqlite:///{tmp_path / 'migration.db'}"
    monkeypatch.setattr("backend.database.get_database_url", lambda *a, **k: url)
    return url
