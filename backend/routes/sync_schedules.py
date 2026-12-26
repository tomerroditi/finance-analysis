"""Automatic data-sync schedule API routes.

Connected accounts sync on one default schedule (weekly until changed), which
any account can override with its own; these routes read and change both.
"""

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.dependencies import get_database
from backend.services.sync_schedule_service import (
    MAX_INTERVAL_DAYS,
    SyncScheduleService,
)

router = APIRouter()


class SyncScheduleUpdate(BaseModel):
    """Request body for changing one account's automatic-sync schedule."""

    service: str
    provider: str
    account_name: str
    interval_days: int = Field(ge=0, le=MAX_INTERVAL_DAYS)
    hour: int = Field(ge=0, le=23)


class SyncScheduleDefaultUpdate(BaseModel):
    """Request body for changing the default automatic-sync schedule."""

    interval_days: int = Field(ge=0, le=MAX_INTERVAL_DAYS)
    hour: int = Field(ge=0, le=23)
    clear_overrides: bool = False


@router.get("/")
def list_sync_schedules(db: Session = Depends(get_database)) -> list[dict[str, Any]]:
    """Return every connected account's schedule and next automatic sync.

    Returns
    -------
    list[dict]
        One entry per account with ``service``, ``provider``,
        ``account_name``, ``interval_days`` (``0`` = off), ``hour``,
        ``is_default``, ``needs_reentry`` and ``next_run``.
    """
    return SyncScheduleService(db).list_schedules()


@router.put("/")
def update_sync_schedule(
    data: SyncScheduleUpdate, db: Session = Depends(get_database)
) -> dict[str, Any]:
    """Give one account an automatic-sync schedule of its own.

    Parameters
    ----------
    data : SyncScheduleUpdate
        The account and its new ``interval_days`` / ``hour``.

    Returns
    -------
    dict
        The account's updated entry, with its recomputed ``next_run``.
    """
    return SyncScheduleService(db).update_schedule(
        data.service, data.provider, data.account_name, data.interval_days, data.hour
    )


@router.delete("/")
def reset_sync_schedule(
    service: str,
    provider: str,
    account_name: str,
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Drop one account's own schedule, so it follows the default again.

    Parameters
    ----------
    service, provider, account_name : str
        The account.

    Returns
    -------
    dict
        The account's updated entry, with its recomputed ``next_run``.
    """
    return SyncScheduleService(db).reset_schedule(service, provider, account_name)


@router.get("/default")
def get_default_sync_schedule(db: Session = Depends(get_database)) -> dict[str, int]:
    """Return the schedule accounts without one of their own follow.

    Returns
    -------
    dict
        ``interval_days`` (``0`` = off) and ``hour``.
    """
    return SyncScheduleService(db).get_default()


@router.put("/default")
def update_default_sync_schedule(
    data: SyncScheduleDefaultUpdate, db: Session = Depends(get_database)
) -> dict[str, int]:
    """Change the default automatic-sync schedule.

    Parameters
    ----------
    data : SyncScheduleDefaultUpdate
        The new ``interval_days`` / ``hour``, and whether to also drop every
        account's own schedule.

    Returns
    -------
    dict
        The stored default.
    """
    return SyncScheduleService(db).update_default(
        data.interval_days, data.hour, data.clear_overrides
    )
