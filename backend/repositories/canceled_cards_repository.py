"""Repository for the credit cards the user marked as canceled."""

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from backend.models.canceled_card import CanceledCard


class CanceledCardsRepository:
    """Read and write which cards are canceled."""

    def __init__(self, db: Session) -> None:
        """Initialize the repository.

        Parameters
        ----------
        db : Session
            SQLAlchemy session for database operations.
        """
        self.db = db

    def get_keys(self) -> set[tuple[str, str, str]]:
        """Return every canceled card.

        Returns
        -------
        set of tuple
            ``(provider, account_name, account_number)`` per card.
        """
        rows = self.db.execute(
            select(
                CanceledCard.provider,
                CanceledCard.account_name,
                CanceledCard.account_number,
            )
        )
        return {(row[0], row[1], row[2]) for row in rows}

    def add(self, provider: str, account_name: str, account_number: str) -> None:
        """Mark one card as canceled; a card already marked stays so.

        Parameters
        ----------
        provider, account_name, account_number : str
            The card.
        """
        if (provider, account_name, account_number) in self.get_keys():
            return
        self.db.add(
            CanceledCard(
                provider=provider,
                account_name=account_name,
                account_number=account_number,
            )
        )
        self.db.commit()

    def remove(self, provider: str, account_name: str, account_number: str) -> None:
        """Take the mark off one card, if it has one.

        Parameters
        ----------
        provider, account_name, account_number : str
            The card.
        """
        self.db.execute(
            delete(CanceledCard).where(
                CanceledCard.provider == provider,
                CanceledCard.account_name == account_name,
                CanceledCard.account_number == account_number,
            )
        )
        self.db.commit()

    def delete_for_account(self, provider: str, account_name: str) -> None:
        """Take the mark off every card of one login.

        Parameters
        ----------
        provider, account_name : str
            The card login.
        """
        self.db.execute(
            delete(CanceledCard).where(
                CanceledCard.provider == provider,
                CanceledCard.account_name == account_name,
            )
        )
        self.db.commit()
