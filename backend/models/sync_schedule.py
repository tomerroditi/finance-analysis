"""Per-account automatic data-sync schedule."""

from sqlalchemy import Column, Integer, String, UniqueConstraint

from backend.constants.tables import Tables
from backend.models.base import Base, TimestampMixin


class SyncSchedule(Base, TimestampMixin):
    """How often one connected account is synced without the user asking.

    An account with no row follows the default schedule
    (``SyncScheduleService.DEFAULT_INTERVAL_DAYS`` at
    ``SyncScheduleService.DEFAULT_HOUR``); a row is written only once the
    user changes it.

    Attributes
    ----------
    service : str
        Service type (``banks``, ``credit_cards``, ``insurances``).
    provider : str
        Provider identifier.
    account_name : str
        User-assigned account label.
    interval_days : int
        Days between automatic syncs; ``0`` turns automatic sync off.
    hour : int
        Local hour of day (0-23) before which an automatic sync never starts,
        so a code request does not arrive in the middle of the night.
    """

    __tablename__ = Tables.SYNC_SCHEDULES.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    service = Column(String, nullable=False)
    provider = Column(String, nullable=False)
    account_name = Column(String, nullable=False)
    interval_days = Column(Integer, nullable=False)
    hour = Column(Integer, nullable=False)

    __table_args__ = (
        UniqueConstraint(
            "service", "provider", "account_name", name="uq_sync_schedule_account"
        ),
    )
