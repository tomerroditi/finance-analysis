"""
Investments API routes.

Provides endpoints for investment tracking.
"""

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from backend.dependencies import get_database
from backend.routes.schemas import ApiRequestModel, IsoDateStr, require_iso_date
from backend.services.investments import InvestmentsService

router = APIRouter()


class InvestmentCreate(ApiRequestModel):
    """Request body for creating an investment."""

    category: str
    tag: str
    type: str
    name: str
    interest_rate: float | None = None
    interest_rate_type: str = "fixed"
    rate_spread: float | None = None
    commission_deposit: float | None = None
    commission_management: float | None = None
    commission_withdrawal: float | None = None
    liquidity_date: IsoDateStr | None = None
    maturity_date: IsoDateStr | None = None
    notes: str | None = None


_CLEARABLE_FIELDS = frozenset(
    {"commission_deposit", "commission_management", "liquidity_date"}
)


class InvestmentUpdate(ApiRequestModel):
    """Partial update of an investment.

    An omitted field is kept. An explicit ``null`` clears the liquidity date
    or a commission, and is ignored for every other field.
    """

    name: str | None = None
    type: str | None = None
    interest_rate: float | None = None
    interest_rate_type: str | None = None
    rate_spread: float | None = None
    closed_date: IsoDateStr | None = None
    commission_deposit: float | None = None
    commission_management: float | None = None
    liquidity_date: IsoDateStr | None = None
    notes: str | None = None


class BalanceSnapshotCreate(ApiRequestModel):
    """Request body for recording a balance snapshot."""

    date: IsoDateStr
    balance: float


class BalanceSnapshotUpdate(ApiRequestModel):
    """Partial update of a balance snapshot; ``None`` fields are kept."""

    date: IsoDateStr | None = None
    balance: float | None = None


@router.get("/")
def get_investments(
    include_closed: bool = False, db: Session = Depends(get_database)
) -> list[dict[str, Any]]:
    """Return all investment records.

    Parameters
    ----------
    include_closed : bool, optional
        When ``True``, include investments that have been closed.
        Defaults to ``False`` (active investments only).
    """
    service = InvestmentsService(db)
    return service.get_all_investments(include_closed=include_closed)


@router.get("/{investment_id}")
def get_investment(
    investment_id: int, db: Session = Depends(get_database)
) -> dict[str, Any]:
    """Get a specific investment by ID."""
    service = InvestmentsService(db)
    return service.get_investment(investment_id)


@router.get("/analysis/portfolio")
def get_portfolio_analysis(
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Get portfolio-level analysis and metrics."""
    service = InvestmentsService(db)
    return service.get_portfolio_overview()


@router.get("/analysis/balance-history")
def get_portfolio_balance_history(
    include_closed: bool = False,
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Get balance-over-time data for all investments."""
    service = InvestmentsService(db)
    return service.get_portfolio_balance_history(include_closed=include_closed)


@router.get("/{investment_id}/analysis")
def get_investment_analysis(
    investment_id: int,
    start_date: str | None = None,
    end_date: str | None = None,
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Return detailed analysis for a specific investment.

    Parameters
    ----------
    investment_id : int
        ID of the investment to analyse.
    start_date : str, optional
        ISO date string (YYYY-MM-DD) to restrict the transaction history.
    end_date : str, optional
        ISO date string (YYYY-MM-DD) to restrict the transaction history.
    """
    if start_date is not None:
        require_iso_date(start_date, "start_date")
    if end_date is not None:
        require_iso_date(end_date, "end_date")
    service = InvestmentsService(db)
    return service.get_investment_analysis(investment_id, start_date, end_date)


@router.post("/")
def create_investment(
    investment: InvestmentCreate, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Create a new investment."""
    service = InvestmentsService(db)
    service.create_investment(
        category=investment.category,
        tag=investment.tag,
        type_=investment.type,
        name=investment.name,
        interest_rate=investment.interest_rate,
        interest_rate_type=investment.interest_rate_type,
        rate_spread=investment.rate_spread,
        commission_deposit=investment.commission_deposit,
        commission_management=investment.commission_management,
        commission_withdrawal=investment.commission_withdrawal,
        liquidity_date=investment.liquidity_date,
        maturity_date=investment.maturity_date,
        notes=investment.notes,
    )
    return {"status": "success"}


@router.put("/{investment_id}")
def update_investment(
    investment_id: int,
    investment: InvestmentUpdate,
    db: Session = Depends(get_database),
) -> dict[str, str]:
    """Update an investment."""
    service = InvestmentsService(db)
    updates = {
        k: v
        for k, v in investment.model_dump(exclude_unset=True).items()
        if v is not None or k in _CLEARABLE_FIELDS
    }
    service.update_investment(investment_id, **updates)
    return {"status": "success"}


@router.post("/{investment_id}/close")
def close_investment(
    investment_id: int, closed_date: str, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Mark an investment as closed.

    Parameters
    ----------
    investment_id : int
        ID of the investment to close.
    closed_date : str
        ISO date string (YYYY-MM-DD) recording when the investment was closed.

    Raises
    ------
    ValidationException
        If ``closed_date`` is not a valid ``YYYY-MM-DD`` date.
    """
    require_iso_date(closed_date, "closed_date")
    service = InvestmentsService(db)
    service.close_investment(investment_id, closed_date)
    return {"status": "success"}


@router.post("/{investment_id}/reopen")
def reopen_investment(
    investment_id: int, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Reopen a closed investment."""
    service = InvestmentsService(db)
    service.reopen_investment(investment_id)
    return {"status": "success"}


@router.delete("/{investment_id}")
def delete_investment(
    investment_id: int, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Delete an investment."""
    service = InvestmentsService(db)
    service.delete_investment(investment_id)
    return {"status": "success"}


@router.get("/{investment_id}/balances")
def get_balance_snapshots(
    investment_id: int, db: Session = Depends(get_database)
) -> list[dict[str, Any]]:
    """Get all balance snapshots for an investment."""
    service = InvestmentsService(db)
    return service.get_balance_snapshots(investment_id)


@router.post("/{investment_id}/balances")
def create_balance_snapshot(
    investment_id: int,
    snapshot: BalanceSnapshotCreate,
    db: Session = Depends(get_database),
) -> dict[str, str]:
    """Create or update a balance snapshot for a specific date."""
    service = InvestmentsService(db)
    service.create_balance_snapshot(investment_id, snapshot.date, snapshot.balance)
    return {"status": "success"}


@router.post("/{investment_id}/balances/calculate")
def calculate_fixed_rate_snapshots(
    investment_id: int,
    end_date: str | None = None,
    db: Session = Depends(get_database),
) -> dict[str, str]:
    """Trigger fixed-rate auto-calculation of balance snapshots."""
    if end_date is not None:
        require_iso_date(end_date, "end_date")
    service = InvestmentsService(db)
    service.calculate_fixed_rate_snapshots(investment_id, end_date=end_date)
    return {"status": "success"}


@router.put("/{investment_id}/balances/{snapshot_id}")
def update_balance_snapshot(
    investment_id: int,
    snapshot_id: int,
    snapshot: BalanceSnapshotUpdate,
    db: Session = Depends(get_database),
) -> dict[str, str]:
    """Update an existing balance snapshot."""
    service = InvestmentsService(db)
    updates = {k: v for k, v in snapshot.model_dump().items() if v is not None}
    service.update_balance_snapshot(investment_id, snapshot_id, **updates)
    return {"status": "success"}


@router.delete("/{investment_id}/balances/{snapshot_id}")
def delete_balance_snapshot(
    investment_id: int,
    snapshot_id: int,
    db: Session = Depends(get_database),
) -> dict[str, str]:
    """Delete a balance snapshot."""
    service = InvestmentsService(db)
    service.delete_balance_snapshot(investment_id, snapshot_id)
    return {"status": "success"}
