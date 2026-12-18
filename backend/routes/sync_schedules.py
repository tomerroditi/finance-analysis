"""Automatic data-sync schedule API routes.

Every connected account syncs on its own schedule (weekly by default); these
routes read and change it.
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
    """Change one account's automatic-sync schedule.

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
