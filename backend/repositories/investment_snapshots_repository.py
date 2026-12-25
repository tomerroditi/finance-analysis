"""Investment balance snapshots repository with SQLAlchemy ORM."""

from typing import Any

import pandas as pd
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.errors import EntityAlreadyExistsException, EntityNotFoundException
from backend.models.investment_balance_snapshot import InvestmentBalanceSnapshot
from backend.utils.session_cache import session_cache_get, session_cache_set


class InvestmentSnapshotsRepository:
    """Repository for managing investment balance snapshots using ORM.

    Provides CRUD operations for point-in-time balance recordings
    of tracked investments. Enforces one snapshot per investment per
    date via upsert semantics.
    """

    def __init__(self, db: Session) -> None:
        """Initialize the repository.

        Parameters
        ----------
        db : Session
            SQLAlchemy database session.
        """
        self.db = db

    def upsert_snapshot(
        self,
        investment_id: int,
        date: str,
        balance: float,
        source: str = "manual",
    ) -> None:
        """Create or update a balance snapshot for an investment on a given date.

        If a snapshot already exists for the ``(investment_id, date)`` pair,
        its ``balance`` and ``source`` fields are updated. Otherwise a new
        record is inserted.

        Parameters
        ----------
        investment_id : int
            Foreign key referencing the investment record.
        date : str
            Snapshot date in ``YYYY-MM-DD`` format.
        balance : float
            Market value of the investment on this date.
        source : str
            How the snapshot was created (``"manual"``, ``"scraped"``,
            ``"calculated"`` or ``"closed"``). Defaults to ``"manual"``.
        """

        def _try_update() -> int:
            stmt = (
                update(InvestmentBalanceSnapshot)
                .where(
                    InvestmentBalanceSnapshot.investment_id == investment_id,
                    InvestmentBalanceSnapshot.date == date,
                )
                .values(balance=balance, source=source)
            )
            return self.db.execute(stmt).rowcount

        # Atomic upsert: try the UPDATE first; only INSERT when no row matched.
        # The (investment_id, date) UniqueConstraint guards against a concurrent
        # INSERT racing in between (NullPool gives each request its own
        # connection with no shared isolation). If that happens the INSERT trips
        # IntegrityError, so we roll back and re-run the UPDATE to win the race.
        if _try_update() == 0:
            try:
                self.db.add(
                    InvestmentBalanceSnapshot(
                        investment_id=investment_id,
                        date=date,
                        balance=balance,
                        source=source,
                    )
                )
                self.db.commit()
                return
            except IntegrityError:
                self.db.rollback()
                _try_update()

        self.db.commit()

    def replace_snapshots_from_source(
        self, investment_id: int, source: str, balances: dict[str, float]
    ) -> None:
        """Swap an investment's snapshots from one source for a new set.

        The old rows and the new ones change over in a single commit, so no
        reader sees the investment without either. A date held by a snapshot
        from another source keeps it.

        Parameters
        ----------
        investment_id : int
            Primary key of the investment.
        source : str
            The source being replaced, also stamped on the new rows.
        balances : dict[str, float]
            New balances keyed by date in ``YYYY-MM-DD`` format. Empty just
            clears the source.
        """
        self.db.execute(
            delete(InvestmentBalanceSnapshot).where(
                InvestmentBalanceSnapshot.investment_id == investment_id,
                InvestmentBalanceSnapshot.source == source,
            )
        )
        held = set(
            self.db.scalars(
                select(InvestmentBalanceSnapshot.date).where(
                    InvestmentBalanceSnapshot.investment_id == investment_id
                )
            )
        )
        self.db.add_all(
            InvestmentBalanceSnapshot(
                investment_id=investment_id, date=date, balance=balance, source=source
            )
            for date, balance in balances.items()
            if date not in held
        )
        self.db.commit()

    def get_snapshots_for_investment(self, investment_id: int) -> pd.DataFrame:
        """Get all snapshots for an investment ordered by date ascending.

        Parameters
        ----------
        investment_id : int
            Primary key of the investment to query.

        Returns
        -------
        pd.DataFrame
            All snapshot records for the investment, sorted by date.
        """
        cache_key = ("investment_snapshots.for_investment", investment_id)
        cached = session_cache_get(self.db, cache_key)
        if cached is not None:
            return cached

        stmt = (
            select(InvestmentBalanceSnapshot)
            .where(InvestmentBalanceSnapshot.investment_id == investment_id)
            .order_by(InvestmentBalanceSnapshot.date.asc())
        )
        df = pd.read_sql(stmt, self.db.bind)
        # Request-scoped memoization (auto-invalidated on commit/rollback) —
        # the portfolio overview fetches each investment's snapshots twice.
        session_cache_set(self.db, cache_key, df)
        return df

    def get_all_by_investment(self) -> dict[int, pd.DataFrame]:
        """Get every investment's snapshots in one query.

        Returns
        -------
        dict[int, pd.DataFrame]
            Investment id to its snapshots, shaped and ordered exactly as
            :meth:`get_snapshots_for_investment` returns them; investments
            without snapshots are absent.
        """
        stmt = select(InvestmentBalanceSnapshot).order_by(
            InvestmentBalanceSnapshot.investment_id.asc(),
            InvestmentBalanceSnapshot.date.asc(),
        )
        df = pd.read_sql(stmt, self.db.bind)
        return {
            int(investment_id): rows.reset_index(drop=True)
            for investment_id, rows in df.groupby("investment_id", sort=False)
        }

    def get_latest_snapshot_dates(self, target_date: str) -> dict[int, str]:
        """Get the most recent snapshot date on or before a target date, per investment.

        Parameters
        ----------
        target_date : str
            Upper bound date in ``YYYY-MM-DD`` format (inclusive).

        Returns
        -------
        dict[int, str]
            Mapping of ``investment_id`` to its latest snapshot date.
            Investments without snapshots are absent from the mapping.
        """
        rows = (
            self.db.query(
                InvestmentBalanceSnapshot.investment_id,
                func.max(InvestmentBalanceSnapshot.date),
            )
            .filter(InvestmentBalanceSnapshot.date <= target_date)
            .group_by(InvestmentBalanceSnapshot.investment_id)
            .all()
        )
        return dict(rows)

    def require_snapshot(self, investment_id: int, snapshot_id: int) -> None:
        """Check that a snapshot belongs to an investment.

        Parameters
        ----------
        investment_id : int
            Primary key of the investment.
        snapshot_id : int
            Primary key of the snapshot.

        Raises
        ------
        EntityNotFoundException
            If the investment has no snapshot with that ID.
        """
        found = self.db.execute(
            select(InvestmentBalanceSnapshot.id).where(
                InvestmentBalanceSnapshot.id == snapshot_id,
                InvestmentBalanceSnapshot.investment_id == investment_id,
            )
        ).first()
        if found is None:
            raise EntityNotFoundException(
                f"Investment {investment_id} has no snapshot with ID {snapshot_id}"
            )

    def update_snapshot(self, snapshot_id: int, **fields: Any) -> None:
        """Update a snapshot by its ID.

        Parameters
        ----------
        snapshot_id : int
            Primary key of the snapshot to update.
        **fields
            Keyword arguments mapping column names to their new values.

        Raises
        ------
        EntityNotFoundException
            If no snapshot with the given ID exists.
        EntityAlreadyExistsException
            If the new date already holds another snapshot of the investment.
        """
        if not fields:
            return

        stmt = (
            update(InvestmentBalanceSnapshot)
            .where(InvestmentBalanceSnapshot.id == snapshot_id)
            .values(**fields)
        )
        try:
            result = self.db.execute(stmt)
            self.db.commit()
        except IntegrityError:
            self.db.rollback()
            raise EntityAlreadyExistsException(
                "This investment already has a balance on that date"
            ) from None

        if result.rowcount == 0:
            raise EntityNotFoundException(f"No snapshot found with ID {snapshot_id}")

    def delete_snapshot(self, snapshot_id: int) -> None:
        """Delete a snapshot by its ID.

        Parameters
        ----------
        snapshot_id : int
            Primary key of the snapshot to delete.

        Raises
        ------
        EntityNotFoundException
            If no snapshot with the given ID exists.
        """
        stmt = delete(InvestmentBalanceSnapshot).where(
            InvestmentBalanceSnapshot.id == snapshot_id
        )
        result = self.db.execute(stmt)
        self.db.commit()

        if result.rowcount == 0:
            raise EntityNotFoundException(f"No snapshot found with ID {snapshot_id}")
