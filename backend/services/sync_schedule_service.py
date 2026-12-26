"""Per-account automatic sync: when each account is due, and starting it.

Every connected account is synced without the user opening the app, on the
default schedule (weekly until the user changes it) or on one of its own that
overrides it. The schedule is relative to the
account's last *successful* sync, so a manual sync pushes the next automatic
one back, and an account that keeps failing is retried once a day rather than
every minute. Automatic syncs never start before the account's chosen hour of
day, so a provider that asks for a one-time code does not ask at 3 a.m. after
the machine wakes up.
"""

import logging
from datetime import datetime, time, timedelta
from typing import Any

from sqlalchemy.orm import Session

from backend.errors import EntityNotFoundException, ValidationException
from backend.repositories.scraping_history_repository import ScrapingHistoryRepository
from backend.repositories.sync_schedule_repository import SyncScheduleRepository
from backend.services.credentials_service import CredentialsService

logger = logging.getLogger(__name__)

MAX_INTERVAL_DAYS = 90

_LIVE_STATUSES = (
    ScrapingHistoryRepository.IN_PROGRESS,
    ScrapingHistoryRepository.WAITING_FOR_2FA,
)


def _parse(value: str | None) -> datetime | None:
    """Parse a stored ISO timestamp, or return ``None`` when absent/invalid."""
    if not value:
        return None
    try:
        return datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None


def next_run_at(
    interval_days: int,
    hour: int,
    last_success: datetime | None,
    last_attempt: datetime | None,
    now: datetime,
) -> datetime | None:
    """Return when an account's next automatic sync should start.

    Parameters
    ----------
    interval_days : int
        Days between syncs; ``0`` means automatic sync is off.
    hour : int
        Earliest local hour of day a sync may start.
    last_success : datetime or None
        Start time of the last successful sync of the account.
    last_attempt : datetime or None
        Start time of the last sync attempt of any outcome.
    now : datetime
        The current local time.

    Returns
    -------
    datetime or None
        The start time — in the past when the sync is overdue and may run
        now — or ``None`` when automatic sync is off or the account was never
        synced (its first sync, a two-year backfill, is the user's to start).
    """
    if interval_days <= 0 or (last_success is None and last_attempt is None):
        return None
    slot = time(hour=hour)
    if last_success is None:
        due = datetime.combine(last_attempt.date(), slot)
    else:
        due = datetime.combine(
            last_success.date() + timedelta(days=interval_days), slot
        )
    # An attempt at or after the due time did not succeed (the success
    # watermark would have moved): wait for tomorrow's slot instead of
    # hammering a failing login — or a code nobody answered — every minute.
    if last_attempt is not None and last_attempt >= due:
        due = datetime.combine(last_attempt.date() + timedelta(days=1), slot)
    # Overdue (the machine was off, or the server down) but before today's
    # slot: wait for the slot rather than starting in the small hours.
    if due <= now and now.time() < slot:
        due = datetime.combine(now.date(), slot)
    return due


class SyncScheduleService:
    """Read, change and act on every account's automatic-sync schedule.

    Parameters
    ----------
    db : Session
        SQLAlchemy session for database operations.
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.schedule_repo = SyncScheduleRepository(db)
        self.history_repo = ScrapingHistoryRepository(db)
        self.credentials_service = CredentialsService(db)

    def _history(self) -> dict[tuple[str, str, str], dict[str, datetime]]:
        """Return each account's latest scrape time per status."""
        history: dict[tuple[str, str, str], dict[str, datetime]] = {}
        for (
            service,
            provider,
            account,
            status,
            latest,
        ) in self.history_repo.get_last_scrape_dates_by_status():
            parsed = _parse(latest)
            if parsed is not None:
                history.setdefault((service, provider, account), {})[status] = parsed
        return history

    def list_schedules(self, now: datetime | None = None) -> list[dict[str, Any]]:
        """Return every connected account with its schedule and next sync.

        Parameters
        ----------
        now : datetime, optional
            The current local time; defaults to now.

        Returns
        -------
        list[dict[str, Any]]
            One entry per account: ``service``, ``provider``,
            ``account_name``, ``interval_days``, ``hour``, ``is_default``
            (it follows the default schedule), ``needs_reentry`` and
            ``next_run`` (ISO, or ``None`` when off or when the account cannot sync by itself: its details must be
            re-entered, or it asks for some at every sync).
        """
        now = now or datetime.now()
        stored = self.schedule_repo.get_all()
        default = self.get_default()
        history = self._history()
        entries: list[dict[str, Any]] = []
        for account in self.credentials_service.get_accounts_list():
            key = (account["service"], account["provider"], account["account_name"])
            row = stored.get(key)
            interval = row.interval_days if row else default["interval_days"]
            hour = row.hour if row else default["hour"]
            seen = history.get(key, {})
            attempts = list(seen.values())
            next_run = (
                None
                if account["needs_reentry"] or account.get("ask_at_sync")
                else next_run_at(
                    interval,
                    hour,
                    seen.get(ScrapingHistoryRepository.SUCCESS),
                    max(attempts) if attempts else None,
                    now,
                )
            )
            entries.append(
                {
                    "service": key[0],
                    "provider": key[1],
                    "account_name": key[2],
                    "interval_days": interval,
                    "hour": hour,
                    "is_default": row is None,
                    "needs_reentry": account["needs_reentry"],
                    "next_run": next_run.isoformat(timespec="minutes")
                    if next_run
                    else None,
                }
            )
        return entries

    def update_schedule(
        self,
        service: str,
        provider: str,
        account_name: str,
        interval_days: int,
        hour: int,
    ) -> dict[str, Any]:
        """Give one account a schedule of its own, overriding the default.

        Parameters
        ----------
        service, provider, account_name : str
            The account.
        interval_days : int
            Days between automatic syncs, ``0`` to turn them off.
        hour : int
            Earliest local hour of day (0-23) a sync may start.

        Returns
        -------
        dict[str, Any]
            The account's entry as :meth:`list_schedules` reports it.

        Raises
        ------
        ValidationException
            If the interval or hour is out of range.
        EntityNotFoundException
            If no such account is connected.
        """
        self._validate(interval_days, hour)
        key = (service, provider, account_name)
        self._require_account(key)
        self.schedule_repo.upsert(service, provider, account_name, interval_days, hour)
        return self._entry(key)

    def reset_schedule(
        self, service: str, provider: str, account_name: str
    ) -> dict[str, Any]:
        """Drop one account's own schedule, so it follows the default again.

        Parameters
        ----------
        service, provider, account_name : str
            The account.

        Returns
        -------
        dict[str, Any]
            The account's entry as :meth:`list_schedules` reports it.

        Raises
        ------
        EntityNotFoundException
            If no such account is connected.
        """
        key = (service, provider, account_name)
        self._require_account(key)
        self.schedule_repo.delete_for_account(*key)
        return self._entry(key)

    def get_default(self) -> dict[str, int]:
        """Return the schedule accounts without one of their own follow.

        Returns
        -------
        dict[str, int]
            ``interval_days`` (``0`` = off) and ``hour``.
        """
        interval_days, hour = self.schedule_repo.get_default()
        return {"interval_days": interval_days, "hour": hour}

    def update_default(
        self, interval_days: int, hour: int, clear_overrides: bool = False
    ) -> dict[str, int]:
        """Change the default schedule.

        Parameters
        ----------
        interval_days : int
            Days between automatic syncs, ``0`` to turn them off.
        hour : int
            Earliest local hour of day (0-23) a sync may start.
        clear_overrides : bool, optional
            Also drop every account's own schedule, so all of them follow the
            default. Otherwise those accounts keep theirs.

        Returns
        -------
        dict[str, int]
            The default as :meth:`get_default` reports it.

        Raises
        ------
        ValidationException
            If the interval or hour is out of range.
        """
        self._validate(interval_days, hour)
        self.schedule_repo.set_default(interval_days, hour, clear_overrides)
        return self.get_default()

    @staticmethod
    def _validate(interval_days: int, hour: int) -> None:
        """Refuse an interval or hour outside the allowed range."""
        if not 0 <= interval_days <= MAX_INTERVAL_DAYS:
            raise ValidationException(
                f"interval_days must be between 0 and {MAX_INTERVAL_DAYS}"
            )
        if not 0 <= hour <= 23:
            raise ValidationException("hour must be between 0 and 23")

    def _require_account(self, key: tuple[str, str, str]) -> None:
        """Refuse an account that is not connected."""
        if not any(
            (a["service"], a["provider"], a["account_name"]) == key
            for a in self.credentials_service.get_accounts_list()
        ):
            raise EntityNotFoundException("Account not found")

    def _entry(self, key: tuple[str, str, str]) -> dict[str, Any]:
        """Return one connected account's entry of :meth:`list_schedules`."""
        return next(
            e
            for e in self.list_schedules()
            if (e["service"], e["provider"], e["account_name"]) == key
        )

    def due_accounts(self, now: datetime | None = None) -> list[dict[str, Any]]:
        """Return the accounts whose automatic sync should start now.

        Parameters
        ----------
        now : datetime, optional
            The current local time; defaults to now.

        Returns
        -------
        list[dict[str, Any]]
            Schedule entries (see :meth:`list_schedules`) that are due and are
            not already syncing, most overdue first.
        """
        now = now or datetime.now()
        history = self._history()
        due = []
        for entry in self.list_schedules(now):
            if (
                entry["next_run"] is None
                or datetime.fromisoformat(entry["next_run"]) > now
            ):
                continue
            key = (entry["service"], entry["provider"], entry["account_name"])
            if any(status in history.get(key, {}) for status in _LIVE_STATUSES):
                live = max(history[key][s] for s in _LIVE_STATUSES if s in history[key])
                # A row stuck "in progress" by a server restart must not block
                # the account forever; a real run ends within its timeout.
                if now - live < timedelta(minutes=10):
                    continue
            due.append(entry)
        return sorted(due, key=lambda e: e["next_run"])
