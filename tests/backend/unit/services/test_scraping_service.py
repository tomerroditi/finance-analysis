"""Tests for ScrapingService."""

import asyncio
import sys
import threading
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from unittest.mock import MagicMock, patch

import pytest

import backend.services.scraping_service as ss
from backend.errors import EntityNotFoundException, ValidationException
from backend.models.transaction import BankTransaction
from backend.repositories.scraping_history_repository import ScrapingHistoryRepository
from backend.scraper.adapter import ScraperAdapter, scraper_registry_key
from backend.services.scraping_service import ScrapingService


@pytest.fixture(autouse=True)
def reset_registries():
    """Clear both module-level registries between tests."""
    ss._tfa_scrapers_waiting.clear()
    ss._active_scrapers.clear()
    yield
    ss._tfa_scrapers_waiting.clear()
    ss._active_scrapers.clear()


@pytest.fixture
def service():
    """Create a ScrapingService with mocked repositories."""
    with patch(
        "backend.services.scraping_service.ScrapingHistoryRepository"
    ) as MockHistoryRepo, patch(
        "backend.services.scraping_service.CredentialsRepository"
    ) as MockCredsRepo:
        svc = ScrapingService(MagicMock())
        svc.scraping_history_repo = MockHistoryRepo.return_value
        svc.credentials_repo = MockCredsRepo.return_value
        svc.db.execute.return_value.scalar.return_value = None
    return svc


@pytest.fixture
def launch():
    """Stub the event-loop hand-off so no coroutine is ever scheduled.

    Patching ``_launch_adapter`` (rather than the whole ``asyncio`` module)
    keeps the rest of the service's asyncio usage real and lets a test
    assert exactly which adapter was handed to the loop.
    """
    with patch("backend.services.scraping_service._launch_adapter") as mock:
        yield mock


@pytest.fixture
def history_repo():
    """Patch the history repository the service builds inside ``get_db_context``.

    ``start_scraping_single`` and ``abort_scraping_process`` open their own
    DB context rather than using the injected session, so the repository
    they see is this one — not ``service.scraping_history_repo``.
    """
    repo = MagicMock()
    repo.IN_PROGRESS = "in_progress"
    repo.WAITING_FOR_2FA = "waiting_for_2fa"
    repo.SUCCESS = "success"
    repo.FAILED = "failed"
    repo.CANCELED = "canceled"

    @contextmanager
    def fake_db_context():
        yield MagicMock()

    with patch(
        "backend.services.scraping_service.get_db_context",
        side_effect=fake_db_context,
    ), patch(
        "backend.services.scraping_service.ScrapingHistoryRepository",
        return_value=repo,
    ):
        yield repo


@pytest.fixture
def create_adapter():
    """Stub adapter construction so no scraper is ever built."""
    with patch("backend.services.scraping_service.create_adapter") as mock:
        yield mock


@pytest.fixture
def is_2fa_required():
    """Stub the 2FA-provider lookup; tests set ``return_value`` as needed."""
    with patch(
        "backend.services.scraping_service.is_2fa_required", return_value=False
    ) as mock:
        yield mock


class TestScrapingServiceStatus:
    """Tests for scraping status retrieval methods."""

    def test_get_scraping_status(self, service):
        """Verify the status dict carries status, process_id, and both error fields."""
        service.scraping_history_repo.get_scraping_status.return_value = "in_progress"
        service.scraping_history_repo.get_error.return_value = (None, None)

        result = service.get_scraping_status(42)

        assert result == {
            "status": "in_progress",
            "process_id": 42,
            "error_message": None,
            "error_type": None,
        }
        service.scraping_history_repo.get_scraping_status.assert_called_once_with(42)
        service.scraping_history_repo.get_error.assert_called_once_with(42)

    def test_get_scraping_status_reports_type_alongside_detail(self, service):
        """The failure category travels with the technical detail, not instead of it.

        The client needs both: the category selects the translated message it
        shows, and the detail is the provider's own text kept available for
        debugging. Collapsing them into one string is what forced the raw text
        to double as the user-facing message.
        """
        service.scraping_history_repo.get_scraping_status.return_value = "failed"
        service.scraping_history_repo.get_error.return_value = (
            "login invalid_password: detected on https://x.test/login",
            "INVALID_PASSWORD",
        )

        result = service.get_scraping_status(7)

        assert result["error_type"] == "INVALID_PASSWORD"
        assert "https://x.test/login" in result["error_message"]

    def test_get_scraping_status_unknown(self, service):
        """Verify status is 'unknown' when repository returns None."""
        service.scraping_history_repo.get_scraping_status.return_value = None
        service.scraping_history_repo.get_error.return_value = (None, None)

        result = service.get_scraping_status(99)

        assert result["status"] == "unknown"
        assert result["process_id"] == 99

    def test_get_last_scrape_dates_delegates_to_the_history_service(self, service):
        """Scrape history is answered by ``ScrapingHistoryService``.

        The implementation lives there — and is tested there — because this
        module imports the scraper adapter, and therefore Playwright, which
        serverless deployments do not install. Keeping a second copy here
        would let the two answers drift, and only one of them is reachable
        on the hosted demo.
        """
        rows = [
            {
                "service": "credit_cards",
                "provider": "isracard",
                "account_name": "Main",
                "last_scrape_date": "2026-02-18",
            }
        ]
        history_service = MagicMock()
        history_service.get_last_scrape_dates.return_value = rows

        with patch(
            "backend.services.scraping_service.ScrapingHistoryService",
            lambda db: history_service,
        ):
            result = service.get_last_scrape_dates()

        assert result == rows
        history_service.get_last_scrape_dates.assert_called_once_with()


class TestScrapingServiceStart:
    """Tests for starting scraping processes."""

    def test_start_records_history_builds_adapter_and_launches(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """A launch records IN_PROGRESS, builds one adapter from the stored
        credentials and start date, hands it to the loop and registers it as
        the account's single-flight holder — nothing is parked for 2FA."""
        service.credentials_repo.get_credentials.return_value = {"user": "test"}
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.return_value = 7
        adapter = create_adapter.return_value
        adapter.process_id = 7

        process_id = service.start_scraping_single("credit_cards", "isracard", "Acc1")

        assert process_id == 7
        expected_start = date.today() - timedelta(days=365)
        history_repo.record_scrape_start.assert_called_once_with(
            "credit_cards", "isracard", "Acc1", expected_start, "in_progress"
        )
        create_adapter.assert_called_once_with(
            "credit_cards", "isracard", "Acc1", {"user": "test"}, expected_start, 7,
            force_2fa=False, on_otp_requested=None,
        )
        launch.assert_called_once_with(adapter)
        key = scraper_registry_key(False, "credit_cards", "isracard", "Acc1")
        assert ss._active_scrapers[key] is adapter
        assert key not in ss._tfa_scrapers_waiting

    def test_start_2fa_provider_parks_adapter_but_still_starts_in_progress(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """A 2FA-capable provider is parked for a later code, yet its row starts
        IN_PROGRESS: the adapter's OTP callback flips it to WAITING_FOR_2FA only
        when the scraper actually asks, so Hapoalim from a trusted device never
        shows a spurious prompt."""
        is_2fa_required.return_value = True
        service.credentials_repo.get_credentials.return_value = {"user": "test"}
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.return_value = 15
        adapter = create_adapter.return_value

        service.start_scraping_single("banks", "hapoalim", "MyAcc")

        assert history_repo.record_scrape_start.call_args.args[4] == "in_progress"
        key = scraper_registry_key(False, "banks", "hapoalim", "MyAcc")
        assert ss._tfa_scrapers_waiting[key] is adapter
        assert ss._active_scrapers[key] is adapter

    def test_force_2fa_strips_token_and_forwards_flag(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """force_2fa=True drops otpLongTermToken from creds and passes the flag."""
        is_2fa_required.return_value = True
        service.credentials_repo.get_credentials.return_value = {
            "email": "e", "password": "p", "phoneNumber": "+1", "otpLongTermToken": "OLD",
        }
        history_repo.record_scrape_start.return_value = 7

        service.start_scraping_single("banks", "onezero", "Acc", force_2fa=True)

        creds_arg = create_adapter.call_args.args[3]
        assert "otpLongTermToken" not in creds_arg
        assert creds_arg["email"] == "e"
        assert create_adapter.call_args.kwargs["force_2fa"] is True

    def test_typed_password_reaches_the_scraper(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """An account that does not save its password logs in with the typed one."""
        service.credentials_repo.get_storage_mode.return_value = "no_password"
        service.credentials_repo.get_credentials.return_value = {
            "username": "u", "password": "",
        }
        history_repo.record_scrape_start.return_value = 7

        service.start_scraping_single(
            "banks", "leumi", "Acc", credentials={"password": "typed"}
        )

        assert create_adapter.call_args.args[3] == {"username": "u", "password": "typed"}
        service.credentials_repo.save_credentials.assert_not_called()

    def test_unsaved_password_not_typed_starts_nothing(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """Without the typed password the sync is refused before it is recorded."""
        service.credentials_repo.get_storage_mode.return_value = "no_password"
        service.credentials_repo.get_credentials.return_value = {"username": "u"}

        with pytest.raises(ValidationException):
            service.start_scraping_single("banks", "leumi", "Acc")

        history_repo.record_scrape_start.assert_not_called()
        launch.assert_not_called()

    def test_notify_otp_hooks_the_push(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """notify_otp=True hands the adapter the push hook; the default does not."""
        history_repo.record_scrape_start.return_value = 9
        service.start_scraping_single("banks", "onezero", "Acc", notify_otp=True)
        assert create_adapter.call_args.kwargs["on_otp_requested"] is ss._push_otp_request

    def test_default_keeps_token_and_flag_false(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """Without force_2fa the stored token is preserved and the flag is False."""
        is_2fa_required.return_value = True
        service.credentials_repo.get_credentials.return_value = {
            "email": "e", "password": "p", "otpLongTermToken": "OLD",
        }
        history_repo.record_scrape_start.return_value = 8

        service.start_scraping_single("banks", "onezero", "Acc")

        creds_arg = create_adapter.call_args.args[3]
        assert creds_arg["otpLongTermToken"] == "OLD"
        assert create_adapter.call_args.kwargs["force_2fa"] is False


class TestScrapingServiceSingleFlight:
    """A second start_scraping_single call for the same account is a no-op.

    Guards against duplicate scrapes of the same account — for 2FA
    providers in particular, a second launch would fire a second
    /otp/prepare, superseding the SMS code the user is already looking at
    and risking a provider-side fraud block from the burst.
    """

    def test_second_call_returns_first_process_id_without_new_adapter(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """A duplicate call for the same account returns the existing
        process_id and does not create a second adapter, row or task."""
        is_2fa_required.return_value = True
        service.credentials_repo.get_credentials.return_value = {"user": "test"}
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.return_value = 30
        create_adapter.return_value.process_id = 30

        first_id = service.start_scraping_single("banks", "onezero", "Acc1")
        second_id = service.start_scraping_single("banks", "onezero", "Acc1")

        assert first_id == 30
        assert second_id == 30
        create_adapter.assert_called_once()
        history_repo.record_scrape_start.assert_called_once()
        launch.assert_called_once()

    def test_registers_in_active_scrapers_for_non_2fa_providers_too(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """The active-scraper registry guards ALL providers, not just 2FA ones."""
        service.credentials_repo.get_credentials.return_value = {"user": "test"}
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.return_value = 31
        adapter = create_adapter.return_value
        adapter.process_id = 31

        service.start_scraping_single("credit_cards", "isracard", "Card1")

        key = scraper_registry_key(False, "credit_cards", "isracard", "Card1")
        assert ss._active_scrapers[key] is adapter

    def test_different_accounts_both_proceed(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """Two different accounts are unaffected by each other's registration."""
        service.credentials_repo.get_credentials.return_value = {"user": "test"}
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.side_effect = [40, 41]

        first_id = service.start_scraping_single("banks", "hapoalim", "AccA")
        second_id = service.start_scraping_single("banks", "hapoalim", "AccB")

        assert first_id == 40
        assert second_id == 41
        assert create_adapter.call_count == 2
        assert launch.call_count == 2


class TestScrapingService2FA:
    """Tests for 2FA code submission."""

    def test_submit_code_wakes_adapter_and_transitions_to_in_progress(self, service):
        """A submitted code reaches the parked adapter, un-parks it from the 2FA
        registry (a second submit must 404, not re-wake it), keeps the
        single-flight lock in ``_active_scrapers`` while the code is verified,
        and flips the row back to IN_PROGRESS so the UI drops the prompt."""
        adapter = MagicMock()
        adapter.process_id = 12
        key = scraper_registry_key(False, "credit_cards", "isracard", "Main")
        ss._tfa_scrapers_waiting[key] = adapter
        ss._active_scrapers[key] = adapter

        service.submit_2fa_code("credit_cards", "isracard", "Main", "123456")

        adapter.set_otp_code.assert_called_once_with("123456")
        assert key not in ss._tfa_scrapers_waiting
        assert ss._active_scrapers[key] is adapter
        service.scraping_history_repo.update_status.assert_called_once_with(
            12, service.scraping_history_repo.IN_PROGRESS
        )

    def test_submit_cancel_does_not_flip_status_back_to_in_progress(self, service):
        """The cancel sentinel is forwarded but the row is left for the adapter
        to record as CANCELED — an IN_PROGRESS flip would show a spinner for a
        scrape the user just killed."""
        adapter = MagicMock()
        adapter.process_id = 12
        key = scraper_registry_key(False, "credit_cards", "isracard", "Main")
        ss._tfa_scrapers_waiting[key] = adapter

        service.submit_2fa_code(
            "credit_cards", "isracard", "Main", ScraperAdapter.CANCEL
        )

        adapter.set_otp_code.assert_called_once_with(ScraperAdapter.CANCEL)
        service.scraping_history_repo.update_status.assert_not_called()

    def test_submit_2fa_code_not_found(self, service):
        """Verify EntityNotFoundException raised for unknown scraper."""
        with pytest.raises(EntityNotFoundException):
            service.submit_2fa_code("banks", "unknown", "NoAccount", "000000")


class TestScrapingServiceAbort:
    """Tests for aborting scraping processes."""

    @staticmethod
    def _adapter(process_id: int) -> MagicMock:
        """Build a stand-in adapter matching the caller's (real) mode."""
        adapter = MagicMock()
        adapter.process_id = process_id
        adapter.demo_mode = False
        return adapter

    def test_abort_2fa_waiting_scraper_cancels_via_otp_and_records_canceled(
        self, service, history_repo
    ):
        """A scraper parked on an OTP is woken with the cancel sentinel, dropped
        from BOTH registries (so the account can relaunch immediately) and its
        row is recorded CANCELED — not FAILED, which is a provider error."""
        adapter = self._adapter(20)
        key = scraper_registry_key(False, "banks", "leumi", "Acc")
        ss._tfa_scrapers_waiting[key] = adapter
        ss._active_scrapers[key] = adapter

        service.abort_scraping_process(20)

        adapter.set_otp_code.assert_called_once_with(ScraperAdapter.CANCEL)
        adapter._run_future.cancel.assert_called_once_with()
        assert key not in ss._tfa_scrapers_waiting
        assert key not in ss._active_scrapers
        history_repo.record_scrape_end.assert_called_once_with(20, "canceled")

    def test_abort_in_flight_non_2fa_scrape_cancels_its_future(
        self, service, history_repo
    ):
        """A scraper that is NOT parked on an OTP never reads the sentinel, so
        the abort must cancel the coroutine itself. Previously only the
        registry entry was dropped and the browser kept scraping to completion
        behind the user's back, then overwrote the status."""
        adapter = self._adapter(21)
        key = scraper_registry_key(False, "credit_cards", "max", "Card1")
        ss._active_scrapers[key] = adapter

        service.abort_scraping_process(21)

        adapter._run_future.cancel.assert_called_once_with()
        adapter.set_otp_code.assert_not_called()
        assert key not in ss._active_scrapers
        history_repo.record_scrape_end.assert_called_once_with(21, "canceled")

    def test_abort_adapter_without_a_future_still_records_canceled(
        self, service, history_repo
    ):
        """An adapter never handed to the loop (``_run_future`` is None) is
        simply unregistered and recorded — no AttributeError."""
        adapter = self._adapter(22)
        adapter._run_future = None
        key = scraper_registry_key(False, "credit_cards", "max", "Card1")
        ss._active_scrapers[key] = adapter

        service.abort_scraping_process(22)

        assert key not in ss._active_scrapers
        history_repo.record_scrape_end.assert_called_once_with(22, "canceled")

    def test_abort_unknown_process_records_canceled(self, service, history_repo):
        """An id with no live adapter (already finished, or lost to a restart)
        still gets its row closed as CANCELED so the UI stops polling it."""
        service.abort_scraping_process(999)

        history_repo.record_scrape_end.assert_called_once_with(999, "canceled")
        assert ss._tfa_scrapers_waiting == {}

    @pytest.mark.parametrize("outcome", ["success", "failed"])
    def test_abort_that_comes_too_late_keeps_the_outcome(
        self, service, history_repo, outcome
    ):
        """A scrape that finished first is not turned into a canceled one.

        Its rows are saved by then, and a success that reads as canceled loses
        the date the next sync starts from.
        """
        history_repo.get_scraping_status.return_value = outcome

        service.abort_scraping_process(23)

        history_repo.record_scrape_end.assert_not_called()

    def test_abort_account_scrape_stops_only_that_account(self, service, history_repo):
        """Disconnecting one account leaves another account's scrape running."""
        mine, other = self._adapter(24), self._adapter(25)
        my_key = scraper_registry_key(False, "banks", "leumi", "Mine")
        other_key = scraper_registry_key(False, "banks", "leumi", "Other")
        ss._active_scrapers[my_key] = mine
        ss._active_scrapers[other_key] = other

        service.abort_account_scrape("banks", "leumi", "Mine")

        mine._run_future.cancel.assert_called_once_with()
        other._run_future.cancel.assert_not_called()
        assert list(ss._active_scrapers) == [other_key]
        history_repo.record_scrape_end.assert_called_once_with(24, "canceled")

    def test_abort_account_scrape_without_one_running_does_nothing(
        self, service, history_repo
    ):
        """An idle account's history is not touched."""
        service.abort_account_scrape("banks", "leumi", "Mine")

        history_repo.record_scrape_end.assert_not_called()


class TestScrapingServiceCustomPeriod:
    """Tests for custom scraping period date calculation."""

    @pytest.mark.parametrize(
        "period_days, expected_days",
        [(3, 7), (30, 30)],
        ids=["shorter-than-automatic", "longer-than-automatic"],
    )
    def test_period_only_reaches_further_back_than_the_last_success(
        self, service, period_days, expected_days
    ):
        """A period shorter than the automatic window does not narrow it.

        Its success would move the date the next automatic scrape starts from,
        leaving the days before it unfetched for good.
        """
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = (
            datetime.now().isoformat()
        )

        start = service._get_scraper_start_date(
            "banks", "hapoalim", "Main", period_days
        )

        assert (date.today() - start).days == expected_days

    def test_start_scraping_single_with_custom_period(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """An account never scraped before starts exactly where the user chose."""
        service.credentials_repo.get_credentials.return_value = {"user": "test"}
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.return_value = 42

        service.start_scraping_single(
            "banks", "hapoalim", "Main", scraping_period_days=30
        )

        expected_start = date.today() - timedelta(days=30)
        assert history_repo.record_scrape_start.call_args.args[3] == expected_start


class TestScrapingServiceStartDate:
    """Tests for _get_scraper_start_date logic."""

    def test_get_scraper_start_date_with_iso_date(self, service):
        """Verify ISO format date string is parsed and 7-day buffer applied."""
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = (
            "2026-02-20T10:30:00"
        )

        result = service._get_scraper_start_date("banks", "hapoalim", "Main")

        expected = datetime.fromisoformat("2026-02-20T10:30:00").date() - timedelta(days=7)
        assert result == expected

    @pytest.mark.parametrize("last_scrape", ["not-a-date", None], ids=["invalid-date", "never-scraped"])
    def test_get_scraper_start_date_falls_back_to_a_year(self, service, last_scrape):
        """Verify an unparseable or missing last scrape falls back to 365 days ago."""
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = last_scrape

        result = service._get_scraper_start_date("banks", "hapoalim", "Main")

        assert result == date.today() - timedelta(days=365)

    def test_erased_history_yields_a_fresh_year_backfill(self, db_session):
        """Once an account's history rows are deleted (``delete_data=True``
        disconnect), the next start date is the fresh-account one-year window
        rather than the old watermark minus seven days."""
        history = ScrapingHistoryRepository(db_session)
        scrape_id = history.record_scrape_start(
            "banks", "hapoalim", "Main", date.today()
        )
        history.record_scrape_end(scrape_id, history.SUCCESS)
        real_service = ScrapingService(db_session)
        assert (
            date.today() - real_service._get_scraper_start_date("banks", "hapoalim", "Main")
        ).days == 7

        history.delete_for_account("banks", "hapoalim", "Main")

        start = real_service._get_scraper_start_date("banks", "hapoalim", "Main")
        assert (date.today() - start).days == 365

    @pytest.mark.parametrize(
        "status, days_ago, account, expected",
        [
            ("pending", 30, "Main", 30),
            ("pending", 3, "Main", 7),
            ("pending", 200, "Main", 90),
            ("completed", 30, "Main", 7),
            ("pending", 30, "Other", 7),
        ],
        ids=["reaches-back", "already-covered", "capped", "settled", "another-account"],
    )
    def test_window_reaches_back_to_the_oldest_pending_charge(
        self, db_session, status, days_ago, account, expected
    ):
        """Only a scrape that covers a pending charge can settle it."""
        history = ScrapingHistoryRepository(db_session)
        scrape_id = history.record_scrape_start(
            "banks", "hapoalim", "Main", date.today()
        )
        history.record_scrape_end(scrape_id, history.SUCCESS)
        db_session.add(
            BankTransaction(
                id="waiting",
                date=(date.today() - timedelta(days=days_ago)).isoformat(),
                provider="hapoalim",
                account_name=account,
                description="Hotel",
                amount=-500.0,
                source="bank_transactions",
                type="normal",
                status=status,
            )
        )
        db_session.commit()

        start = ScrapingService(db_session)._get_scraper_start_date(
            "banks", "hapoalim", "Main"
        )

        assert (date.today() - start).days == expected


class TestScraperLoop:
    """Scrapers run on a dedicated loop that can always spawn subprocesses."""

    @pytest.fixture(autouse=True)
    def stop_loop(self):
        """Stop the scraper loop a test started, so none leaks across tests."""
        yield
        asyncio.run(ss.shutdown_scraper_loop())

    def test_loop_can_spawn_a_subprocess(self):
        """The scraper loop can start a child process, as Playwright's driver needs.

        Regression: scrapes ran on the server loop, which uvicorn makes a
        ``SelectorEventLoop`` on Windows under ``--reload``; spawning the
        Playwright driver there raised ``NotImplementedError`` and every
        browser scrape failed at initialize.
        """

        async def spawn():
            proc = await asyncio.create_subprocess_exec(
                sys.executable, "-c", "pass"
            )
            return await proc.wait()

        future = asyncio.run_coroutine_threadsafe(spawn(), ss.get_scraper_loop())

        assert future.result(timeout=30) == 0

    @pytest.mark.skipif(sys.platform != "win32", reason="Windows-only loop type")
    def test_loop_is_proactor_on_windows(self):
        """On Windows the scraper loop is a ProactorEventLoop."""
        assert isinstance(ss.get_scraper_loop(), asyncio.ProactorEventLoop)

    def test_loop_is_reused_across_launches(self):
        """Every scrape shares the one loop instead of starting a thread each."""
        assert ss.get_scraper_loop() is ss.get_scraper_loop()

    def test_launch_runs_adapter_off_the_callers_thread(self):
        """_launch_adapter runs adapter.run() on the scraper loop's thread."""
        observed = {}

        async def fake_run():
            observed["thread"] = threading.current_thread().name
            observed["loop"] = asyncio.get_running_loop()

        adapter = MagicMock(run=fake_run)
        ss._launch_adapter(adapter)
        adapter._run_future.result(timeout=5)

        assert observed["thread"] == "scraper-loop"
        assert observed["loop"] is ss.get_scraper_loop()

    def test_abort_account_scrape_waits_out_a_save_under_way(
        self, service, history_repo
    ):
        """Rows being saved are in before the caller deletes the account's data.

        A save holds the scraper loop, so the abort cannot interrupt it; it
        used to return at once and the rows landed after the delete.
        """
        saving = threading.Event()
        finish = threading.Event()
        saved = threading.Event()

        async def fake_run():
            saving.set()
            finish.wait(timeout=5)
            saved.set()

        adapter = MagicMock(run=fake_run, process_id=26, demo_mode=False)
        key = scraper_registry_key(False, "banks", "leumi", "Mine")
        ss._active_scrapers[key] = adapter
        ss._launch_adapter(adapter)
        assert saving.wait(timeout=5)
        threading.Timer(0.1, finish.set).start()

        service.abort_account_scrape("banks", "leumi", "Mine")

        assert saved.is_set()

    def test_shutdown_cancels_running_scrapes_and_waits_for_cleanup(self):
        """Shutdown cancels an in-flight scrape and lets its cleanup finish."""
        started = threading.Event()
        cleaned_up = threading.Event()

        async def fake_run():
            started.set()
            try:
                await asyncio.sleep(60)
            finally:
                await asyncio.sleep(0.05)
                cleaned_up.set()

        adapter = MagicMock(run=fake_run)
        ss._launch_adapter(adapter)
        assert started.wait(timeout=5)

        asyncio.run(ss.shutdown_scraper_loop())

        assert cleaned_up.is_set()
        assert adapter._run_future.cancelled()


class TestScrapingServiceConcurrentStarts:
    """Single-flight has to survive genuine thread-level parallelism.

    ``start_scraping_single`` is a synchronous route handler, so FastAPI runs
    it in a threadpool worker: two requests for one account run on two OS
    threads, not as interleaved coroutines. Before ``_launch_lock`` both could
    clear the registry check and launch, costing the user two scrapes and —
    on a 2FA provider — two OTP SMS for a single account.
    """

    @staticmethod
    def _barrier_on_credentials(service, parties):
        """Park every caller inside the credentials read until all have arrived.

        The credentials fetch sits between the unlocked fast-path check and the
        locked critical section, so holding all callers there guarantees they
        have each seen an empty registry before any of them registers — the
        exact interleaving the lock exists to survive.
        """
        barrier = threading.Barrier(parties)

        def gated(*_args, **_kwargs):
            barrier.wait(timeout=5)
            return {"user": "test"}

        service.credentials_repo.get_credentials.side_effect = gated

    @staticmethod
    def _run_concurrently(targets):
        """Run each callable on its own thread and return their results."""
        results: list = [None] * len(targets)
        errors: list = [None] * len(targets)

        def runner(index, fn):
            try:
                results[index] = fn()
            except BaseException as err:  # noqa: BLE001 - re-raised below
                errors[index] = err

        threads = [
            threading.Thread(target=runner, args=(i, fn))
            for i, fn in enumerate(targets)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=10)
            assert not thread.is_alive(), "a start_scraping_single thread hung"
        for err in errors:
            if err is not None:
                raise err
        return results

    def test_same_account_launches_once_under_concurrent_starts(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """Two threads racing on one account produce a single scrape.

        Both clear the fast-path check before either registers; the loser must
        adopt the winner's process_id rather than open a second history row,
        build a second adapter or fire a second OTP SMS.
        """
        is_2fa_required.return_value = True
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.return_value = 50
        create_adapter.return_value.process_id = 50
        self._barrier_on_credentials(service, 2)

        results = self._run_concurrently(
            [
                lambda: service.start_scraping_single("banks", "onezero", "Acc1"),
                lambda: service.start_scraping_single("banks", "onezero", "Acc1"),
            ]
        )

        assert results == [50, 50]
        create_adapter.assert_called_once()
        history_repo.record_scrape_start.assert_called_once()
        launch.assert_called_once()

    def test_different_accounts_all_launch_under_concurrent_starts(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """The lock serialises the critical section without serialising accounts.

        Three distinct accounts started at once must each get their own scrape —
        a global lock that collapsed them into one would break Scrape All.
        """
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.side_effect = [60, 61, 62]
        create_adapter.side_effect = lambda *a, **k: MagicMock(process_id=a[5])
        self._barrier_on_credentials(service, 3)

        results = self._run_concurrently(
            [
                (lambda name=name: service.start_scraping_single(
                    "banks", "hapoalim", name
                ))
                for name in ("AccA", "AccB", "AccC")
            ]
        )

        assert sorted(results) == [60, 61, 62]
        assert launch.call_count == 3
        assert len(ss._active_scrapers) == 3

    def test_adapter_is_registered_before_it_is_launched(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """Registration must precede the hand-off to the scraper loop.

        ``run()`` executes on the scraper loop's thread and pops the registries
        by identity in its ``finally``. A scrape that fails instantly can reach
        that cleanup before a launch-then-register ordering has registered
        anything: the pop no-ops, the dead adapter is installed afterwards, and
        the account stays single-flight-locked until the process restarts.
        """
        service.credentials_repo.get_credentials.return_value = {"user": "test"}
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.return_value = 70
        adapter = create_adapter.return_value
        adapter.process_id = 70
        key = scraper_registry_key(False, "banks", "hapoalim", "Acc1")
        registered_at_launch = {}

        def check_registry(handed_over):
            registered_at_launch["active"] = ss._active_scrapers.get(key) is handed_over

        launch.side_effect = check_registry

        service.start_scraping_single("banks", "hapoalim", "Acc1")

        assert registered_at_launch["active"] is True

    def test_failed_launch_frees_the_account_instead_of_wedging_it(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """A launch that raises must not leave a phantom holding the account.

        Registering before launching means the entry exists before anything can
        go wrong; if the hand-off fails there is no ``run()`` to ever pop it, so
        the start path has to undo its own registration and close out the
        history row it opened.
        """
        is_2fa_required.return_value = True
        service.credentials_repo.get_credentials.return_value = {"user": "test"}
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.return_value = 80
        create_adapter.return_value.process_id = 80
        launch.side_effect = RuntimeError("no scraper loop")

        with pytest.raises(RuntimeError):
            service.start_scraping_single("banks", "onezero", "Acc1")

        key = scraper_registry_key(False, "banks", "onezero", "Acc1")
        assert key not in ss._active_scrapers
        assert key not in ss._tfa_scrapers_waiting
        history_repo.record_scrape_end.assert_called_once_with(
            80, "failed", error_message="Failed to launch the scraper",
            error_type="GENERAL_ERROR",
        )

    def test_account_is_relaunchable_after_a_failed_launch(
        self, service, launch, history_repo, create_adapter, is_2fa_required
    ):
        """The rollback is real: a retry after a failed launch starts a scrape."""
        service.credentials_repo.get_credentials.return_value = {"user": "test"}
        service.scraping_history_repo.get_last_successful_scrape_date.return_value = None
        history_repo.record_scrape_start.side_effect = [90, 91]
        create_adapter.side_effect = lambda *a, **k: MagicMock(process_id=a[5])
        launch.side_effect = [RuntimeError("no scraper loop"), None]

        with pytest.raises(RuntimeError):
            service.start_scraping_single("banks", "hapoalim", "Acc1")
        retry_id = service.start_scraping_single("banks", "hapoalim", "Acc1")

        assert retry_id == 91
        key = scraper_registry_key(False, "banks", "hapoalim", "Acc1")
        assert ss._active_scrapers[key].process_id == 91
