"""
Liabilities API routes.

Provides endpoints for liability (loan/debt) tracking.
"""

from typing import Any

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from backend.dependencies import get_database
from backend.routes.schemas import ApiRequestModel, IsoDateStr
from backend.services.liabilities_service import LiabilitiesService

router = APIRouter()


class LiabilityCreate(ApiRequestModel):
    """Request body for creating a liability (loan)."""

    name: str
    tag: str
    principal_amount: float
    term_months: int
    start_date: IsoDateStr
    interest_rate: float | None = None
    loan_type: str = "fixed_unlinked"
    amortization_method: str = "shpitzer"
    rate_spread: float | None = None
    rate_reset_months: int | None = None
    lender: str | None = None
    notes: str | None = None


class LiabilityUpdate(ApiRequestModel):
    """Partial update of a liability; only fields sent are applied."""

    name: str | None = None
    lender: str | None = None
    loan_type: str | None = None
    interest_rate: float | None = None
    rate_spread: float | None = None
    rate_reset_months: int | None = None
    paid_off_date: IsoDateStr | None = None
    notes: str | None = None


@router.get("/")
def get_liabilities(
    include_paid_off: bool = False, db: Session = Depends(get_database)
) -> list[dict[str, Any]]:
    """Return all liability records.

    Parameters
    ----------
    include_paid_off : bool, optional
        When ``True``, include liabilities that have been paid off.
        Defaults to ``False`` (active liabilities only).
    """
    service = LiabilitiesService(db)
    return service.get_all_liabilities(include_paid_off=include_paid_off)


@router.get("/debt-over-time")
def get_debt_over_time(
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Return debt-over-time data for all active liabilities using actual transactions."""
    service = LiabilitiesService(db)
    return service.get_debt_over_time()


@router.get("/detect-transactions")
def detect_tag_transactions(
    tag: str, db: Session = Depends(get_database)
) -> dict[str, Any]:
    """Detect existing transactions for a liability tag.

    Returns receipt info (date, amount) and payment list to help
    auto-populate the create form.
    """
    service = LiabilitiesService(db)
    return service.detect_tag_transactions(tag)


@router.get("/{liability_id}/analysis")
def get_liability_analysis(
    liability_id: int, db: Session = Depends(get_database)
) -> dict[str, Any]:
    """Return detailed analysis for a specific liability."""
    service = LiabilitiesService(db)
    return service.get_liability_analysis(liability_id)


@router.get("/{liability_id}/transactions")
def get_liability_transactions(
    liability_id: int, db: Session = Depends(get_database)
) -> list[dict[str, Any]]:
    """Return all transactions associated with a specific liability."""
    service = LiabilitiesService(db)
    return service.get_liability_transactions(liability_id)


@router.get("/{liability_id}")
def get_liability(
    liability_id: int, db: Session = Depends(get_database)
) -> dict[str, Any]:
    """Get a specific liability by ID."""
    service = LiabilitiesService(db)
    return service.get_liability(liability_id)


@router.post("/")
def create_liability(
    liability: LiabilityCreate, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Create a new liability."""
    service = LiabilitiesService(db)
    service.create_liability(
        name=liability.name,
        tag=liability.tag,
        principal_amount=liability.principal_amount,
        interest_rate=liability.interest_rate,
        term_months=liability.term_months,
        start_date=liability.start_date,
        loan_type=liability.loan_type,
        amortization_method=liability.amortization_method,
        rate_spread=liability.rate_spread,
        rate_reset_months=liability.rate_reset_months,
        lender=liability.lender,
        notes=liability.notes,
    )
    return {"status": "success"}


@router.put("/{liability_id}")
def update_liability(
    liability_id: int,
    liability: LiabilityUpdate,
    db: Session = Depends(get_database),
) -> dict[str, str]:
    """Update a liability."""
    service = LiabilitiesService(db)
    updates = liability.model_dump(exclude_unset=True)
    service.update_liability(liability_id, **updates)
    return {"status": "success"}


class PayOffRequest(ApiRequestModel):
    """Request body for marking a liability as paid off."""

    paid_off_date: IsoDateStr


@router.post("/{liability_id}/pay-off")
def pay_off_liability(
    liability_id: int, body: PayOffRequest, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Mark a liability as paid off.

    Parameters
    ----------
    liability_id : int
        ID of the liability to pay off.
    body : PayOffRequest
        Request body with ``paid_off_date`` (YYYY-MM-DD).
    """
    service = LiabilitiesService(db)
    service.mark_paid_off(liability_id, body.paid_off_date)
    return {"status": "success"}


@router.post("/{liability_id}/reopen")
def reopen_liability(
    liability_id: int, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Reopen a paid-off liability."""
    service = LiabilitiesService(db)
    service.reopen(liability_id)
    return {"status": "success"}


class PaymentBody(ApiRequestModel):
    """A payment made on a loan, as the user recorded it."""

    date: IsoDateStr
    amount: float


class NewPayment(PaymentBody):
    """A payment to record; one filled in from the plan names its number."""

    payment_number: int | None = None


class NewPayments(ApiRequestModel):
    """Request body for recording payments on a loan."""

    payments: list[NewPayment]


@router.post("/{liability_id}/payments")
def add_payments(
    liability_id: int, body: NewPayments, db: Session = Depends(get_database)
) -> dict[str, Any]:
    """Record payments the app has no transaction for, all or none of them."""
    service = LiabilitiesService(db)
    added = service.add_payments(liability_id, [p.model_dump() for p in body.payments])
    return {"status": "success", "payments_added": added}


@router.put("/{liability_id}/payments/{payment_id}")
def update_payment(
    liability_id: int,
    payment_id: int,
    body: PaymentBody,
    db: Session = Depends(get_database),
) -> dict[str, str]:
    """Change the date and amount of a recorded payment."""
    LiabilitiesService(db).update_payment(
        liability_id, payment_id, body.date, body.amount
    )
    return {"status": "success"}


@router.delete("/{liability_id}/payments/{payment_id}")
def delete_payment(
    liability_id: int, payment_id: int, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Remove a recorded payment."""
    LiabilitiesService(db).delete_payment(liability_id, payment_id)
    return {"status": "success"}


@router.delete("/{liability_id}")
def delete_liability(
    liability_id: int, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Delete a liability."""
    service = LiabilitiesService(db)
    service.delete_liability(liability_id)
    return {"status": "success"}
