"""Budget rule model."""

from sqlalchemy import Column, Float, Integer, String

from backend.constants.tables import Tables
from backend.models.base import Base, TimestampMixin


class BudgetRule(Base, TimestampMixin):
    """ORM model for budget rules: monthly limits, yearly envelopes and projects.

    Monthly rules have ``year`` and ``month`` set, yearly rules set only
    ``year``, and project rules leave both ``NULL``; ``period_type`` is the
    explicit discriminator. The ``tags`` field stores a semicolon-separated
    list of tag names (e.g. ``"Groceries;Restaurants"``). The special category
    ``"Total Budget"`` represents an overall monthly spending cap.

    Attributes
    ----------
    name : str
        Human-readable rule name.
    amount : float
        Budget limit in currency units.
    category : str, optional
        Category this rule applies to.
    tags : str, optional
        Semicolon-separated tag names within the category.
    year : int, optional
        Year of a monthly or yearly rule; ``NULL`` for project budgets.
    month : int, optional
        Month (1–12) of a monthly rule; ``NULL`` for yearly and project rules.
    period_type : str, optional
        Rule kind discriminator: ``"monthly"``, ``"yearly"``, or ``"project"``.
    is_closed : int, optional
        ``1`` once the project (or yearly envelope) this rule belongs to has
        been closed, ``0`` (or ``NULL``, for rows predating the column) while
        it is still running. Only project and yearly rules ever carry it — a
        closed one keeps its rules and history but drops out of the budget
        Overview.
    is_inherited : int, optional
        ``1`` on the rules of a month that was filled from the month before it
        and never edited since. While such a month is still in the future it
        follows that month; editing any of its rules sets the whole month to
        ``0``. Only monthly rules ever carry it.
    """

    __tablename__ = Tables.BUDGET_RULES.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(String)
    amount = Column(Float)
    category = Column(String, nullable=True)
    tags = Column(String, nullable=True)
    year = Column(Integer, nullable=True)
    month = Column(Integer, nullable=True)
    period_type = Column(String, nullable=True)
    is_closed = Column(Integer, default=0)
    is_inherited = Column(Integer, default=0)
