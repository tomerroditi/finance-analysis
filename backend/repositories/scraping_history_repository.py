"""Scraping history repository with SQLAlchemy ORM."""

from datetime import date, datetime

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from backend.models.scraping import ScrapingHistory


class ScrapingHistoryRepository:
    """Repository for the scraping audit trail (one row per scrape attempt)."""

    FAILED = "failed"
    SUCCESS = "success"
    CANCELED = "canceled"
    IN_PROGRESS = "in_progress"
    WAITING_FOR_2FA = "waiting_for_2fa"

    def __init__(self, db: Session) -> None:
        """Initialize the repository.

        Parameters
        ----------
        db : Session
            SQLAlchemy database session used for all ORM operations.
        """
        self.db = db

    def record_scrape_start(
        self,
        service_name: str,
        provider_name: str,
        account_name: str,
        start_date: date,
        status: str = IN_PROGRESS,
    ) -> int:
        """Record the start of a scraping operation and return its ID.

        Parameters
        ----------
        service_name : str
            Name of the financial service being scraped (e.g. "credit_cards", "banks").
        provider_name : str
            Name of the specific provider being scraped (e.g. "isracard", "hapoalim").
        account_name : str
            Identifier of the account being scraped.
        start_date : date
            Start date for the data range to be scraped.
        status : str, optional
            Initial status to record for the operation, by default IN_PROGRESS.

        Returns
        -------
        int
            Unique scraping history record ID used to update the record on completion
            via `record_scrape_end`.
        """
        history = ScrapingHistory(
            service_name=service_name,
            provider_name=provider_name,
            account_name=account_name,
            date=datetime.now().isoformat(),
            status=status,
            start_date=start_date.isoformat(),
        )
        self.db.add(history)
        self.db.commit()
        return history.id

    def record_scrape_end(
        self,
        scrape_id: int,
        status: str,
        error_message: str | None = None,
        error_type: str | None = None,
    ) -> None:
        """Update a scraping record with its final status and optional error.

        Parameters
        ----------
        scrape_id : int
            ID of the scraping record to update, as returned by `record_scrape_start`.
        status : str
            Final status of the scraping operation. Expected values are SUCCESS,
            FAILED, or CANCELED.
        error_message : str, optional
            Technical error details if status is FAILED — the provider's own
            message or the exception text. By default None.
        error_type : str, optional
            Failure category (``INVALID_PASSWORD``, ``TIMEOUT``,
            ``GENERAL_ERROR``, …) used to pick the user-facing message, keeping
            ``error_message`` free to carry the raw provider text. By default
            None.
        """
        stmt = (
            update(ScrapingHistory)
            .where(ScrapingHistory.id == scrape_id)
            .values(
                status=status,
                error_message=error_message,
                error_type=error_type,
            )
        )
        self.db.execute(stmt)
        self.db.commit()

    def update_status(self, scrape_id: int, status: str) -> None:
        """Update the status of a scraping operation.

        Parameters
        ----------
        scrape_id : int
            ID of the scraping record to update.
        status : str
            New status value.
        """
        stmt = (
            update(ScrapingHistory)
            .where(ScrapingHistory.id == scrape_id)
            .values(status=status)
        )
        self.db.execute(stmt)
        self.db.commit()

    def get_scraping_status(self, scrape_id: int) -> str | None:
        """Get the current status of a scraping operation.

        Parameters
        ----------
        scrape_id : int
            ID of the scraping record to look up.

        Returns
        -------
        str or None
            Current status string for the record. Possible values are IN_PROGRESS,
            SUCCESS, FAILED, CANCELED, or WAITING_FOR_2FA. Returns None if no
            record with the given ID exists.
        """
        stmt = select(ScrapingHistory.status).where(ScrapingHistory.id == scrape_id)
        return self.db.execute(stmt).scalar()

    def get_error(self, scrape_id: int) -> tuple[str | None, str | None]:
        """Get both the error detail and its category in one query.

        Parameters
        ----------
        scrape_id : int
            ID of the scraping record to look up.

        Returns
        -------
        tuple[str or None, str or None]
            ``(error_message, error_type)``. Both are None when no error was
            recorded or no such record exists. ``error_type`` is None for rows
            written before the column existed — callers should fall back to
            displaying ``error_message``.
        """
        stmt = select(ScrapingHistory.error_message, ScrapingHistory.error_type).where(
            ScrapingHistory.id == scrape_id
        )
        row = self.db.execute(stmt).first()
        return (row[0], row[1]) if row else (None, None)

    def count_failures_reaching_back(
        self, service_name: str, provider_name: str, account_name: str, before: date
    ) -> int:
        """Count an account's failed scrapes that asked for data before a date.

        Failures the login itself explains (a wrong password, a blocked
        account) are left out: how far back the scrape reached did not matter.

        Parameters
        ----------
        service_name, provider_name, account_name : str
            The account.
        before : date
            Only scrapes whose window started before this date count.

        Returns
        -------
        int
            The number of such scrapes.
        """
        stmt = select(func.count(ScrapingHistory.id)).where(
            ScrapingHistory.service_name == service_name,
            ScrapingHistory.provider_name == provider_name,
            ScrapingHistory.account_name == account_name,
            ScrapingHistory.status == self.FAILED,
            ScrapingHistory.error_type.in_(("TIMEOUT", "GENERIC", "GENERAL_ERROR")),
            ScrapingHistory.start_date < before.isoformat(),
        )
        return self.db.execute(stmt).scalar() or 0

    def get_last_successful_scrape_date(
        self, service_name: str, provider_name: str, account_name: str
    ) -> str | None:
        """Get the last successful scraping date for an account.

        Parameters
        ----------
        service_name : str
            Name of the financial service (e.g. "credit_cards", "banks").
        provider_name : str
            Name of the specific provider (e.g. "isracard", "hapoalim").
        account_name : str
            Identifier of the account.

        Returns
        -------
        str or None
            ISO datetime string of the most recent successful scrape for the
            given account, or None if the account has never been scraped
            successfully.
        """
        stmt = (
            select(ScrapingHistory.date)
            .where(
                ScrapingHistory.service_name == service_name,
                ScrapingHistory.provider_name == provider_name,
                ScrapingHistory.account_name == account_name,
                ScrapingHistory.status == self.SUCCESS,
            )
            .order_by(ScrapingHistory.date.desc())
            .limit(1)
        )

        return self.db.execute(stmt).scalar()

    def get_last_scrape_dates_by_status(self) -> list[tuple[str, str, str, str, str]]:
        """Return the latest scrape date of every account per outcome.

        Returns
        -------
        list[tuple[str, str, str, str, str]]
            ``(service, provider, account, status, latest ISO date)`` rows.
        """
        stmt = select(
            ScrapingHistory.service_name,
            ScrapingHistory.provider_name,
            ScrapingHistory.account_name,
            ScrapingHistory.status,
            func.max(ScrapingHistory.date),
        ).group_by(
            ScrapingHistory.service_name,
            ScrapingHistory.provider_name,
            ScrapingHistory.account_name,
            ScrapingHistory.status,
        )
        return [tuple(row) for row in self.db.execute(stmt).all()]

    def delete_for_account(self, service: str, provider: str, account: str) -> None:
        """Delete all scrape history for one account.

        Called when the account's credentials are removed. Left behind, the
        history still answers "when did we last scrape this account?", so
        re-adding the account resumes from that watermark instead of doing
        the fresh-account two-year backfill — silently losing that history
        with no way for the user to force it.

        Parameters
        ----------
        service : str
            Service type (e.g. ``"banks"``).
        provider : str
            Provider identifier.
        account : str
            Account name.
        """
        stmt = delete(ScrapingHistory).where(
            ScrapingHistory.service_name == service,
            ScrapingHistory.provider_name == provider,
            ScrapingHistory.account_name == account,
        )
        self.db.execute(stmt)
        self.db.commit()
