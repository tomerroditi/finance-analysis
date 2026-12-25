"""Liability tracking model."""

from sqlalchemy import (
    Column,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)

from backend.constants.tables import Tables
from backend.models.base import Base, TimestampMixin


class Liability(Base, TimestampMixin):
    """ORM model for a tracked liability (loan/debt).

    Each liability is identified by its ``category`` + ``tag`` pair, which
    corresponds to the category/tag used on existing transactions tagged
    under the Liabilities category.

    A loan taken against a pension or Keren Hishtalmut policy is created by
    the pension clearing house's scrape rather than by the user; its
    ``insurance_loan_key`` ties the row to that loan so later scrapes update
    it instead of adding another.

    Attributes
    ----------
    name : str
        Human-readable name of the liability.
    lender : str, optional
        Name of the lending institution.
    category : str
        Always "Liabilities".
    tag : str
        Tag identifying this specific liability.
    principal_amount : float
        Original loan amount.
    interest_rate : float
        Annual interest rate as percentage (e.g. 4.5 for 4.5%). For
        prime-based loan types this holds the effective rate at creation
        time and serves as a fallback when the rate series is empty.
    loan_type : str
        Rate behavior — one of ``backend.constants.loans.LoanType`` values.
    amortization_method : str
        Payment structure — one of
        ``backend.constants.loans.AmortizationMethod`` values.
    rate_spread : float, optional
        Spread over the prime rate in percentage points (may be
        negative). Required for prime-based loan types.
    rate_reset_months : int, optional
        Months between rate resets for variable loans.
    term_months : int
        Loan duration in months.
    start_date : str
        Date the loan was taken (YYYY-MM-DD).
    is_paid_off : int
        1 if the liability has been paid off, 0 otherwise.
    paid_off_date : str, optional
        Date the liability was paid off (YYYY-MM-DD).
    notes : str, optional
        Free-text notes.
    created_date : str
        Date the record was created (YYYY-MM-DD).
    reported_balance : float, optional
        What the provider last said is still owed. Only a loan against a
        pension policy has one; it replaces the balance worked out from the
        payments.
    reported_balance_date : str, optional
        The date that figure is as of (YYYY-MM-DD).
    """

    __tablename__ = Tables.LIABILITIES.value
    __table_args__ = (
        UniqueConstraint("category", "tag", name="uq_liability_category_tag"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(String, nullable=False)
    lender = Column(String, nullable=True)
    category = Column(String, nullable=False)
    tag = Column(String, nullable=False)

    principal_amount = Column(Float, nullable=False)
    interest_rate = Column(Float, nullable=False)
    loan_type = Column(String, nullable=False, default="fixed_unlinked")
    amortization_method = Column(String, nullable=False, default="shpitzer")
    rate_spread = Column(Float, nullable=True)
    rate_reset_months = Column(Integer, nullable=True)
    term_months = Column(Integer, nullable=False)

    start_date = Column(String, nullable=False)
    is_paid_off = Column(Integer, default=0)
    paid_off_date = Column(String, nullable=True)
    notes = Column(Text, nullable=True)
    created_date = Column(String, nullable=False)
    insurance_loan_key = Column(String, nullable=True, unique=True)
    reported_balance = Column(Float, nullable=True)
    reported_balance_date = Column(String, nullable=True)


class LiabilityTransaction(Base, TimestampMixin):
    """A loan payment the user recorded, having no transaction for it.

    Kept apart from bank/CC transactions: it is a record on the loan only, and
    no account, budget or cash-flow figure reads it.

    Attributes
    ----------
    liability_id : int
        FK to the owning liability record.
    date : str
        Payment date (YYYY-MM-DD).
    amount : float
        Payment amount (negative = payment out).
    payment_number : int
        The scheduled payment it stands for (1-based), or 0 for one made on
        top of the plan.
    description : str
        Human-readable description.
    """

    __tablename__ = Tables.LIABILITY_TRANSACTIONS.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    liability_id = Column(
        Integer, ForeignKey("liabilities.id", ondelete="CASCADE"), nullable=False
    )
    date = Column(String, nullable=False)
    amount = Column(Float, nullable=False)
    payment_number = Column(Integer, nullable=False)
    description = Column(String, nullable=True)
