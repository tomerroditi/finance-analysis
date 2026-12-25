"""Tests for the automatic-sync background scheduler."""

from contextlib import contextmanager
from unittest.mock import MagicMock, patch

from backend.services import sync_scheduler


@contextmanager
def _fake_db():
    """Yield a stand-in session."""
    yield MagicMock()


class TestSyncScheduler:
    """Tests for run_due_sync and the enable switch."""

    def test_starts_the_queue_head_with_push(self):
        """The first account in the queue is started with the OTP push on."""
        due = [
            {"service": "banks", "provider": "onezero", "account_name": "A"},
        ]
        with (
            patch.object(sync_scheduler, "get_db_context", _fake_db),
            patch(
                "backend.services.sync_schedule_service.SyncScheduleService"
            ) as schedules,
            patch("backend.services.scraping_service.ScrapingService") as scraping,
        ):
            schedules.return_value.due_accounts.return_value = due
            scraping.return_value.get_active_scrapes.return_value = []
            scraping.return_value.start_scraping_single.return_value = 5
            assert sync_scheduler.run_due_sync() == 5
        scraping.return_value.start_scraping_single.assert_called_once_with(
            service="banks", provider="onezero", account="A", notify_otp=True
        )

    def test_a_running_scrape_holds_the_queue(self):
        """Nothing starts while another scrape is working."""
        due = [{"service": "banks", "provider": "leumi", "account_name": "B"}]
        with (
            patch.object(sync_scheduler, "get_db_context", _fake_db),
            patch(
                "backend.services.sync_schedule_service.SyncScheduleService"
            ) as schedules,
            patch("backend.services.scraping_service.ScrapingService") as scraping,
        ):
            schedules.return_value.due_accounts.return_value = due
            scraping.return_value.get_active_scrapes.return_value = [
                {"status": "in_progress"}
            ]
            assert sync_scheduler.run_due_sync() is None
        scraping.return_value.start_scraping_single.assert_not_called()

    def test_nothing_due_starts_nothing(self):
        """No due account means no scrape."""
        with (
            patch.object(sync_scheduler, "get_db_context", _fake_db),
            patch(
                "backend.services.sync_schedule_service.SyncScheduleService"
            ) as schedules,
            patch("backend.services.scraping_service.ScrapingService") as scraping,
        ):
            schedules.return_value.due_accounts.return_value = []
            assert sync_scheduler.run_due_sync() is None
        scraping.assert_not_called()

    def test_disabled_by_env(self, monkeypatch):
        """FAD_DISABLE_SYNC_SCHEDULER=1 keeps the thread from starting."""
        monkeypatch.setenv("FAD_DISABLE_SYNC_SCHEDULER", "1")
        sync_scheduler.start_sync_scheduler()
        assert sync_scheduler._thread is None
        monkeypatch.delenv("FAD_DISABLE_SYNC_SCHEDULER")
        assert sync_scheduler.is_enabled()


ONEZERO = {"service": "banks", "provider": "onezero", "account_name": "OTP 1"}
HAPOALIM = {"service": "banks", "provider": "hapoalim", "account_name": "OTP 2"}
LEUMI = {"service": "banks", "provider": "leumi", "account_name": "No code"}
MAX = {"service": "credit_cards", "provider": "max", "account_name": "Card"}


class TestRatesCheck:
    """Tests for the daily interest-rate check."""

    def _check(self, monkeypatch, status, now):
        """Run a check at ``now`` whose refresh answers ``status``."""
        monkeypatch.setattr(sync_scheduler.time, "monotonic", lambda: now)
        with (
            patch.object(sync_scheduler, "get_db_context", _fake_db),
            patch("backend.services.rates_service.RatesService") as rates,
        ):
            rates.return_value.bring_up_to_date.return_value = {"status": status}
            return sync_scheduler.check_rates_if_due()

    def test_runs_once_a_day(self, monkeypatch):
        """A check that got an answer is not repeated until a day has passed."""
        monkeypatch.setattr(sync_scheduler, "_next_rates_check", 0.0)
        assert self._check(monkeypatch, "unchanged", 10.0) is True
        assert self._check(monkeypatch, "unchanged", 10.0 + 23 * 3600) is False
        assert self._check(monkeypatch, "unchanged", 10.0 + 24 * 3600) is True

    def test_retries_an_unreachable_bank_within_the_hour(self, monkeypatch):
        """A check that failed is tried again after an hour, not a day."""
        monkeypatch.setattr(sync_scheduler, "_next_rates_check", 0.0)
        assert self._check(monkeypatch, "unavailable", 10.0) is True
        assert self._check(monkeypatch, "updated", 10.0 + 3600) is True


class TestPickNext:
    """Tests for the queue order: one at a time, code-needing accounts last."""

    def test_accounts_without_a_code_go_first(self):
        """A no-code account runs before a more overdue code-needing one."""
        assert sync_scheduler.pick_next([ONEZERO, LEUMI, MAX], []) == LEUMI

    def test_code_accounts_run_once_the_rest_are_done(self):
        """With only code-needing accounts left, the most overdue starts."""
        assert sync_scheduler.pick_next([HAPOALIM, ONEZERO], []) == HAPOALIM

    def test_working_scrape_blocks_everything(self):
        """A scrape in progress keeps every other account waiting."""
        assert sync_scheduler.pick_next([LEUMI], ["in_progress"]) is None
        assert (
            sync_scheduler.pick_next([LEUMI], ["waiting_for_2fa", "in_progress"])
            is None
        )

    def test_waiting_for_a_code_lets_no_code_accounts_through(self):
        """A scrape waiting on a person does not hold up a no-code account."""
        assert sync_scheduler.pick_next([ONEZERO, LEUMI], ["waiting_for_2fa"]) == LEUMI

    def test_never_two_code_requests_at_once(self):
        """A second code-needing account waits for the first to finish."""
        assert sync_scheduler.pick_next([ONEZERO], ["waiting_for_2fa"]) is None

    def test_a_provider_holding_a_token_counts_as_code_free(self):
        """An account that will log in without a code is not pushed to the back."""
        assert (
            sync_scheduler.pick_next(
                [ONEZERO, LEUMI], [], may_ask_for_code=lambda e: e is HAPOALIM
            )
            == ONEZERO
        )

    def test_empty_queue(self):
        """Nothing due, nothing picked."""
        assert sync_scheduler.pick_next([], []) is None
