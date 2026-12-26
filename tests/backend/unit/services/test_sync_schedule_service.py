"""Tests for per-account automatic-sync scheduling."""

from datetime import datetime

import pytest

from backend.models.scraping import ScrapingHistory
from backend.services.credentials_service import CredentialsService
from backend.repositories.sync_schedule_repository import (
    DEFAULT_HOUR,
    DEFAULT_INTERVAL_DAYS,
)
from backend.services.sync_schedule_service import SyncScheduleService, next_run_at
from backend.errors import EntityNotFoundException, ValidationException

NOW = datetime(2026, 12, 18, 12, 0)

ACCOUNTS = [
    {"service": "banks", "provider": "hapoalim", "account_name": "Main", "needs_reentry": False},
    {"service": "credit_cards", "provider": "max", "account_name": "Card", "needs_reentry": False},
    {"service": "banks", "provider": "leumi", "account_name": "Broken", "needs_reentry": True},
]


@pytest.fixture
def accounts(monkeypatch):
    """Stub the connected-accounts list."""
    monkeypatch.setattr(
        CredentialsService, "get_accounts_list", lambda self: [dict(a) for a in ACCOUNTS]
    )


def _history(db, provider, account, when, status, service="banks"):
    """Insert one scraping-history row."""
    db.add(
        ScrapingHistory(
            service_name=service,
            provider_name=provider,
            account_name=account,
            date=when.isoformat(),
            status=status,
            start_date="2026-01-01",
        )
    )
    db.commit()


class TestNextRunAt:
    """Tests for the pure due-time rule."""

    def test_off_and_never_synced_have_no_next_run(self):
        """An interval of 0, or an account never synced, is never auto-run."""
        assert next_run_at(0, 9, datetime(2026, 12, 1), None, NOW) is None
        assert next_run_at(7, 9, None, None, NOW) is None

    def test_interval_from_last_success_at_hour(self):
        """The next run is the success date plus the interval, at the hour."""
        last = datetime(2026, 12, 15, 22, 30)
        assert next_run_at(7, 9, last, last, NOW) == datetime(2026, 12, 22, 9, 0)

    def test_failed_attempt_retries_next_day(self):
        """A failed attempt at/after the due time waits for tomorrow's slot."""
        success = datetime(2026, 12, 1, 9, 0)
        attempt = datetime(2026, 12, 18, 9, 1)
        assert next_run_at(7, 9, success, attempt, NOW) == datetime(2026, 12, 19, 9, 0)

    def test_overdue_before_hour_waits_for_hour(self):
        """An overdue sync does not start before the chosen hour."""
        success = datetime(2026, 12, 1, 9, 0)
        early = datetime(2026, 12, 18, 3, 0)
        assert next_run_at(7, 9, success, success, early) == datetime(2026, 12, 18, 9, 0)

    def test_overdue_after_hour_is_due_now(self):
        """An overdue sync past its hour is due (its time is in the past)."""
        success = datetime(2026, 12, 1, 9, 0)
        assert next_run_at(7, 9, success, success, NOW) <= NOW

    def test_never_succeeded_retries_daily(self):
        """An account whose only attempts failed is retried the next day."""
        attempt = datetime(2026, 12, 17, 10, 0)
        assert next_run_at(7, 9, None, attempt, NOW) == datetime(2026, 12, 18, 9, 0)


class TestSyncScheduleService:
    """Tests for listing, updating and picking due schedules."""

    def test_defaults_to_weekly(self, db_session, accounts):
        """Accounts without a stored schedule sync weekly at the default hour."""
        entries = SyncScheduleService(db_session).list_schedules(NOW)
        assert {e["account_name"] for e in entries} == {"Main", "Card", "Broken"}
        for entry in entries:
            assert entry["interval_days"] == DEFAULT_INTERVAL_DAYS == 7
            assert entry["hour"] == DEFAULT_HOUR
            assert entry["is_default"] is True

    def test_update_and_validation(self, db_session, accounts):
        """An update is stored; bad values and unknown accounts are refused."""
        service = SyncScheduleService(db_session)
        entry = service.update_schedule("banks", "hapoalim", "Main", 1, 20)
        assert entry["interval_days"] == 1 and entry["hour"] == 20
        assert entry["is_default"] is False
        longest = service.update_schedule("banks", "hapoalim", "Main", 90, 9)
        assert longest["interval_days"] == 90
        with pytest.raises(ValidationException):
            service.update_schedule("banks", "hapoalim", "Main", 91, 9)
        with pytest.raises(ValidationException):
            service.update_schedule("banks", "hapoalim", "Main", 7, 24)
        with pytest.raises(EntityNotFoundException):
            service.update_schedule("banks", "hapoalim", "Nope", 7, 9)

    def test_default_reaches_accounts_without_their_own(self, db_session, accounts):
        """A new default moves the accounts that follow it, not the overrides."""
        service = SyncScheduleService(db_session)
        assert service.get_default() == {
            "interval_days": DEFAULT_INTERVAL_DAYS,
            "hour": DEFAULT_HOUR,
        }
        service.update_schedule("banks", "hapoalim", "Main", 1, 20)
        assert service.update_default(14, 13) == {"interval_days": 14, "hour": 13}

        by_name = {e["account_name"]: e for e in service.list_schedules(NOW)}
        assert (by_name["Main"]["interval_days"], by_name["Main"]["hour"]) == (1, 20)
        assert by_name["Main"]["is_default"] is False
        assert (by_name["Card"]["interval_days"], by_name["Card"]["hour"]) == (14, 13)
        assert by_name["Card"]["is_default"] is True

        entry = service.reset_schedule("banks", "hapoalim", "Main")
        assert entry["is_default"] is True and entry["interval_days"] == 14

    def test_default_can_replace_every_override(self, db_session, accounts):
        """``clear_overrides`` puts every account on the new default."""
        service = SyncScheduleService(db_session)
        service.update_schedule("banks", "hapoalim", "Main", 1, 20)
        service.update_default(3, 8)
        service.update_default(2, 10, clear_overrides=True)
        for entry in service.list_schedules(NOW):
            assert entry["is_default"] is True
            assert (entry["interval_days"], entry["hour"]) == (2, 10)

    def test_default_off_and_validation(self, db_session, accounts):
        """An off default stops its accounts; bad values and accounts are refused."""
        _history(db_session, "hapoalim", "Main", datetime(2026, 12, 1, 9), "success")
        service = SyncScheduleService(db_session)
        assert service.due_accounts(NOW)
        service.update_default(0, 9)
        assert service.due_accounts(NOW) == []
        with pytest.raises(ValidationException):
            service.update_default(91, 9)
        with pytest.raises(ValidationException):
            service.update_default(7, 24)
        with pytest.raises(EntityNotFoundException):
            service.reset_schedule("banks", "hapoalim", "Nope")

    def test_due_accounts(self, db_session, accounts, monkeypatch):
        """Only overdue, re-entry-free, idle, enabled accounts are due."""
        _history(db_session, "hapoalim", "Main", datetime(2026, 12, 1, 9), "success")
        _history(
            db_session, "max", "Card", datetime(2026, 12, 17, 9), "success", "credit_cards"
        )
        _history(db_session, "leumi", "Broken", datetime(2026, 11, 1, 9), "success")
        service = SyncScheduleService(db_session)
        due = service.due_accounts(NOW)
        assert [e["account_name"] for e in due] == ["Main"]

        service.update_schedule("banks", "hapoalim", "Main", 0, 9)
        assert service.due_accounts(NOW) == []

    def test_account_that_asks_at_sync_is_never_due(self, db_session, monkeypatch):
        """Nobody is there to type its password, so it plans no automatic sync."""
        asking = {**ACCOUNTS[0], "ask_at_sync": [{"name": "password", "required": True}]}
        monkeypatch.setattr(CredentialsService, "get_accounts_list", lambda self: [asking])
        _history(db_session, "hapoalim", "Main", datetime(2026, 12, 1, 9), "success")
        service = SyncScheduleService(db_session)
        assert service.list_schedules(NOW)[0]["next_run"] is None
        assert service.due_accounts(NOW) == []

    def test_live_scrape_is_not_due(self, db_session, accounts):
        """An account already syncing is skipped until its run is stale."""
        _history(db_session, "hapoalim", "Main", datetime(2026, 12, 1, 9), "success")
        _history(db_session, "hapoalim", "Main", datetime(2026, 12, 18, 11, 55), "in_progress")
        assert SyncScheduleService(db_session).due_accounts(NOW) == []

    def test_empty_db(self, db_session, monkeypatch):
        """No accounts means no schedules and nothing due."""
        monkeypatch.setattr(CredentialsService, "get_accounts_list", lambda self: [])
        service = SyncScheduleService(db_session)
        assert service.list_schedules(NOW) == []
        assert service.due_accounts(NOW) == []
