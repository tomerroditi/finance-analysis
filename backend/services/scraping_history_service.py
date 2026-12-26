"""Scrape-history reads that work without the scraper stack.

``ScrapingService`` can only be imported where Playwright is installed —
it reaches the scraper adapter, which reaches Playwright. The scrape
*history* is a plain DB read with no such dependency, so it lives here
instead: the hosted demo has no Playwright, and without this split every
data source there reports "Never synced".
"""

from typing import Any

from sqlalchemy.orm import Session

from backend.constants.providers import CredentialStorage
from backend.repositories.credentials_repository import CredentialsRepository
from backend.repositories.scraping_history_repository import (
    ScrapingHistoryRepository,
)
from backend.repositories.sync_schedule_repository import SyncScheduleRepository


class ScrapingHistoryService:
    """Read-only view over the scrape audit trail.

    Parameters
    ----------
    db : Session
        SQLAlchemy session used for both repositories.
    """

    def __init__(self, db: Session) -> None:
        self.credentials_repo = CredentialsRepository(db)
        self.scraping_history_repo = ScrapingHistoryRepository(db)
        self.schedule_repo = SyncScheduleRepository(db)

    def get_last_scrape_dates(self) -> list[dict[str, Any]]:
        """Get the last successful and last failed scrape of every account.

        Returns
        -------
        list[dict[str, Any]]
            One entry per configured account, with ``service``, ``provider``,
            ``account_name``, ``last_scrape_date`` (``None`` for an account
            that has never scraped successfully), ``last_failed_date``
            (``None`` for one that has never failed) and ``sync_interval_days``
            (how often its automatic-sync schedule runs, ``0`` when off or when
            the account asks for login details and so never syncs by itself), so a
            client can tell an overdue account from one simply waiting its turn.
        """
        last_failures = {
            (service, provider, account): latest
            for service, provider, account, status, latest in (
                self.scraping_history_repo.get_last_scrape_dates_by_status()
            )
            if status == ScrapingHistoryRepository.FAILED
        }
        default_interval, _ = self.schedule_repo.get_default()
        overrides = self.schedule_repo.get_all()
        result = []
        for acc in self.credentials_repo.list_accounts():
            key = (acc["service"], acc["provider"], acc["account_name"])
            override = overrides.get(key)
            if acc["storage_mode"] != CredentialStorage.ALL.value:
                interval = 0
            else:
                interval = override.interval_days if override else default_interval
            last_scrape = self.scraping_history_repo.get_last_successful_scrape_date(
                *key
            )
            result.append(
                {
                    "service": acc["service"],
                    "provider": acc["provider"],
                    "account_name": acc["account_name"],
                    "last_scrape_date": last_scrape,
                    "last_failed_date": last_failures.get(key),
                    "sync_interval_days": interval,
                }
            )
        return result
