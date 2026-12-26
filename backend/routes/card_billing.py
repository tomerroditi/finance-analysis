"""
Card billing API routes.

When each connected credit card bills, and which bank account pays it.
"""

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from backend.dependencies import get_database
from backend.services.card_billing_service import CardBillingService

router = APIRouter()


class CardCanceledRequest(BaseModel):
    """Which card, and whether it is canceled."""

    provider: str
    account_name: str
    account_number: str
    canceled: bool


@router.get("/")
def get_card_billing(db: Session = Depends(get_database)) -> list[dict[str, Any]]:
    """Return every card login's cards with their billing day and paying account."""
    return CardBillingService(db).get_all()


@router.put("/canceled")
def set_card_canceled(
    body: CardCanceledRequest, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Mark one card as canceled, or as in use again."""
    CardBillingService(db).set_canceled(
        body.provider, body.account_name, body.account_number, body.canceled
    )
    return {"status": "success"}
