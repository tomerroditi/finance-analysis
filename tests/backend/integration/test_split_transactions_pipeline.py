"""
Integration tests for the split transactions pipeline.

Tests the full flow from splitting a base transaction through
analysis output, covering the interaction between
TransactionsRepository, SplitTransactionsRepository, and
TransactionsService.
"""

import pandas as pd
from sqlalchemy.orm import Session

from backend.constants.budget import ALL_TAGS, TOTAL_BUDGET
from backend.repositories.split_transactions_repository import (
    SplitTransactionsRepository,
)
from backend.repositories.transactions import TransactionsRepository, TxRef
from backend.services.budget import MonthlyBudgetService
from backend.services.transactions_service import TransactionsService


class TestSplitTransactionsPipeline:
    """Tests for the end-to-end split transaction pipeline."""

    def test_split_transaction(
        self, db_session: Session, seed_base_transactions: list
    ):
        """Split a base transaction into 2 parts, verify children created and parent marked as split_parent."""
        repo = TransactionsRepository(db_session)

        # Pick cc_jan_1 (amount=-150, category=Food, tag=Groceries)
        cc_df = repo.cc_repo.get_table()
        parent_row = cc_df[cc_df["id"] == "cc_jan_1"].iloc[0]
        parent_unique_id = int(parent_row["unique_id"])

        splits = [
            {"amount": -100.0, "category": "Food", "tag": "Groceries"},
            {"amount": -50.0, "category": "Home", "tag": "Cleaning"},
        ]
        success = repo.split_transaction(
            TxRef("credit_card_transactions", parent_unique_id), splits
        )
        assert success is True

        # Verify parent type changed to split_parent
        cc_df_after = repo.cc_repo.get_table()
        parent_after = cc_df_after[cc_df_after["id"] == "cc_jan_1"].iloc[0]
        assert parent_after["type"] == "split_parent"

        # Verify split children created
        split_repo = SplitTransactionsRepository(db_session)
        children = split_repo.get_splits_for_transaction(
            parent_unique_id, "credit_card_transactions"
        )
        assert len(children) == 2
        assert set(children["category"].tolist()) == {"Food", "Home"}

    def test_split_children_in_analysis(
        self, db_session: Session, seed_base_transactions: list
    ):
        """Verify split children appear in get_data_for_analysis output."""
        repo = TransactionsRepository(db_session)
        service = TransactionsService(db_session)

        # Split cc_jan_1 (-150) into two parts
        cc_df = repo.cc_repo.get_table()
        parent_row = cc_df[cc_df["id"] == "cc_jan_1"].iloc[0]
        parent_unique_id = int(parent_row["unique_id"])

        splits = [
            {"amount": -90.0, "category": "Food", "tag": "Groceries"},
            {"amount": -60.0, "category": "Entertainment", "tag": "Cinema"},
        ]
        repo.split_transaction(
            TxRef("credit_card_transactions", parent_unique_id), splits
        )

        analysis_df = service.get_data_for_analysis(include_split_parents=False)

        # Exactly the two slices, each addressable by its own split id.
        split_children = analysis_df[analysis_df["type"] == "split_child"]
        assert len(split_children) == 2
        assert sorted(split_children["amount"].tolist()) == [-90.0, -60.0]
        assert split_children["split_id"].notna().all()
        assert sorted(split_children["category"].tolist()) == [
            "Entertainment",
            "Food",
        ]

    def test_split_parent_excluded_from_analysis(
        self, db_session: Session, seed_base_transactions: list
    ):
        """Verify split parent is excluded when include_split_parents=False (default)."""
        repo = TransactionsRepository(db_session)
        service = TransactionsService(db_session)

        # Split cc_jan_1
        cc_df = repo.cc_repo.get_table()
        parent_row = cc_df[cc_df["id"] == "cc_jan_1"].iloc[0]
        parent_unique_id = int(parent_row["unique_id"])

        splits = [
            {"amount": -100.0, "category": "Food", "tag": "Groceries"},
            {"amount": -50.0, "category": "Home", "tag": "Cleaning"},
        ]
        repo.split_transaction(
            TxRef("credit_card_transactions", parent_unique_id), splits
        )

        # Default: include_split_parents=False
        analysis_df = service.get_data_for_analysis(include_split_parents=False)

        # The parent (with original unique_id) should NOT appear as a normal row
        # split_parent type rows should be absent
        parent_rows = analysis_df[
            (analysis_df["id"] == "cc_jan_1")
            & (analysis_df["type"] == "split_parent")
        ]
        assert len(parent_rows) == 0, (
            "Split parent should be excluded from analysis by default"
        )

        # With include_split_parents=True, the parent SHOULD appear.
        # Matching on `id` alone proves nothing: split children copy every
        # parent column except amount/category/tag/type, so "cc_jan_1" is
        # in the default view too. The parent is identified by its type and
        # its untouched full amount.
        analysis_with_parents = service.get_data_for_analysis(
            include_split_parents=True
        )
        parents = analysis_with_parents[
            (analysis_with_parents["id"] == "cc_jan_1")
            & (analysis_with_parents["type"] == "split_parent")
        ]
        assert len(parents) == 1, (
            "Split parent should be included when include_split_parents=True"
        )
        assert parents.iloc[0]["amount"] == -150.0
        assert pd.isna(parents.iloc[0]["split_id"])

    def test_revert_split(
        self, db_session: Session, seed_base_transactions: list
    ):
        """Revert a split, verify children deleted and parent restored to normal type."""
        repo = TransactionsRepository(db_session)
        split_repo = SplitTransactionsRepository(db_session)

        # Split cc_jan_1
        cc_df = repo.cc_repo.get_table()
        parent_row = cc_df[cc_df["id"] == "cc_jan_1"].iloc[0]
        parent_unique_id = int(parent_row["unique_id"])

        splits = [
            {"amount": -100.0, "category": "Food", "tag": "Groceries"},
            {"amount": -50.0, "category": "Home", "tag": "Cleaning"},
        ]
        repo.split_transaction(
            TxRef("credit_card_transactions", parent_unique_id), splits
        )

        # Confirm split exists
        children_before = split_repo.get_splits_for_transaction(
            parent_unique_id, "credit_card_transactions"
        )
        assert len(children_before) == 2

        # Revert the split
        success = repo.revert_split(
            TxRef("credit_card_transactions", parent_unique_id)
        )
        assert success is True

        # Verify children deleted
        children_after = split_repo.get_splits_for_transaction(
            parent_unique_id, "credit_card_transactions"
        )
        assert len(children_after) == 0

        # Verify parent restored to normal type
        cc_df_after = repo.cc_repo.get_table()
        parent_after = cc_df_after[cc_df_after["id"] == "cc_jan_1"].iloc[0]
        assert parent_after["type"] == "normal"

    def test_split_children_independent_categories(
        self, db_session: Session, seed_base_transactions: list
    ):
        """Verify each split child can have a different category and tag."""
        repo = TransactionsRepository(db_session)
        split_repo = SplitTransactionsRepository(db_session)

        # Split bank_jan_2 (Rent Payment, -3000) into 3 different categories
        bank_df = repo.bank_repo.get_table()
        parent_row = bank_df[bank_df["id"] == "bank_jan_2"].iloc[0]
        parent_unique_id = int(parent_row["unique_id"])

        splits = [
            {"amount": -1500.0, "category": "Home", "tag": "Rent"},
            {"amount": -1000.0, "category": "Home", "tag": "Maintenance"},
            {"amount": -500.0, "category": "Other", "tag": None},
        ]
        repo.split_transaction(
            TxRef("bank_transactions", parent_unique_id), splits
        )

        children = split_repo.get_splits_for_transaction(
            parent_unique_id, "bank_transactions"
        )
        assert len(children) == 3

        # Verify each child has the expected distinct category/tag pair
        categories = children["category"].tolist()
        assert "Home" in categories
        assert "Other" in categories

        tags = children["tag"].tolist()
        assert "Rent" in tags
        assert "Maintenance" in tags
        assert None in tags or pd.isna(tags[-1])

        # Verify all amounts are distinct
        amounts = sorted(children["amount"].tolist())
        assert amounts == [-1500.0, -1000.0, -500.0]

    def test_budget_parts_say_what_they_were_split_from(
        self, db_session: Session, seed_base_transactions: list
    ):
        """A budget month lists each part with its parent's category, tag and amount.

        Undoing a split from the budget puts the whole transaction back from
        these before the server answers. Without them it came back with no
        category and the part's amount, under Other Expenses.
        """
        repo = TransactionsRepository(db_session)
        cc_df = repo.cc_repo.get_table()
        parent_id = int(cc_df[cc_df["id"] == "cc_jan_1"].iloc[0]["unique_id"])
        repo.split_transaction(
            TxRef("credit_card_transactions", parent_id),
            [
                {"amount": -100.0, "category": "Food", "tag": "Groceries"},
                {"amount": -50.0, "category": "Home", "tag": "Cleaning"},
            ],
        )
        budget = MonthlyBudgetService(db_session)
        budget.rules.insert(
            "Total Budget",
            15000,
            TOTAL_BUDGET,
            [ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )

        rows = [
            row
            for rule in budget.get_monthly_analysis(2024, 1)["rules"]
            for row in rule["data"]
        ]

        parts = [row for row in rows if row["parent_unique_id"] == parent_id]
        assert sorted(row["amount"] for row in parts) == [-100.0, -50.0]
        for part in parts:
            assert part["parent_category"] == "Food"
            assert part["parent_tag"] == "Groceries"
            assert part["parent_amount"] == -150.0
        whole = [row for row in rows if row["parent_unique_id"] is None]
        assert whole
        assert all(row["parent_category"] is None for row in whole)

    def test_split_raises_when_parent_unique_id_does_not_exist(
        self, db_session: Session, seed_base_transactions: list
    ):
        """Splitting a non-existent parent must raise ValidationException, creating no orphans.

        Regression test for the silent-orphan-creation bug: previously,
        update_transaction_by_unique_id returned False (no rowcount), the
        return value was ignored, and add_split() created orphan rows that
        no parent could ever resolve to.
        """
        import pytest

        from backend.errors import ValidationException

        repo = TransactionsRepository(db_session)
        split_repo = SplitTransactionsRepository(db_session)

        bogus_unique_id = 999_999_999
        splits = [
            {"amount": -100.0, "category": "Food", "tag": "Groceries"},
            {"amount": -50.0, "category": "Home", "tag": "Cleaning"},
        ]

        with pytest.raises(ValidationException, match="Cannot split"):
            repo.split_transaction(
                TxRef("credit_card_transactions", bogus_unique_id), splits
            )

        # No orphan rows must have been written.
        orphans = split_repo.get_splits_for_transaction(
            bogus_unique_id, "credit_card_transactions"
        )
        assert orphans.empty, (
            "split_transaction must roll back when parent doesn't exist; "
            "orphan rows should not appear in split_transactions."
        )
