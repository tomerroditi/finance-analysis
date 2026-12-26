"""
Analytics API routes.

Provides endpoints for financial analysis and reporting.
"""

from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.constants.refunds import RefundMode
from backend.dependencies import get_database
from backend.services.analysis import AnalysisService
from backend.services.cash_flow_basis import BASIS_NET_COST, Basis
from backend.services.insights import InsightsService
from backend.services.recurring_service import RecurringService

router = APIRouter()


class RecurringDecisionRequest(BaseModel):
    """One verdict on a detected recurring-charge candidate."""

    normalized: str = Field(
        ...,
        max_length=500,
        description="Normalized merchant key, as detection reported it.",
    )
    decision: str = Field(
        ...,
        description="'confirmed', 'dismissed', or 'pending' to undo a verdict.",
    )
    # Stored beside the verdict for audit, never read back. The client
    # already has them on screen, so taking them here is free; deriving them
    # server-side would mean a full detection pass per verdict.
    label: str | None = Field(
        None, max_length=500, description="Candidate's label when the user ruled."
    )
    amount: float | None = Field(
        None, description="Candidate's median amount when the user ruled."
    )
    cadence: str | None = Field(
        None, max_length=50, description="Candidate's cadence when the user ruled."
    )


class InsightDismissalRequest(BaseModel):
    """One insight card the user waved away."""

    key: str = Field(
        ..., description="The insight's key, exactly as /insights reported it."
    )


class RecurringDecisionsRequest(BaseModel):
    """A batch of verdicts, so "confirm all" is one round trip."""

    decisions: list[RecurringDecisionRequest]


class RecurringPriceDecisionRequest(BaseModel):
    """The user's answer to "is this the new price?" for one charge."""

    normalized: str = Field(..., max_length=500, description="The item's key.")
    decision: str = Field(..., description="'new_price' or 'one_off'.")
    charge_date: date = Field(..., description="The item's latest charge date.")
    amount: float = Field(
        ..., gt=0, allow_inf_nan=False, description="The latest charge's amount."
    )
    previous_amount: float = Field(
        ..., gt=0, allow_inf_nan=False, description="The price shown before it."
    )


@router.get("/overview")
def get_overview(
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Return an aggregate financial overview across all available data.

    Returns
    -------
    dict
        Summary metrics including total income, total expenses, and net balance.
    """
    service = AnalysisService(db)
    return service.get_overview()


@router.get("/net-balance-over-time")
def get_net_balance_over_time(
    db: Session = Depends(get_database),
) -> list[dict[str, Any]]:
    """Return the cumulative net balance trend over time.

    Returns
    -------
    list[dict]
        List of ``{date, net_balance}`` data points ordered chronologically.
    """
    service = AnalysisService(db)
    return service.get_net_balance_over_time()


@router.get("/income-expenses-over-time")
def get_income_expenses_over_time(
    db: Session = Depends(get_database),
    exclude_projects: bool = False,
    exclude_liabilities: bool = False,
    exclude_pending_refunds: bool = True,
) -> list[dict[str, Any]]:
    """Return monthly income and expense totals over time.

    Parameters
    ----------
    exclude_projects : bool
        If True, exclude project budget transactions.
    exclude_liabilities : bool
        If True, exclude liability/loan transactions.
    exclude_pending_refunds : bool
        If True, a purchase still awaiting its refund is left out. Refunds
        already matched to a purchase are netted out either way.

    Returns
    -------
    list[dict]
        List of ``{month, income, expenses}`` records ordered chronologically.
    """
    service = AnalysisService(db)
    return service.get_income_expenses_over_time(
        exclude_projects=exclude_projects,
        exclude_liabilities=exclude_liabilities,
        exclude_pending_refunds=exclude_pending_refunds,
    )


@router.get("/debt-payments-over-time")
def get_debt_payments_over_time(
    db: Session = Depends(get_database),
) -> list[dict[str, Any]]:
    """Return monthly debt payment totals over time."""
    service = AnalysisService(db)
    return service.get_debt_payments_over_time()


@router.get("/expenses-by-category-over-time")
def get_expenses_by_category_over_time(
    db: Session = Depends(get_database),
    refunds: RefundMode = RefundMode.PENDING,
    exclude_projects: bool = False,
    exclude_liabilities: bool = False,
    basis: Basis = BASIS_NET_COST,
) -> list[dict[str, Any]]:
    """Return monthly expenses broken down by category.

    Parameters
    ----------
    refunds : RefundMode
        ``none`` counts a linked refund and its purchase each in their own
        month, ``linked`` nets them against the purchase's category, and
        ``pending`` also takes off a purchase still awaiting its refund.
    exclude_projects : bool
        If True, categories owned by a project budget are left out.
    exclude_liabilities : bool
        If True, debt payments (loan principal) are left out.
    basis : {"net_cost", "cash_flow"}
        How purchases and refunds are counted (see
        ``backend.services.cash_flow_basis``). ``refunds`` applies to net
        cost only.
    """
    service = AnalysisService(db)
    return service.get_expenses_by_category_over_time(
        refunds=refunds,
        exclude_projects=exclude_projects,
        exclude_liabilities=exclude_liabilities,
        basis=basis,
    )


@router.get("/income-by-source-over-time")
def get_income_by_source_over_time(
    db: Session = Depends(get_database),
    refunds: RefundMode = RefundMode.PENDING,
    exclude_liabilities: bool = False,
    exclude_projects: bool = False,
    basis: Basis = BASIS_NET_COST,
) -> list[dict[str, Any]]:
    """Return monthly income broken down by source (category+tag).

    Parameters
    ----------
    refunds : RefundMode
        ``none`` leaves a linked refund that landed in an income category
        in; ``linked`` and ``pending`` net it against its purchase.
    exclude_liabilities : bool
        If True, loan receipts are left out — the income half of the switch
        that drops debt payments from the expense breakdown.
    exclude_projects : bool
        If True, refunds in a project's category are left out (cash-flow
        basis only — net cost has no refunds on the income side).
    basis : {"net_cost", "cash_flow"}
        How purchases and refunds are counted (see
        ``backend.services.cash_flow_basis``). ``refunds`` applies to net
        cost only.

    Returns
    -------
    list[dict]
        List of ``{month, sources: {label: amount}, total}`` records
        ordered chronologically. Prior Wealth is excluded.
    """
    service = AnalysisService(db)
    return service.get_income_by_source_over_time(
        refunds=refunds,
        exclude_liabilities=exclude_liabilities,
        exclude_projects=exclude_projects,
        basis=basis,
    )


@router.get("/income-by-source")
def get_income_by_source(
    start: date | None = Query(None),
    end: date | None = Query(None),
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Return total income amount per source (category+tag) for a date window.

    Parameters
    ----------
    start, end : date | None
        Inclusive ``YYYY-MM-DD`` bounds. Omit both for all-time.

    Returns
    -------
    dict
        ``{sources: [{label, amount, share}], total, start, end}`` with sources
        sorted by amount descending. Prior Wealth and credit-card source are
        excluded.
    """
    service = AnalysisService(db)
    return service.get_income_by_source(start=start, end=end)


@router.get("/monthly-expenses")
def get_monthly_expenses(
    exclude_pending_refunds: bool = Query(True),
    include_projects: bool = Query(False),
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Return monthly expense totals and rolling averages.

    Calculates expenses using the same methodology as the monthly budget:
    split-aware, excludes non-expense categories, and optionally excludes
    pending refund transactions.

    Parameters
    ----------
    exclude_pending_refunds : bool
        When True, excludes transactions marked as pending refunds.
        Default is True.
    include_projects : bool
        When True, includes project expenses as a separate series.
        Default is False.

    Returns
    -------
    dict
        Dictionary with ``months`` list and ``avg_3_months``,
        ``avg_6_months``, ``avg_12_months`` averages.
    """
    service = AnalysisService(db)
    # The dashboard's expense KPI is a cashflow figure: a refund cancels the
    # purchase it repays whatever month it arrived in.
    return service.get_monthly_expenses(
        exclude_pending_refunds, include_projects, net_refunds=True
    )


@router.get("/recurring")
def get_recurring(
    include_dismissed: bool = Query(
        False, description="Include candidates the user dismissed."
    ),
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Return detected recurring-charge candidates (subscriptions, bills).

    Each item carries a ``confirmation`` verdict; only confirmed ones feed the
    budget overview, the forecast and the insight cards.

    Parameters
    ----------
    include_dismissed : bool, optional
        When True, dismissed candidates are listed too. Default False.

    Returns
    -------
    dict
        ``{items, total_monthly, pending_monthly, pending_count,
        confirmed_count, dismissed_count}``. See
        ``RecurringService.get_recurring``.
    """
    service = RecurringService(db)
    return service.get_recurring(include_dismissed=include_dismissed)


@router.post("/recurring/decisions")
def set_recurring_decisions(
    payload: RecurringDecisionsRequest,
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Record the user's verdicts on detected recurring-charge candidates.

    Parameters
    ----------
    payload : RecurringDecisionsRequest
        The verdicts to store.

    Returns
    -------
    dict
        ``{updated: [{normalized, decision}]}``.
    """
    service = RecurringService(db)
    return service.set_decisions([entry.model_dump() for entry in payload.decisions])


@router.post("/recurring/price-decisions")
def set_recurring_price_decision(
    payload: RecurringPriceDecisionRequest,
    db: Session = Depends(get_database),
) -> dict[str, str]:
    """Record whether a confirmed charge's changed price is there to stay.

    Parameters
    ----------
    payload : RecurringPriceDecisionRequest
        The answer and the charge it is about.

    Returns
    -------
    dict
        ``{normalized, decision}``.
    """
    return RecurringService(db).set_price_decision(
        payload.normalized,
        payload.decision,
        payload.charge_date,
        payload.amount,
        payload.previous_amount,
    )


@router.get("/insights")
def get_insights(
    db: Session = Depends(get_database),
) -> list[dict[str, Any]]:
    """Return rule-based financial insight cards.

    Returns
    -------
    list[dict]
        Insight cards as ``{code, key, severity, data}``. See
        ``InsightsService.get_insights``.
    """
    service = InsightsService(db)
    return service.get_insights()


@router.post("/insights/dismiss")
def dismiss_insight(
    payload: InsightDismissalRequest,
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Hide one insight card.

    The dismissal is keyed to what the card is *about*, so it lapses on its
    own once that changes — next month's spike in the same category, or the
    next price change for the same subscription, is a new card.

    Parameters
    ----------
    payload : InsightDismissalRequest
        The card to hide.

    Returns
    -------
    dict
        ``{key, dismissed}``.
    """
    service = InsightsService(db)
    return service.dismiss(payload.key)


@router.post("/insights/restore")
def restore_insight(
    payload: InsightDismissalRequest,
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Undo a dismissal, letting the card come back.

    Parameters
    ----------
    payload : InsightDismissalRequest
        The card to bring back.

    Returns
    -------
    dict
        ``{key, dismissed}``.
    """
    service = InsightsService(db)
    return service.restore(payload.key)


@router.get("/cash-flow-forecast")
def get_cash_flow_forecast(
    db: Session = Depends(get_database),
) -> dict[str, Any]:
    """Return the current-month cash-flow forecast.

    Combines month-to-date actuals with trend-based projection to estimate
    the month-end bank balance and the "safe to spend" figure.

    Returns
    -------
    dict
        Forecast metrics plus a ``daily`` trajectory for charting. See
        ``AnalysisService.get_cash_flow_forecast``.
    """
    service = AnalysisService(db)
    return service.get_cash_flow_forecast()


@router.get("/net-worth-over-time")
def get_net_worth_over_time(
    db: Session = Depends(get_database),
) -> list[dict[str, Any]]:
    """Return the net worth trend over time including investment balances.

    Returns
    -------
    list[dict]
        List of ``{date, net_worth}`` data points ordered chronologically,
        incorporating bank balances, investments, and cumulative transactions.
    """
    service = AnalysisService(db)
    return service.get_net_worth_over_time()
