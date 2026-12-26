"""Repository for the automatic-sync schedules: the default and the overrides."""

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from backend.models.sync_schedule import SyncSchedule, SyncScheduleDefault

# The default schedule until the user changes it.
DEFAULT_INTERVAL_DAYS = 7
DEFAULT_HOUR = 9


class SyncScheduleRepository:
    """Read and write the default schedule and the accounts' own ones."""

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

    def _default_row(self) -> SyncScheduleDefault | None:
        """Return the stored default, or ``None`` when it was never changed."""
        return self.db.execute(select(SyncScheduleDefault)).scalars().first()

    def get_default(self) -> tuple[int, int]:
        """Return the default schedule.

        Returns
        -------
        tuple[int, int]
            Days between automatic syncs (``0`` = off) and the earliest local
            hour one may start; the built-in ones until the user changes them.
        """
        row = self._default_row()
        if row is None:
            return DEFAULT_INTERVAL_DAYS, DEFAULT_HOUR
        return row.interval_days, row.hour

    def set_default(
        self, interval_days: int, hour: int, clear_overrides: bool = False
    ) -> None:
        """Store the default schedule.

        Parameters
        ----------
        interval_days : int
            Days between automatic syncs (``0`` = off).
        hour : int
            Earliest local hour an automatic sync may start.
        clear_overrides : bool, optional
            Also delete every account's own schedule, in the same commit.
        """
        row = self._default_row()
        if row is None:
            row = SyncScheduleDefault()
            self.db.add(row)
        row.interval_days = interval_days
        row.hour = hour
        if clear_overrides:
            self.db.execute(delete(SyncSchedule))
        self.db.commit()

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
