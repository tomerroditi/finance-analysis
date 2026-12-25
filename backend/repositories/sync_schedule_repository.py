"""Repository for per-account automatic-sync schedules."""

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from backend.models.sync_schedule import SyncSchedule


class SyncScheduleRepository:
    """Read and write the ``sync_schedules`` table."""

    def __init__(self, db: Session) -> None:
        """Initialize the repository.

        Parameters
        ----------
        db : Session
            SQLAlchemy session for database operations.
        """
        self.db = db

    def get_all(self) -> dict[tuple[str, str, str], SyncSchedule]:
        """Return every stored schedule keyed by ``(service, provider, account)``.

        Returns
        -------
        dict[tuple[str, str, str], SyncSchedule]
            Stored rows; accounts on the default schedule are absent.
        """
        rows = self.db.execute(select(SyncSchedule)).scalars().all()
        return {(r.service, r.provider, r.account_name): r for r in rows}

    def upsert(
        self,
        service: str,
        provider: str,
        account_name: str,
        interval_days: int,
        hour: int,
    ) -> None:
        """Insert or update one account's schedule.

        Parameters
        ----------
        service, provider, account_name : str
            The account.
        interval_days : int
            Days between automatic syncs (``0`` = off).
        hour : int
            Earliest local hour an automatic sync may start.
        """
        row = self.db.execute(
            select(SyncSchedule).where(
                SyncSchedule.service == service,
                SyncSchedule.provider == provider,
                SyncSchedule.account_name == account_name,
            )
        ).scalar_one_or_none()
        if row is None:
            row = SyncSchedule(
                service=service, provider=provider, account_name=account_name
            )
            self.db.add(row)
        row.interval_days = interval_days
        row.hour = hour
        self.db.commit()

    def delete_for_account(self, service: str, provider: str, account: str) -> None:
        """Delete one account's schedule, if it has one.

        Parameters
        ----------
        service, provider, account : str
            The account.
        """
        self.db.execute(
            delete(SyncSchedule).where(
                SyncSchedule.service == service,
                SyncSchedule.provider == provider,
                SyncSchedule.account_name == account,
            )
        )
        self.db.commit()
