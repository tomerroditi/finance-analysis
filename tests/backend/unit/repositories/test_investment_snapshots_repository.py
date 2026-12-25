"""
Unit tests for InvestmentSnapshotsRepository CRUD operations.
"""

import pytest
from sqlalchemy import event
from sqlalchemy.orm import Session

from backend.errors import EntityAlreadyExistsException, EntityNotFoundException
from backend.models.investment import Investment
from backend.repositories.investment_snapshots_repository import (
    InvestmentSnapshotsRepository,
)


def _create_investment(db_session: Session, tag: str = "Test Fund") -> int:
    """Create a minimal investment record and return its ID.

    Parameters
    ----------
    db_session : Session
        Active SQLAlchemy session.
    tag : str
        Tag name for the investment. Defaults to ``"Test Fund"``.

    Returns
    -------
    int
        The auto-generated primary key of the new investment.
    """
    inv = Investment(
        category="Investments",
        tag=tag,
        type="etf",
        name=f"Test {tag}",
        created_date="2024-01-01",
    )
    db_session.add(inv)
    db_session.commit()
    db_session.refresh(inv)
    return inv.id


class TestUpsertSnapshot:
    """Tests for the upsert_snapshot method."""

    def test_upsert_creates_new_snapshot(self, db_session: Session):
        """Verify upsert_snapshot creates a new snapshot when none exists for the date."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)

        repo.upsert_snapshot(inv_id, "2024-06-15", 50000.0)

        df = repo.get_snapshots_for_investment(inv_id)
        assert len(df) == 1
        row = df.iloc[0]
        assert row["investment_id"] == inv_id
        assert row["date"] == "2024-06-15"
        assert row["balance"] == 50000.0
        assert row["source"] == "manual"

    def test_upsert_updates_existing_snapshot_for_same_date(self, db_session: Session):
        """Verify upsert_snapshot updates balance when a snapshot already exists for the date."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)

        repo.upsert_snapshot(inv_id, "2024-06-15", 50000.0)
        repo.upsert_snapshot(inv_id, "2024-06-15", 55000.0, source="scraped")

        df = repo.get_snapshots_for_investment(inv_id)
        assert len(df) == 1
        row = df.iloc[0]
        assert row["balance"] == 55000.0
        assert row["source"] == "scraped"


class TestGetSnapshotsForInvestment:
    """Tests for the get_snapshots_for_investment method."""

    def test_returns_ordered_by_date_asc(self, db_session: Session):
        """Verify snapshots are returned ordered by date ascending."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)

        repo.upsert_snapshot(inv_id, "2024-03-01", 30000.0)
        repo.upsert_snapshot(inv_id, "2024-01-01", 10000.0)
        repo.upsert_snapshot(inv_id, "2024-02-01", 20000.0)

        df = repo.get_snapshots_for_investment(inv_id)
        assert len(df) == 3
        assert list(df["date"]) == ["2024-01-01", "2024-02-01", "2024-03-01"]
        assert list(df["balance"]) == [10000.0, 20000.0, 30000.0]

    def test_returns_empty_dataframe_when_no_snapshots(self, db_session: Session):
        """Verify an empty DataFrame is returned for an investment with no snapshots."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)

        df = repo.get_snapshots_for_investment(inv_id)
        assert df.empty


class TestDeleteSnapshot:
    """Tests for the delete_snapshot method."""

    def test_delete_snapshot_by_id(self, db_session: Session):
        """Verify deleting a snapshot by its ID removes it from the database."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)

        repo.upsert_snapshot(inv_id, "2024-01-01", 10000.0)
        df = repo.get_snapshots_for_investment(inv_id)
        snapshot_id = int(df.iloc[0]["id"])

        repo.delete_snapshot(snapshot_id)

        df_after = repo.get_snapshots_for_investment(inv_id)
        assert df_after.empty

    def test_delete_snapshot_raises_for_nonexistent_id(self, db_session: Session):
        """Verify EntityNotFoundException is raised for a non-existent snapshot ID."""
        repo = InvestmentSnapshotsRepository(db_session)
        with pytest.raises(EntityNotFoundException):
            repo.delete_snapshot(999)


class TestUpdateSnapshot:
    """Tests for the update_snapshot method."""

    def test_update_snapshot_balance(self, db_session: Session):
        """Verify updating a snapshot's balance persists the new value."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)

        repo.upsert_snapshot(inv_id, "2024-01-01", 10000.0)
        df = repo.get_snapshots_for_investment(inv_id)
        snapshot_id = int(df.iloc[0]["id"])

        repo.update_snapshot(snapshot_id, balance=15000.0)

        df_after = repo.get_snapshots_for_investment(inv_id)
        assert df_after.iloc[0]["balance"] == 15000.0

    def test_update_snapshot_raises_for_nonexistent_id(self, db_session: Session):
        """Verify EntityNotFoundException is raised when updating a non-existent snapshot."""
        repo = InvestmentSnapshotsRepository(db_session)
        with pytest.raises(EntityNotFoundException):
            repo.update_snapshot(999, balance=10000.0)

    def test_update_snapshot_onto_a_taken_date_is_refused(self, db_session: Session):
        """Verify moving a snapshot onto another's date raises and changes neither."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)
        repo.upsert_snapshot(inv_id, "2024-01-01", 10000.0)
        repo.upsert_snapshot(inv_id, "2024-02-01", 20000.0)
        snapshot_id = int(repo.get_snapshots_for_investment(inv_id).iloc[0]["id"])

        with pytest.raises(EntityAlreadyExistsException):
            repo.update_snapshot(snapshot_id, date="2024-02-01")

        df = repo.get_snapshots_for_investment(inv_id)
        assert list(df["date"]) == ["2024-01-01", "2024-02-01"]
        assert list(df["balance"]) == [10000.0, 20000.0]


class TestReplaceSnapshotsFromSource:
    """Tests for the replace_snapshots_from_source method."""

    def test_swaps_only_the_named_source(self, db_session: Session):
        """Verify the source's old rows go, its new ones land and others stay."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)
        repo.upsert_snapshot(inv_id, "2024-01-01", 10000.0, source="manual")
        repo.upsert_snapshot(inv_id, "2024-02-01", 20000.0, source="calculated")

        repo.replace_snapshots_from_source(
            inv_id, "calculated", {"2024-03-01": 30000.0, "2024-04-01": 40000.0}
        )

        df = repo.get_snapshots_for_investment(inv_id)
        assert list(df["date"]) == ["2024-01-01", "2024-03-01", "2024-04-01"]
        assert list(df["source"]) == ["manual", "calculated", "calculated"]

    def test_keeps_a_date_another_source_holds(self, db_session: Session):
        """Verify a manual balance is not overwritten by a replacement for its date."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)
        repo.upsert_snapshot(inv_id, "2024-01-01", 10000.0, source="manual")

        repo.replace_snapshots_from_source(inv_id, "calculated", {"2024-01-01": 1.0})

        df = repo.get_snapshots_for_investment(inv_id)
        assert list(df["balance"]) == [10000.0]
        assert list(df["source"]) == ["manual"]

    def test_empty_replacement_clears_the_source(self, db_session: Session):
        """Verify an empty set leaves the investment without that source's rows."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)
        repo.upsert_snapshot(inv_id, "2024-01-01", 10000.0, source="calculated")

        repo.replace_snapshots_from_source(inv_id, "calculated", {})

        assert repo.get_snapshots_for_investment(inv_id).empty

    def test_leaves_other_investments_alone(self, db_session: Session):
        """Verify replacing one investment's rows does not touch another's."""
        inv_id = _create_investment(db_session, tag="Fund A")
        other_id = _create_investment(db_session, tag="Fund B")
        repo = InvestmentSnapshotsRepository(db_session)
        repo.upsert_snapshot(other_id, "2024-01-01", 50000.0, source="calculated")

        repo.replace_snapshots_from_source(inv_id, "calculated", {"2024-01-01": 1.0})

        df = repo.get_snapshots_for_investment(other_id)
        assert list(df["balance"]) == [50000.0]

    def test_writes_in_one_commit(self, db_session: Session):
        """Verify the whole swap is a single commit, however many rows it holds."""
        inv_id = _create_investment(db_session)
        repo = InvestmentSnapshotsRepository(db_session)
        commits: list[Session] = []
        event.listen(db_session, "after_commit", commits.append)

        repo.replace_snapshots_from_source(
            inv_id, "calculated", {f"2024-{m:02d}-01": float(m) for m in range(1, 13)}
        )

        assert len(commits) == 1
        assert len(repo.get_snapshots_for_investment(inv_id)) == 12
