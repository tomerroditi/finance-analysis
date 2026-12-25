"""Background thread that starts every account's automatic sync when it is due.

One per process, started from the app lifespan. Every minute it asks
``SyncScheduleService`` which accounts are due and works through them as a
queue (``pick_next``): one scrape at a time, so a machine waking after a week
does not launch every browser at once; accounts that can never ask for a code
first, and accounts whose provider may ask for one last, so the queue never
waits on a person while there is work that needs nobody. A code request
ends at the scrape timeout, so a person who never answers holds the queue for
at most five minutes, and that account is retried the next day. Runs in real
mode only: Demo Mode is a per-client header, and a background thread has no
client.

The same thread checks the Bank of Israel rate once a day, so prime-linked
loans and savings follow a rate decision without anyone asking.

Off when ``FAD_DISABLE_SYNC_SCHEDULER=1`` (the test suites set it).
"""

import logging
import os
import threading
import time
from collections.abc import Callable
from typing import Any

from backend.database import get_db_context
from backend.scraper import is_2fa_required

logger = logging.getLogger(__name__)

TICK_SECONDS = 60
RATES_CHECK_SECONDS = 24 * 60 * 60
RATES_RETRY_SECONDS = 60 * 60

# Providers that log in without a code once a scrape has stored their
# long-term token.
_TOKEN_PROVIDERS = {"onezero"}

_stop = threading.Event()
_thread: threading.Thread | None = None
_lock = threading.Lock()
_next_rates_check = 0.0


def is_enabled() -> bool:
    """Return whether automatic sync may run in this process.

    Returns
    -------
    bool
        False when ``FAD_DISABLE_SYNC_SCHEDULER`` is set to ``1``.
    """
    return os.environ.get("FAD_DISABLE_SYNC_SCHEDULER") != "1"


def _provider_may_ask(entry: dict[str, Any]) -> bool:
    """Return whether an account's provider can ask for a code at all."""
    return is_2fa_required(entry["service"], entry["provider"])


def pick_next(
    due: list[dict[str, Any]],
    live_statuses: list[str],
    may_ask_for_code: Callable[[dict[str, Any]], bool] = _provider_may_ask,
) -> dict[str, Any] | None:
    """Choose the account the queue starts next, if any.

    Parameters
    ----------
    due : list[dict[str, Any]]
        Due schedule entries, most overdue first.
    live_statuses : list[str]
        The status of every scrape running now, manual ones included.
    may_ask_for_code : Callable[[dict[str, Any]], bool], optional
        Whether an entry's sync may stop for a code; defaults to whether its
        provider can ask for one.

    Returns
    -------
    dict[str, Any] or None
        The entry to start, or ``None`` when the queue must wait.

    Notes
    -----
    Nothing starts while a scrape is working (``in_progress``): scrapes run
    one at a time. A scrape parked on its code (``waiting_for_2fa``) is
    waiting for a person, not for the machine, so an account that cannot ask
    for a code may run beside it — but never a second one that can, which
    would only stack a second code request on the first.
    """
    if any(status != "waiting_for_2fa" for status in live_statuses):
        return None
    no_code = [e for e in due if not may_ask_for_code(e)]
    needs_code = [e for e in due if may_ask_for_code(e)]
    if live_statuses:
        return no_code[0] if no_code else None
    queue = no_code + needs_code
    return queue[0] if queue else None


def run_due_sync() -> int | None:
    """Start the next due account in the queue, if the queue may move.

    Returns
    -------
    int or None
        The started scrape's ``process_id``, or ``None`` when nothing was
        started.
    """
    from backend.repositories.credentials_repository import CredentialsRepository
    from backend.services.scraping_service import ScrapingService
    from backend.services.sync_schedule_service import SyncScheduleService

    with get_db_context() as db:
        due = SyncScheduleService(db).due_accounts()
        if not due:
            return None
        live = [str(s["status"]) for s in ScrapingService(db).get_active_scrapes()]
        repo = CredentialsRepository(db)

        def may_ask_for_code(e: dict[str, Any]) -> bool:
            """Treat a provider holding a stored long-term token as code-free."""
            if not _provider_may_ask(e):
                return False
            if e["provider"] not in _TOKEN_PROVIDERS:
                return True
            try:
                creds = repo.get_credentials(
                    e["service"], e["provider"], e["account_name"]
                )
            except Exception:
                return True
            return not creds.get("otpLongTermToken")

        entry = pick_next(due, live, may_ask_for_code)
        if entry is None:
            return None
        logger.info(
            "Automatic sync: starting %s/%s", entry["provider"], entry["account_name"]
        )
        return ScrapingService(db).start_scraping_single(
            service=entry["service"],
            provider=entry["provider"],
            account=entry["account_name"],
            notify_otp=True,
        )


def check_rates_if_due() -> bool:
    """Bring the interest-rate series up to date, at most once a day.

    A check that could not reach the bank is tried again an hour later.

    Returns
    -------
    bool
        Whether a check ran.
    """
    global _next_rates_check
    if time.monotonic() < _next_rates_check:
        return False
    # Set first, so a check that raises also waits before the next one.
    _next_rates_check = time.monotonic() + RATES_RETRY_SECONDS

    from backend.services.rates_service import RatesService

    with get_db_context() as db:
        result = RatesService(db).bring_up_to_date()
    if result["status"] != "unavailable":
        _next_rates_check = time.monotonic() + RATES_CHECK_SECONDS
    return True


def _loop() -> None:
    """Tick until stopped, surviving any single tick's failure."""
    while not _stop.wait(TICK_SECONDS):
        try:
            check_rates_if_due()
        except Exception:
            logger.exception("Interest rate check failed")
        try:
            run_due_sync()
        except Exception:
            logger.exception("Automatic sync tick failed")


def start_sync_scheduler() -> None:
    """Start the scheduler thread once, unless disabled."""
    global _thread
    if not is_enabled():
        return
    with _lock:
        if _thread is not None and _thread.is_alive():
            return
        _stop.clear()
        _thread = threading.Thread(target=_loop, name="sync-scheduler", daemon=True)
        _thread.start()


def stop_sync_scheduler() -> None:
    """Ask the scheduler thread to stop and wait briefly for it."""
    global _thread
    with _lock:
        thread, _thread = _thread, None
    _stop.set()
    if thread is not None:
        thread.join(timeout=5)
