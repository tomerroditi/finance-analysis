"""Investments repository with SQLAlchemy ORM."""

from datetime import datetime
from typing import Any

import pandas as pd
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from backend.errors import EntityNotFoundException
from backend.models.investment import Investment
from backend.models.investment_balance_snapshot import InvestmentBalanceSnapshot
from backend.utils.policy_ids import policy_id_key
from backend.utils.session_cache import session_cache_get, session_cache_set


class InvestmentsRepository:
    """Repository for managing investment tracking records using ORM."""

    def __init__(self, db: Session) -> None:
        """Initialize the repository.

        Parameters
        ----------
        db : Session
            SQLAlchemy database session.
        """
        self.db = db

    def create_investment(
        self,
        category: str,
        tag: str,
        type_: str,
        name: str,
        interest_rate: float | None = None,
        interest_rate_type: str = "fixed",
        rate_spread: float | None = None,
        commission_deposit: float | None = None,
        commission_management: float | None = None,
        commission_withdrawal: float | None = None,
        liquidity_date: str | None = None,
        maturity_date: str | None = None,
        notes: str | None = None,
        insurance_policy_id: str | None = None,
    ) -> int:
        """Create a new investment record.

        Parameters
        ----------
        category : str
            Tag category the investment belongs to (e.g. "Stocks").
        tag : str
            Tag name identifying this investment within its category.
        type_ : str
            Investment type (e.g. "savings_account", "etf").
        name : str
            Human-readable display name for the investment.
        interest_rate : float, optional
            Annual interest rate as a percentage.
        interest_rate_type : str
            "fixed", "variable", or "prime_linked". Defaults to "fixed".
        rate_spread : float, optional
            Spread over prime in percentage points (prime-linked only).
        commission_deposit : float, optional
            Commission rate applied on deposits.
        commission_management : float, optional
            Ongoing management fee rate.
        commission_withdrawal : float, optional
            Commission rate applied on withdrawals.
        liquidity_date : str, optional
            Date when funds become accessible, in YYYY-MM-DD format.
        maturity_date : str, optional
            Maturity date of the investment, in YYYY-MM-DD format.
        notes : str, optional
            Free-text notes about the investment.
        insurance_policy_id : str, optional
            Linked insurance policy ID for auto-synced investments.

        Returns
        -------
        int
            Primary key of the newly created investment.
        """
        new_inv = Investment(
            category=category,
            tag=tag,
            type=type_,
            name=name,
            interest_rate=interest_rate,
            interest_rate_type=interest_rate_type,
            rate_spread=rate_spread,
            commission_deposit=commission_deposit,
            commission_management=commission_management,
            commission_withdrawal=commission_withdrawal,
            liquidity_date=liquidity_date,
            maturity_date=maturity_date,
            created_date=datetime.today().strftime("%Y-%m-%d"),
            notes=notes,
            insurance_policy_id=insurance_policy_id,
        )
        self.db.add(new_inv)
        self.db.commit()
        return new_inv.id

    def get_all_investments(self, include_closed: bool = False) -> pd.DataFrame:
        """Get all investments, optionally including closed ones.

        Parameters
        ----------
        include_closed : bool
            When True, closed investments are included in the result.
            Defaults to False.

        Returns
        -------
        pd.DataFrame
            All matching investment records with full investment columns.
        """
        # Cached for the request: the portfolio overview and the net-worth
        # chart each re-read this small table once per investment they walk,
        # which was ~20 identical queries in one dashboard load.
        cache_key = ("investments.get_all", include_closed)
        cached = session_cache_get(self.db, cache_key)
        if cached is not None:
            return cached

        stmt = select(Investment)
        if not include_closed:
            stmt = stmt.where(Investment.is_closed == 0)

        df = pd.read_sql(stmt, self.db.bind)
        session_cache_set(self.db, cache_key, df)
        return df

    def get_by_id(self, investment_id: int) -> pd.DataFrame:
        """Get an investment by its ID.

        Parameters
        ----------
        investment_id : int
            Primary key of the investment to retrieve.

        Returns
        -------
        pd.DataFrame
            Single-row DataFrame containing the investment record.

        Raises
        ------
        EntityNotFoundException
            If no investment with the given ID exists.
        """
        cache_key = ("investments.get_by_id", investment_id)
        cached = session_cache_get(self.db, cache_key)
        if cached is not None:
            return cached

        stmt = select(Investment).where(Investment.id == investment_id)
        df = pd.read_sql(stmt, self.db.bind)
        if df.empty:
            raise EntityNotFoundException(
                f"No investment found with ID {investment_id}"
            )
        # Request-scoped memoization: portfolio endpoints re-read the same
        # investment row 3-4x per request (profit/loss + balance history +
        # linkage checks). Auto-invalidated on any commit/rollback.
        session_cache_set(self.db, cache_key, df)
        return df

    def get_by_category_tag(self, category: str, tag: str) -> pd.DataFrame:
        """Get an investment by category and tag.

        Parameters
        ----------
        category : str
            Category name to filter by.
        tag : str
            Tag name to filter by.

        Returns
        -------
        pd.DataFrame
            Matching investment rows, or empty DataFrame if not found.
        """
        stmt = select(Investment).where(
            Investment.category == category, Investment.tag == tag
        )
        return pd.read_sql(stmt, self.db.bind)

    def get_by_insurance_policy_id(self, policy_id: str) -> pd.DataFrame:
        """Find an investment linked to an insurance policy.

        Parameters
        ----------
        policy_id : str
            The insurance policy ID to look up.

        Returns
        -------
        pd.DataFrame
            Matching investment row, or empty DataFrame if not found.

        Notes
        -----
        Falls back to a reformat-insensitive match (see
        ``backend.utils.policy_ids``) when no exact match exists, so a
        provider restyling its policy IDs cannot fork a duplicate investment.
        """
        stmt = select(Investment).where(Investment.insurance_policy_id == policy_id)
        exact = pd.read_sql(stmt, self.db.bind)
        if not exact.empty:
            return exact

        key = policy_id_key(policy_id)
        if not key:
            return exact
        linked = pd.read_sql(
            select(Investment).where(Investment.insurance_policy_id.isnot(None)),
            self.db.bind,
        )
        if linked.empty:
            return exact
        return linked[
            linked["insurance_policy_id"].map(policy_id_key) == key
        ].reset_index(drop=True)

    def update_investment(self, investment_id: int, **fields: Any) -> None:
        """Update an investment by ID.

        Parameters
        ----------
        investment_id : int
            Primary key of the investment to update.
        **fields
            Keyword arguments mapping column names to their new values.

        Raises
        ------
        EntityNotFoundException
            If no investment with the given ID exists.
        """
        if not fields:
            return

        stmt = update(Investment).where(Investment.id == investment_id).values(**fields)
        result = self.db.execute(stmt)
        self.db.commit()

        if result.rowcount == 0:
            raise EntityNotFoundException(
                f"No investment found with ID {investment_id}"
            )

    def update_prior_wealth(self, investment_id: int, amount: float) -> None:
        """Update the stored prior_wealth_amount for an investment.

        Parameters
        ----------
        investment_id : int
            Primary key of the investment to update.
        amount : float
            New prior_wealth_amount value to store.

        Raises
        ------
        EntityNotFoundException
            If no investment with the given ID exists.
        """
        stmt = (
            update(Investment)
            .where(Investment.id == investment_id)
            .values(prior_wealth_amount=amount)
        )
        result = self.db.execute(stmt)
        self.db.commit()
        if result.rowcount == 0:
            raise EntityNotFoundException(
                f"No investment found with ID {investment_id}"
            )

    def close_investment(
        self, investment_id: int, closed_date: str, sync_closure: str | None = None
    ) -> None:
        """Close an investment by setting is_closed flag and closed_date.

        Parameters
        ----------
        investment_id : int
            Primary key of the investment to close.
        closed_date : str
            Date the investment was closed, in YYYY-MM-DD format.
        sync_closure : str, optional
            ``SYNC_CLOSED`` when a sync closes it; ``None`` for the user.

        Raises
        ------
        EntityNotFoundException
            If no investment with the given ID exists.
        """
        stmt = (
            update(Investment)
            .where(Investment.id == investment_id)
            .values(is_closed=1, closed_date=closed_date, sync_closure=sync_closure)
        )
        result = self.db.execute(stmt)
        self.db.commit()
        if result.rowcount == 0:
            raise EntityNotFoundException(
                f"No investment found with ID {investment_id}"
            )

    def reopen_investment(
        self, investment_id: int, sync_closure: str | None = None
    ) -> None:
        """Reopen a closed investment.

        Parameters
        ----------
        investment_id : int
            Primary key of the investment to reopen.
        sync_closure : str, optional
            ``SYNC_DECLINED`` when the user reopens it; ``None`` for a sync.

        Raises
        ------
        EntityNotFoundException
            If no investment with the given ID exists.
        """
        stmt = (
            update(Investment)
            .where(Investment.id == investment_id)
            .values(is_closed=0, closed_date=None, sync_closure=sync_closure)
        )
        result = self.db.execute(stmt)
        self.db.commit()
        if result.rowcount == 0:
            raise EntityNotFoundException(
                f"No investment found with ID {investment_id}"
            )

    def get_names_by_category_tag(self, category: str, tag: str) -> list[str]:
        """Names of the investments tracked under a category and tag.

        Parameters
        ----------
        category : str
            Category name to filter by.
        tag : str
            Tag name to filter by.

        Returns
        -------
        list[str]
            Names of the matching investments, open or not.
        """
        stmt = select(Investment.name).where(
            Investment.category == category, Investment.tag == tag
        )
        return list(self.db.execute(stmt).scalars())

    def rename_tag(self, category: str, old_tag: str, new_tag: str) -> None:
        """Point every investment tracked under ``old_tag`` at ``new_tag``.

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
            update(Investment)
            .where(Investment.category == category, Investment.tag == old_tag)
            .values(tag=new_tag)
        )
        self.db.commit()

    def delete_investment(self, investment_id: int) -> None:
        """Delete an investment by ID.

        Parameters
        ----------
        investment_id : int
            Primary key of the investment to delete.

        Raises
        ------
        EntityNotFoundException
            If no investment with the given ID exists.
        """
        # Delete child snapshots first (SQLite may not enforce FK CASCADE —
        # `PRAGMA foreign_keys` is off, so `ondelete="CASCADE"` on the model
        # is decorative). Left behind, an orphan snapshot is silently adopted
        # by the next investment that reuses this rowid, giving it a phantom
        # balance in profit/loss and the net-worth chart.
        self.db.execute(
            delete(InvestmentBalanceSnapshot).where(
                InvestmentBalanceSnapshot.investment_id == investment_id
            )
        )
        stmt = delete(Investment).where(Investment.id == investment_id)
        result = self.db.execute(stmt)

        if result.rowcount == 0:
            self.db.rollback()
            raise EntityNotFoundException(
                f"No investment found with ID {investment_id}"
            )

        self.db.commit()
