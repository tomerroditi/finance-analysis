"""Tests for the one-time work done when the process starts."""

from unittest.mock import MagicMock

import pytest

from backend import startup


class TestUpgradeDemoDatabase:
    """The demo database follows the app's schema without a new toggle."""

    @pytest.mark.parametrize("exists", [True, False])
    def test_only_an_existing_database_is_upgraded(self, monkeypatch, exists):
        """Starting the app never creates a demo database."""
        sync = MagicMock()
        monkeypatch.setattr(startup, "demo_database_exists", lambda: exists)
        monkeypatch.setattr(startup, "sync_demo_schema", sync)

        startup._upgrade_demo_database()

        assert sync.called is exists

    def test_a_broken_demo_database_does_not_stop_the_app(self, monkeypatch, caplog):
        """The failure is logged, not raised."""
        monkeypatch.setattr(startup, "demo_database_exists", lambda: True)
        monkeypatch.setattr(
            startup, "sync_demo_schema", MagicMock(side_effect=RuntimeError("corrupt"))
        )

        startup._upgrade_demo_database()

        assert "demo database" in caplog.text
