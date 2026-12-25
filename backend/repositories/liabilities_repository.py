"""Liabilities repository with SQLAlchemy ORM."""

from datetime import datetime
from typing import Any

import pandas as pd
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.constants.categories import LIABILITIES_CATEGORY
from backend.errors import EntityAlreadyExistsException, EntityNotFoundException
from backend.models.liability import Liability, LiabilityTransaction
from backend.repositories._sql import orm_rows_to_frame


class LiabilitiesRepository:
    """Repository for managing liability tracking records using ORM."""

    def __init__(self, db: Session) -> None:
        """Initialize the repository.

        Parameters
        ----------
        db : Session
            SQLAlchemy database session.
        """
        self.db = db

    def create_liability(
        self,
        name: str,
        tag: str,
        principal_amount: float,
        interest_rate: float,
        term_months: int,
        start_date: str,
        loan_type: str = "fixed_unlinked",
        amortization_method: str = "shpitzer",
        rate_spread: float | None = None,
        rate_reset_months: int | None = None,
        lender: str | None = None,
        notes: str | None = None,
        insurance_loan_key: str | None = None,
    ) -> None:
        """Create a new liability record.

        Parameters
        ----------
        name : str
            Human-readable name for the liability.
        tag : str
            Tag identifying this specific liability.
        principal_amount : float
            Original loan amount.
        interest_rate : float
            Annual interest rate as percentage (e.g. 4.5 for 4.5%).
        term_months : int
            Loan duration in months.
        start_date : str
            Date the loan was taken, in YYYY-MM-DD format.
        loan_type : str, optional
            Rate behavior — a ``backend.constants.loans.LoanType`` value.
        amortization_method : str, optional
            Payment structure — a
            ``backend.constants.loans.AmortizationMethod`` value.
        rate_spread : float, optional
            Spread over prime in percentage points.
        rate_reset_months : int, optional
            Months between rate resets for variable loans.
        lender : str, optional
            Name of the lending institution.
        notes : str, optional
            Free-text notes about the liability.
        insurance_loan_key : str, optional
            Key of the pension/Keren Hishtalmut loan the row mirrors.

        Raises
        ------
        EntityAlreadyExistsException
            If a liability already uses ``tag`` — the ``(category, tag)``
            pair is unique because it is how payments are matched.
        """
        new_liability = Liability(
            name=name,
            tag=tag,
            category=LIABILITIES_CATEGORY,
            principal_amount=principal_amount,
            interest_rate=interest_rate,
            term_months=term_months,
            start_date=start_date,
            loan_type=loan_type,
            amortization_method=amortization_method,
            rate_spread=rate_spread,
            rate_reset_months=rate_reset_months,
            lender=lender,
            notes=notes,
            insurance_loan_key=insurance_loan_key,
            created_date=datetime.today().strftime("%Y-%m-%d"),
        )
        self.db.add(new_liability)
        try:
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            raise EntityAlreadyExistsException(
                f"A liability tagged '{tag}' already exists"
            ) from exc

    def get_by_insurance_loan_key(self, key: str) -> Liability | None:
        """Return the liability mirroring a pension/KH loan, if any.

        Parameters
        ----------
        key : str
            The loan's ``insurance_loan_key``.

        Returns
        -------
        Liability or None
            The linked row, or ``None`` when the loan was never synced.
        """
        stmt = select(Liability).where(Liability.insurance_loan_key == key)
        return self.db.execute(stmt).scalars().first()

    def get_all_liabilities(self, include_paid_off: bool = False) -> pd.DataFrame:
        """Get all liabilities, optionally including paid-off ones.

        Parameters
        ----------
        include_paid_off : bool
            When True, paid-off liabilities are included in the result.
            Defaults to False.

        Returns
        -------
        pd.DataFrame
            All matching liability records with full liability columns.
        """
        stmt = select(Liability)
        if not include_paid_off:
            stmt = stmt.where(Liability.is_paid_off == 0)

        records = self.db.execute(stmt).scalars().all()
        return orm_rows_to_frame(records)

    def get_by_id(self, liability_id: int) -> pd.DataFrame:
        """Get a liability by its ID.

        Parameters
        ----------
        liability_id : int
            Primary key of the liability to retrieve.

        Returns
        -------
        pd.DataFrame
            Single-row DataFrame containing the liability record.

        Raises
        ------
        EntityNotFoundException
            If no liability with the given ID exists.
        """
        stmt = select(Liability).where(Liability.id == liability_id)
        records = self.db.execute(stmt).scalars().all()
        if not records:
            raise EntityNotFoundException(f"No liability found with ID {liability_id}")
        return orm_rows_to_frame(records)

    def update_liability(self, liability_id: int, **fields: Any) -> None:
        """Update a liability by ID.

        Parameters
        ----------
        liability_id : int
            Primary key of the liability to update.
        **fields
            Keyword arguments mapping column names to their new values.

        Raises
        ------
        EntityNotFoundException
            If no liability with the given ID exists.
        """
        if not fields:
            return

        stmt = update(Liability).where(Liability.id == liability_id).values(**fields)
        result = self.db.execute(stmt)

        if result.rowcount == 0:
            self.db.rollback()
            raise EntityNotFoundException(f"No liability found with ID {liability_id}")

        self.db.commit()

    def mark_paid_off(self, liability_id: int, paid_off_date: str) -> None:
        """Mark a liability as paid off.

        Parameters
        ----------
        liability_id : int
            Primary key of the liability to mark as paid off.
        paid_off_date : str
            Date the liability was paid off, in YYYY-MM-DD format.

        Raises
        ------
        EntityNotFoundException
            If no liability with the given ID exists.
        """
        stmt = (
            update(Liability)
            .where(Liability.id == liability_id)
            .values(is_paid_off=1, paid_off_date=paid_off_date)
        )
        result = self.db.execute(stmt)

        if result.rowcount == 0:
            self.db.rollback()
            raise EntityNotFoundException(f"No liability found with ID {liability_id}")

        self.db.commit()

    def reopen(self, liability_id: int) -> None:
        """Reopen a paid-off liability.

        Parameters
        ----------
        liability_id : int
            Primary key of the liability to reopen.

        Raises
        ------
        EntityNotFoundException
            If no liability with the given ID exists.
        """
        stmt = (
            update(Liability)
            .where(Liability.id == liability_id)
            .values(is_paid_off=0, paid_off_date=None)
        )
        result = self.db.execute(stmt)

        if result.rowcount == 0:
            self.db.rollback()
            raise EntityNotFoundException(f"No liability found with ID {liability_id}")

        self.db.commit()

    def get_liability_transactions(
        self, liability_id: int
    ) -> list[LiabilityTransaction]:
        """Get the payments the user recorded on a liability.

        Parameters
        ----------
        liability_id : int
            FK of the owning liability.

        Returns
        -------
        list[LiabilityTransaction]
            The recorded payments of this liability, ordered by date.
        """
        stmt = (
            select(LiabilityTransaction)
            .where(LiabilityTransaction.liability_id == liability_id)
            .order_by(LiabilityTransaction.date, LiabilityTransaction.id)
        )
        return list(self.db.execute(stmt).scalars().all())

    def add_liability_transaction(self, **fields: Any) -> None:
        """Stage a recorded payment without committing.

        Callers add every payment and then call :meth:`commit` once.

        Parameters
        ----------
        **fields
            Fields for the LiabilityTransaction model.
        """
        self.db.add(LiabilityTransaction(**fields))

    def get_liability_transaction(
        self, liability_id: int, payment_id: int
    ) -> LiabilityTransaction:
        """Return one payment recorded on a liability.

        Parameters
        ----------
        liability_id : int
            FK of the owning liability.
        payment_id : int
            Primary key of the payment.

        Returns
        -------
        LiabilityTransaction
            The recorded payment.

        Raises
        ------
        EntityNotFoundException
            If the liability has no such payment.
        """
        stmt = select(LiabilityTransaction).where(
            LiabilityTransaction.id == payment_id,
            LiabilityTransaction.liability_id == liability_id,
        )
        payment = self.db.execute(stmt).scalars().first()
        if payment is None:
            raise EntityNotFoundException(
                f"Liability {liability_id} has no recorded payment {payment_id}"
            )
        return payment

    def update_liability_transaction(
        self, liability_id: int, payment_id: int, **fields: Any
    ) -> None:
        """Change a payment recorded on a liability.

        Parameters
        ----------
        liability_id : int
            FK of the owning liability.
        payment_id : int
            Primary key of the payment.
        **fields
            New column values.

        Raises
        ------
        EntityNotFoundException
            If the liability has no such payment.
        """
        payment = self.get_liability_transaction(liability_id, payment_id)
        for name, value in fields.items():
            setattr(payment, name, value)
        self.db.commit()

    def delete_liability_transaction(self, liability_id: int, payment_id: int) -> None:
        """Remove a payment recorded on a liability.

        Parameters
        ----------
        liability_id : int
            FK of the owning liability.
        payment_id : int
            Primary key of the payment.

        Raises
        ------
        EntityNotFoundException
            If the liability has no such payment.
        """
        self.db.delete(self.get_liability_transaction(liability_id, payment_id))
        self.db.commit()

    def commit(self) -> None:
        """Commit the current transaction."""
        self.db.commit()

    def get_names_by_category_tag(self, category: str, tag: str) -> list[str]:
        """Names of the liabilities tracked under a category and tag.

        Parameters
        ----------
        category : str
            Category name to filter by.
        tag : str
            Tag name to filter by.

        Returns
        -------
        list[str]
            Names of the matching liabilities, open or not.
        """
        stmt = select(Liability.name).where(
            Liability.category == category, Liability.tag == tag
        )
        return list(self.db.execute(stmt).scalars())

    def rename_tag(self, category: str, old_tag: str, new_tag: str) -> None:
        """Point every liability tracked under ``old_tag`` at ``new_tag``.

        Parameters
        ----------
        category : str
            Category the tag belongs to.
        old_tag : str
            Current tag name.
        new_tag : str
            New tag name.
        """
        self.db.execute(
            update(Liability)
            .where(Liability.category == category, Liability.tag == old_tag)
            .values(tag=new_tag)
        )
        self.db.commit()

    def delete_liability(self, liability_id: int) -> None:
        """Delete a liability by ID.

        Parameters
        ----------
        liability_id : int
            Primary key of the liability to delete.

        Raises
        ------
        EntityNotFoundException
            If no liability with the given ID exists.
        """
        # Delete child transactions first (SQLite may not enforce FK CASCADE)
        self.db.execute(
            delete(LiabilityTransaction).where(
                LiabilityTransaction.liability_id == liability_id
            )
        )
        stmt = delete(Liability).where(Liability.id == liability_id)
        result = self.db.execute(stmt)

        if result.rowcount == 0:
            self.db.rollback()
            raise EntityNotFoundException(f"No liability found with ID {liability_id}")

        self.db.commit()
