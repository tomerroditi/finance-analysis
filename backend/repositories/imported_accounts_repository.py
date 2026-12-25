"""Data access for accounts fed by uploaded files."""

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.errors import EntityAlreadyExistsException, EntityNotFoundException
from backend.models.imported_account import ImportedAccount


class ImportedAccountsRepository:
    """CRUD for ``imported_accounts``."""

    def __init__(self, db: Session) -> None:
        """Initialize the repository.

        Parameters
        ----------
        db : Session
            SQLAlchemy database session.
        """
        self.db = db

    def list_all(self) -> list[ImportedAccount]:
        """Return every imported account, oldest first."""
        stmt = select(ImportedAccount).order_by(ImportedAccount.id)
        return list(self.db.execute(stmt).scalars())

    def get(self, account_id: int) -> ImportedAccount:
        """Return one account.

        Raises
        ------
        EntityNotFoundException
            If there is no such account.
        """
        record = self.db.get(ImportedAccount, account_id)
        if record is None:
            raise EntityNotFoundException(f"Imported account {account_id} not found")
        return record

    def exists(self, service: str, provider: str, account_name: str) -> bool:
        """Whether an account goes by these names, whatever their case."""
        stmt = select(ImportedAccount.id).where(
            ImportedAccount.service == service,
            func.lower(ImportedAccount.provider) == provider.lower(),
            func.lower(ImportedAccount.account_name) == account_name.lower(),
        )
        return self.db.execute(stmt).first() is not None

    def create(
        self, service: str, provider: str, account_name: str, mapping: dict[str, Any]
    ) -> ImportedAccount:
        """Add an account.

        Parameters
        ----------
        service : str
            ``banks``, ``credit_cards`` or ``cash``.
        provider, account_name : str
            What the account is called; its transactions carry both.
        mapping : dict[str, Any]
            The column mapping.

        Returns
        -------
        ImportedAccount
            The stored row.

        Raises
        ------
        EntityAlreadyExistsException
            If an imported account already has these names.
        """
        record = ImportedAccount(
            service=service,
            provider=provider,
            account_name=account_name,
            mapping_json=mapping,
        )
        self.db.add(record)
        try:
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            raise EntityAlreadyExistsException(
                f"An imported account named '{account_name}' already exists"
            ) from exc
        return record

    def update(self, record: ImportedAccount, **values: Any) -> ImportedAccount:
        """Write ``values`` onto a stored account and return it."""
        for column, value in values.items():
            setattr(record, column, value)
        self.db.commit()
        return record

    def delete(self, record: ImportedAccount) -> None:
        """Remove the account itself; its transactions are the caller's to purge."""
        self.db.delete(record)
        self.db.commit()
