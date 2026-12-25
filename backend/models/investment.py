"""Investment tracking model."""

from sqlalchemy import Column, Float, Integer, String, Text

from backend.constants.tables import Tables
from backend.models.base import Base, TimestampMixin

SYNC_CLOSED = "closed"
SYNC_DECLINED = "declined"


class Investment(Base, TimestampMixin):
    """ORM model for a tracked investment instrument.

    Each investment is identified by its ``category`` + ``tag`` pair, which
    corresponds to the category/tag used on manual investment transactions.
    ``prior_wealth_amount`` captures the total invested before the app started
    tracking, computed from the sum of manual investment transactions at startup.

    Attributes
    ----------
    category : str
        Category grouping this investment (e.g. ``Investments``).
    tag : str
        Tag identifying this specific instrument (e.g. ``Pension``).
    type : str
        Instrument type (e.g. ``pension``, ``stocks``, ``savings``).
    name : str
        Human-readable name of the investment.
    interest_rate : float, optional
        Annual interest/return rate as a percentage (e.g. ``5`` for 5 %).
    interest_rate_type : str
        Rate type: ``fixed``, ``variable``, or ``prime_linked`` (rate =
        Israeli prime + ``rate_spread``, tracks Bank of Israel decisions).
    rate_spread : float, optional
        Spread over the prime rate in percentage points (may be
        negative, e.g. ``-1.5`` for a savings account paying prime − 1.5).
        Only meaningful for ``prime_linked`` investments.
    commission_deposit : float, optional
        Commission charged on deposits (percentage).
    commission_management : float, optional
        Ongoing management fee (percentage per year).
    commission_withdrawal : float, optional
        Commission charged on withdrawals (percentage).
    liquidity_date : str, optional
        Earliest date funds can be withdrawn (``YYYY-MM-DD``).
    maturity_date : str, optional
        Date the investment matures (``YYYY-MM-DD``).
    is_closed : int
        ``1`` if the investment has been closed, ``0`` otherwise.
    created_date : str
        Date the investment was first recorded (``YYYY-MM-DD``).
    closed_date : str, optional
        Date the investment was closed (``YYYY-MM-DD``).
    notes : str, optional
        Free-text notes.
    prior_wealth_amount : float
        Total amount invested before the app started tracking (non-negative).
    insurance_policy_id : str, optional
        Policy ID of the scraped insurance account (e.g. a Keren Hishtalmut)
        this investment was auto-synced from; ``NULL`` for user-created ones.
    sync_closure : str, optional
        What the sync did about this policy being empty: ``SYNC_CLOSED`` when
        it closed the investment (so it may reopen it), ``SYNC_DECLINED`` when
        the user reopened it by hand (so it may not close it again until the
        policy holds money); ``NULL`` otherwise, a closure by hand included.
    """

    __tablename__ = Tables.INVESTMENTS.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    category = Column(String, nullable=False)
    tag = Column(String, nullable=False)
    type = Column(String, nullable=False)
    name = Column(String, nullable=False)

    interest_rate = Column(Float, nullable=True)
    interest_rate_type = Column(String, default="fixed")
    rate_spread = Column(Float, nullable=True)
    commission_deposit = Column(Float, nullable=True)
    commission_management = Column(Float, nullable=True)
    commission_withdrawal = Column(Float, nullable=True)

    liquidity_date = Column(String, nullable=True)
    maturity_date = Column(String, nullable=True)

    is_closed = Column(Integer, default=0)
    created_date = Column(String, nullable=False)
    closed_date = Column(String, nullable=True)
    notes = Column(Text, nullable=True)
    prior_wealth_amount = Column(Float, nullable=False, default=0.0)
    insurance_policy_id = Column(String, nullable=True, unique=True)
    sync_closure = Column(String, nullable=True)
