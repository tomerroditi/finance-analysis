"""Credit cards the user marked as canceled."""

from sqlalchemy import Column, Integer, String, UniqueConstraint

from backend.constants.tables import Tables
from backend.models.base import Base, TimestampMixin


class CanceledCard(Base, TimestampMixin):
    """One physical card the user said no longer exists.

    A login can hold several cards, and one of them being canceled says
    nothing about the others, so the mark is per card number. An absent row
    means the card is in use. The card's transactions are untouched.

    Attributes
    ----------
    provider : str
        The card login's provider.
    account_name : str
        The card login's account name.
    account_number : str
        The card's last digits; empty for a card that reports none.
    """

    __tablename__ = Tables.CANCELED_CARDS.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    provider = Column(String, nullable=False)
    account_name = Column(String, nullable=False)
    account_number = Column(String, nullable=False)

    __table_args__ = (
        UniqueConstraint(
            "provider", "account_name", "account_number", name="uq_canceled_card"
        ),
    )
