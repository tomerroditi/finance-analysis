import pandas as pd
import pytest

from backend.constants.budget import (
    ALL_TAGS,
    AMOUNT,
    CATEGORY,
    ID,
    IS_CLOSED,
    MONTH,
    NAME,
    PERIOD_PROJECT,
    TAGS,
    TOTAL_BUDGET,
    YEAR,
)
from backend.constants.tables import TransactionsTableFields
from backend.errors import EntityNotFoundException, ValidationException
from backend.services.budget import (
    BudgetService,
    MonthlyBudgetService,
    ProjectBudgetService,
    YearlyBudgetService,
    ledger,
)
from backend.services.budget.rules import rule_error


@pytest.fixture(autouse=True)
def mock_categories_cache(sample_categories_yaml, monkeypatch):
    """Mock the categories cache to avoid filesystem dependency."""
    import backend.services.tagging_service as ts

    monkeypatch.setattr(
        ts, "_categories_cache", {ts.cache_key(): sample_categories_yaml}
    )
    yield
    monkeypatch.setattr(ts, "_categories_cache", {})


class TestBudgetServiceBase:
    """Tests for the base BudgetService class."""

    def test_get_all_rules_parses_tags(self, db_session, seed_budget_rules):
        """Verify tags are parsed from semicolon-separated strings to lists."""
        service = BudgetService(db_session)
        rules = service.get_all_rules()

        # The Food rule is stored as the raw "all_tags" sentinel string.
        food_rule = rules.loc[rules[NAME] == "Food"]
        assert not food_rule.empty
        parsed_tags = food_rule.iloc[0][TAGS]
        assert isinstance(parsed_tags, list)
        assert parsed_tags == [ALL_TAGS]

    def test_add_rule_converts_tags_list(self, db_session):
        """Verify tags list is joined with semicolons before storage."""
        service = BudgetService(db_session)
        service.rules.insert(
            name="Test Rule",
            amount=100.0,
            category="Food",
            tags=["Groceries", "Restaurants"],
            month=1,
            year=2024,
            kind="monthly",
        )

        # Read raw from repository (tags stored as string)
        raw = service.budget_repository.read_all()
        stored_tags = raw.loc[raw[NAME] == "Test Rule"].iloc[0][TAGS]
        assert stored_tags == "Groceries;Restaurants"

    def test_update_rule_valid_fields(self, db_session, seed_budget_rules):
        """Verify update accepts name, amount, category, tags fields."""
        service = BudgetService(db_session)
        rules = service.get_all_rules()
        food_rule_id = int(rules.loc[rules[NAME] == "Food"].iloc[0][ID])

        service.update_rule(food_rule_id, name="Food & Drink", amount=2500.0)

        updated_rules = service.get_all_rules()
        updated = updated_rules.loc[updated_rules[ID] == food_rule_id].iloc[0]
        assert updated[NAME] == "Food & Drink"
        assert updated[AMOUNT] == 2500.0

    def test_update_rule_invalid_field_raises(self, db_session, seed_budget_rules):
        """Verify ValidationException is raised for invalid field names."""
        from backend.errors import ValidationException

        service = BudgetService(db_session)
        rules = service.get_all_rules()
        rule_id = int(rules.iloc[0][ID])

        with pytest.raises(ValidationException, match="Invalid fields"):
            service.update_rule(rule_id, invalid_field="value")

    @pytest.mark.parametrize(
        "overrides, expected",
        [
            pytest.param({"name": ""}, "name", id="empty_name"),
            pytest.param({"amount": 0}, "positive", id="zero_amount"),
            pytest.param({"name": "Food"}, "already exists", id="duplicate_name_in_month"),
            pytest.param({"category": None}, "category", id="null_category"),
            pytest.param({"tags": []}, "tag", id="no_tags"),
        ],
    )
    def test_validate_rule_inputs_rejects_invalid_field(
        self, db_session, seed_budget_rules, overrides, expected
    ):
        """Verify each invalid field is rejected with a message naming the problem."""
        service = BudgetService(db_session)
        inputs = {
            "name": "New Rule",
            "category": "Food",
            "tags": ["Groceries"],
            "amount": 100.0,
            "year": 2024,
            "month": 1,
            "id_": None,
            **overrides,
        }

        msg = rule_error(
            rules=service.get_all_rules(), kind="monthly", **inputs
        )
        assert msg is not None
        assert expected in msg.lower()

    def test_validate_rule_without_total_budget_fails_gracefully(self, db_session):
        """Verify creating the first non-total rule of a month returns a validation
        message instead of raising IndexError when no Total Budget rule exists."""
        service = BudgetService(db_session)

        msg = rule_error(
            service.get_all_rules(), kind="monthly",
            name="Food",
            category="Food",
            tags=["Groceries"],
            amount=500.0,
            year=2024,
            month=6,
            id_=None,
        )
        assert msg is not None
        assert "Total Budget" in msg

    def test_validate_rule_inputs_exceeds_total(self, db_session):
        """Verify validation rejects when rules exceed total budget."""
        service = BudgetService(db_session)

        # Create a Total Budget rule with category="Total Budget"
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=1000.0,
            category=TOTAL_BUDGET,
            tags=[ALL_TAGS],
            month=6,
            year=2024,
            kind="monthly",
        )
        # Create an existing rule using 800 of the budget
        service.rules.insert(
            name="Existing",
            amount=800.0,
            category="Food",
            tags=["Groceries"],
            month=6,
            year=2024,
            kind="monthly",
        )

        rules = service.get_all_rules()

        # Try to add another rule for 300, which would exceed 1000 total
        msg = rule_error(
            rules=rules, kind="monthly",
            name="Over Budget",
            category="Transport",
            tags=["Gas"],
            amount=300.0,
            year=2024,
            month=6,
            id_=None,
        )
        assert msg is not None
        assert "exceeded" in msg.lower()


class TestMonthlyBudgetService:
    """Tests for MonthlyBudgetService functionality."""

    def test_get_all_rules_monthly_only(
        self, db_session, seed_budget_rules, seed_project_transactions
    ):
        """Verify only monthly rules returned (not project rules)."""
        service = MonthlyBudgetService(db_session)
        rules = service.get_all_rules()

        # All returned rules should have non-null year and month
        assert not rules.empty
        assert rules[YEAR].notna().all()
        assert rules[MONTH].notna().all()

        # Project rules (Wedding, Renovation categories) should not appear
        categories = set(rules[CATEGORY].tolist())
        assert "Wedding" not in categories
        assert "Renovation" not in categories

    def test_get_month_rules(self, db_session, seed_budget_rules):
        """Verify filtering rules by year and month."""
        service = MonthlyBudgetService(db_session)
        rules = service.get_month_rules(2024, 1)

        assert len(rules) == 4
        assert set(rules[NAME].tolist()) == {
            "Total Budget",
            "Food",
            "Transport",
            "Entertainment",
        }

        # No rules for a different month
        empty_rules = service.get_month_rules(2024, 2)
        assert empty_rules.empty

    def test_create_rule_with_validation(self, db_session):
        """Verify create_rule validates before adding."""
        service = MonthlyBudgetService(db_session)

        # Set up Total Budget with proper category for validation to work
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=10000.0,
            category=TOTAL_BUDGET,
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )
        service.rules.insert(
            name="Food",
            amount=2000.0,
            category="Food",
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )

        # Valid rule should succeed (within budget)
        service.create_rule(
            name="Home Expenses",
            amount=500.0,
            category="Home",
            tags=["Rent"],
            month=1,
            year=2024,
        )
        rules = service.get_month_rules(2024, 1)
        assert "Home Expenses" in rules[NAME].tolist()

        # Invalid rule (exceeds total budget) should raise ValueError
        with pytest.raises(ValidationException, match="exceeded"):
            service.create_rule(
                name="Way Too Much",
                amount=50000.0,
                category="Other",
                tags=["Misc"],
                month=1,
                year=2024,
            )

    def test_copy_last_month_rules(self, db_session, seed_budget_rules):
        """Verify rules copied from previous month."""
        service = MonthlyBudgetService(db_session)
        all_rules = service.get_all_rules()

        result = service.copy_last_month_rules(2024, 2, all_rules)

        assert result == "Copied 4 rules from 2024-1"

        feb_rules = service.get_month_rules(2024, 2)
        assert len(feb_rules) == 4
        feb_names = set(feb_rules[NAME].tolist())
        assert feb_names == {"Total Budget", "Food", "Transport", "Entertainment"}

    def test_copy_last_month_rules_reads_rules_when_omitted(
        self, db_session, seed_budget_rules
    ):
        """Verify the service reads the existing rules itself when none are passed."""
        service = MonthlyBudgetService(db_session)

        assert service.copy_last_month_rules(2024, 2) == "Copied 4 rules from 2024-1"
        assert len(service.get_month_rules(2024, 2)) == 4

    def test_copy_last_month_rules_none_when_empty(self, db_session):
        """Verify None returned when previous month has no rules."""
        service = MonthlyBudgetService(db_session)
        all_rules = service.get_all_rules()

        result = service.copy_last_month_rules(2024, 5, all_rules)
        assert result is None

    def test_get_monthly_budget_view(self, db_session, seed_base_transactions):
        """Verify budget view computes current_amount per rule and for the total."""
        service = MonthlyBudgetService(db_session)

        service.rules.insert(TOTAL_BUDGET, 10000.0, TOTAL_BUDGET, [ALL_TAGS], 1, 2024, kind="monthly")
        service.rules.insert("Food", 2000.0, "Food", [ALL_TAGS], 1, 2024, kind="monthly")
        service.rules.insert("Transport", 500.0, "Transport", [ALL_TAGS], 1, 2024, kind="monthly")
        service.rules.insert("Entertainment", 300.0, "Entertainment", [ALL_TAGS], 1, 2024, kind="monthly")

        view = service.get_monthly_budget_view(2024, 1)
        assert view is not None
        # Total Budget + 3 category rules + Other Expenses
        assert len(view) == 5

        # Total Budget is always the first entry and sums every expense row:
        # cc_jan_1(-150) + cc_jan_2(-80) + cc_jan_3(-60) + cc_jan_4(-40)
        # + cc_jan_5(-250) + bank_jan_2(-3000) + cash_jan_1(-15) + cash_jan_2(-10).
        # Salary is excluded and the two Ignore transfers net to 0.
        total_entry = view[0]
        assert total_entry["rule"][NAME] == TOTAL_BUDGET
        assert total_entry["current_amount"] == 3605.0
        assert total_entry["allow_delete"] is False

        by_name = {v["rule"][NAME]: v for v in view}
        # Food: cc_jan_1(-150) + cc_jan_2(-80) + cash_jan_1(-15)
        assert by_name["Food"]["current_amount"] == 245.0
        assert by_name["Food"]["allow_edit"] is True
        assert by_name["Food"]["allow_delete"] is True
        # Transport: cc_jan_3(-60) + cash_jan_2(-10)
        assert by_name["Transport"]["current_amount"] == 70.0
        # Entertainment: cc_jan_4(-40)
        assert by_name["Entertainment"]["current_amount"] == 40.0
        # Other Expenses picks up Home rent (3000) + Other (250)
        assert by_name["Other Expenses"]["current_amount"] == 3250.0

    def test_get_monthly_budget_view_other_expenses(
        self, db_session, seed_base_transactions
    ):
        """Verify 'Other Expenses' catch-all created for unmatched transactions."""
        service = MonthlyBudgetService(db_session)

        # Create Total Budget + Food rule only; other categories will become "Other Expenses"
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=10000.0,
            category=TOTAL_BUDGET,
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )
        service.rules.insert(
            name="Food",
            amount=2000.0,
            category="Food",
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )

        view = service.get_monthly_budget_view(2024, 1)
        assert view is not None

        # There should be an "Other Expenses" entry for Transport, Entertainment, Home, Other, etc.
        other_entry = next(
            (v for v in view if v["rule"][NAME] == "Other Expenses"), None
        )
        assert other_entry is not None
        assert other_entry["allow_edit"] is False
        assert other_entry["allow_delete"] is False
        # Other Expenses = Transport(60+10) + Entertainment(40) + Home(3000) + Other(250) = 3360.0
        assert other_entry["current_amount"] == 3360.0
        # Headroom for Other = 10000 - 2000 = 8000
        assert other_entry["rule"][AMOUNT] == 8000.0
        # The catch-all says where its spend went, largest category first,
        # and the categories add back up to the row's total.
        breakdown = other_entry["breakdown"]
        assert [b["category"] for b in breakdown] == [
            "Home",
            "Other",
            "Transport",
            "Entertainment",
        ]
        assert {b["category"]: b["amount"] for b in breakdown} == {
            "Home": 3000.0,
            "Other": 250.0,
            "Transport": 70.0,
            "Entertainment": 40.0,
        }
        assert {b["category"]: b["count"] for b in breakdown}["Transport"] == 2
        assert sum(b["amount"] for b in breakdown) == other_entry["current_amount"]

    def test_get_monthly_budget_view_other_expenses_over_allocated(
        self, db_session, seed_base_transactions
    ):
        """Verify 'Other Expenses' budget is clamped to 0 when explicit rules exceed total."""
        service = MonthlyBudgetService(db_session)

        # Total Budget is 1000 but Food alone is allocated 5000 — the user
        # has over-allocated. Other Expenses should not get a negative budget.
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=1000.0,
            category=TOTAL_BUDGET,
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )
        service.rules.insert(
            name="Food",
            amount=5000.0,
            category="Food",
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )

        view = service.get_monthly_budget_view(2024, 1)
        other_entry = next(
            (v for v in view if v["rule"][NAME] == "Other Expenses"), None
        )
        assert other_entry is not None
        assert other_entry["rule"][AMOUNT] == 0.0

    def test_get_monthly_analysis(self, db_session, seed_base_transactions):
        """Verify full analysis includes rules, project spending, pending refunds."""
        service = MonthlyBudgetService(db_session)

        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=10000.0,
            category=TOTAL_BUDGET,
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )
        service.rules.insert(
            name="Food",
            amount=2000.0,
            category="Food",
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )

        analysis = service.get_monthly_analysis(2024, 1)
        assert "rules" in analysis
        assert "project_spending" in analysis
        assert "pending_refunds" in analysis
        assert isinstance(analysis["rules"], list)
        assert len(analysis["rules"]) == 3  # Total Budget + Food + Other Expenses
        assert analysis["pending_refunds"]["items"] == []
        assert analysis["pending_refunds"]["total_expected"] == 0.0

    def test_partly_returned_refunds_are_listed_beside_the_total(self, db_session):
        """Verify every open refund is listed and the total is what they still owe."""
        from backend.models.transaction import BankTransaction
        from backend.services.pending_refunds_service import PendingRefundsService

        def bank_row(name: str, amount: float) -> int:
            """Store one bank transaction and return its unique_id."""
            row = BankTransaction(
                id=name, date="2024-01-10", amount=amount, description=name,
                account_name="Main", provider="hapoalim", account_number="1",
                source="bank_transactions", type="normal", status="completed",
            )
            db_session.add(row)
            db_session.commit()
            return row.unique_id

        refunds = PendingRefundsService(db_session)
        for name, returned in [("open", 0), ("partly", 300), ("back", 500), ("shut", 100)]:
            pending = refunds.mark_as_pending_refund(
                source_type="transaction", source_id=bank_row(name, -500.0),
                source_table="banks", expected_amount=500.0,
            )
            if returned:
                refunds.link_refund(
                    pending_refund_id=pending["id"],
                    refund_transaction_id=bank_row(f"{name}-money", float(returned)),
                    refund_source="banks", amount=float(returned),
                )
            if name == "shut":
                refunds.close_pending_refund(pending["id"])

        section = MonthlyBudgetService(db_session).get_monthly_analysis(2024, 1)[
            "pending_refunds"
        ]

        assert {r["description"]: r["remaining"] for r in section["items"]} == {
            "open": 500.0,
            "partly": 200.0,
        }
        assert section["total_expected"] == 700.0

    def test_delete_rules_by_month(self, db_session, seed_budget_rules):
        """Verify all rules for a month are deleted."""
        service = MonthlyBudgetService(db_session)

        # Confirm rules exist for Jan 2024
        jan_rules = service.get_month_rules(2024, 1)
        assert len(jan_rules) == 4

        service.delete_rules_by_month(2024, 1)

        # Confirm rules are gone
        jan_rules_after = service.get_month_rules(2024, 1)
        assert jan_rules_after.empty


class TestMonthlyBudgetServiceAlerts:
    """Tests for MonthlyBudgetService.get_alerts (in-app budget alerts)."""

    def _seed_food_only(self, service, food_amount: float) -> None:
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=10000.0,
            category=TOTAL_BUDGET,
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )
        service.rules.insert(
            name="Food",
            amount=food_amount,
            category="Food",
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )

    def test_get_current_month_alerts_reports_todays_month(self, db_session):
        """Verify the current-month variant stamps today's year and month."""
        from datetime import date

        today = date.today()
        result = MonthlyBudgetService(db_session).get_current_month_alerts()

        assert result == {"year": today.year, "month": today.month, "alerts": []}

    def test_get_alerts_returns_empty_when_no_rules(self, db_session):
        """Verify empty list when the month has no budget rules."""
        service = MonthlyBudgetService(db_session)
        assert service.get_alerts(2024, 1) == []

    def test_get_alerts_warning_severity(
        self, db_session, seed_base_transactions
    ):
        """Verify rules between threshold and 100% are tagged as 'warning'."""
        service = MonthlyBudgetService(db_session)
        # Jan 2024 Food spend is 245.0; budget 280 -> 87.5% -> warning.
        self._seed_food_only(service, food_amount=280.0)
        alerts = service.get_alerts(2024, 1)
        assert len(alerts) == 1
        food = alerts[0]
        assert food["category"] == "Food"
        assert food["spent"] == 245.0
        assert food["amount"] == 280.0
        assert food["severity"] == "warning"
        assert 0.8 <= food["percentage"] < 1.0

    def test_get_alerts_critical_severity(
        self, db_session, seed_base_transactions
    ):
        """Verify rules at or above 100% spend are tagged as 'critical'."""
        service = MonthlyBudgetService(db_session)
        # Jan 2024 Food spend 245.0; budget 200 -> 122.5% -> critical.
        self._seed_food_only(service, food_amount=200.0)
        alerts = service.get_alerts(2024, 1)
        assert len(alerts) == 1
        assert alerts[0]["severity"] == "critical"
        assert alerts[0]["percentage"] >= 1.0

    def test_get_alerts_excludes_total_budget_and_other_expenses(
        self, db_session, seed_base_transactions
    ):
        """Verify Total Budget and the 'Other Expenses' pseudo-rule are excluded.

        Total Budget rolls up other categories (would double-count) and
        Other Expenses has no user-set amount. Both are set up so they
        *would* trip on their own numbers: Total Budget 1000 against 3605
        spent, and Other Expenses with 900 of headroom against the 3360 of
        unmatched spend — only the genuinely tripped Food rule may surface.
        """
        service = MonthlyBudgetService(db_session)
        service.rules.insert(TOTAL_BUDGET, 1000.0, TOTAL_BUDGET, [ALL_TAGS], 1, 2024, kind="monthly")
        # Food spend 245 / 100 = 245% -> critical
        service.rules.insert("Food", 100.0, "Food", [ALL_TAGS], 1, 2024, kind="monthly")

        view = service.get_monthly_budget_view(2024, 1)
        other = next(v for v in view if v["rule"][NAME] == "Other Expenses")
        assert other["current_amount"] > other["rule"][AMOUNT] > 0

        alerts = service.get_alerts(2024, 1)
        assert [a["category"] for a in alerts] == ["Food"]
        assert alerts[0]["severity"] == "critical"

    def test_get_alerts_sorted_by_percentage_desc(
        self, db_session, seed_base_transactions
    ):
        """Verify alerts are returned sorted by severity (most over first)."""
        service = MonthlyBudgetService(db_session)
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=10000.0,
            category=TOTAL_BUDGET,
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )
        # Food: 245 / 250 = 98% (warning)
        service.rules.insert(
            name="Food",
            amount=250.0,
            category="Food",
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )
        # Home: 3000 / 1500 = 200% (critical)
        service.rules.insert(
            name="Home",
            amount=1500.0,
            category="Home",
            tags=[ALL_TAGS],
            month=1,
            year=2024,
            kind="monthly",
        )
        alerts = service.get_alerts(2024, 1)
        assert len(alerts) == 2
        assert alerts[0]["category"] == "Home"
        assert alerts[1]["category"] == "Food"

    def test_get_alerts_custom_threshold(
        self, db_session, seed_base_transactions
    ):
        """Verify the threshold parameter overrides the 80% default."""
        service = MonthlyBudgetService(db_session)
        # Food: 245 / 500 = 49%. With default 80% threshold -> no alert.
        # With threshold 0.4 -> alert.
        self._seed_food_only(service, food_amount=500.0)
        assert service.get_alerts(2024, 1) == []
        alerts = service.get_alerts(2024, 1, warning_threshold=0.4)
        assert len(alerts) == 1
        assert alerts[0]["category"] == "Food"


class TestProjectBudgetService:
    """Tests for ProjectBudgetService functionality."""

    def test_get_project_budget_view_with_unmatched_transactions(self, db_session):
        """
        Verify that transactions not matching any specific tag rule are included
        in an "Other" category and counted towards the total.
        """
        service = ProjectBudgetService(db_session)

        # 1. Setup: Create a project "Wedding"
        project_name = "Wedding"
        service.create_project(project_name, 10000.0)

        # Ensure "Other" rule is deleted if it was auto-created, to test unmatched behavior
        rules = service.budget_repository.read_all()
        for rule_id in rules.loc[
            (rules["category"] == project_name) & (rules["tags"] == "Other"), "id"
        ]:
            service.budget_repository.delete(int(rule_id))

        # Create a specific rule for "Venue"
        service.rules.insert(
            name="Venue Rule",
            amount=5000.0,
            category=project_name,
            tags=["Venue"],
            month=None,
            year=None,
            kind="project",
        )

        # Mock transactions_service.get_data_for_analysis to return controlled test data
        test_transactions = pd.DataFrame(
            [
                {
                    TransactionsTableFields.DATE.value: pd.Timestamp("2023-01-01"),
                    TransactionsTableFields.CATEGORY.value: project_name,
                    TransactionsTableFields.TAG.value: "Venue",
                    TransactionsTableFields.AMOUNT.value: -1000.0,  # Expense
                    TransactionsTableFields.UNIQUE_ID.value: "tx1",
                    "type": "credit_card",
                },
                {
                    TransactionsTableFields.DATE.value: pd.Timestamp("2023-01-02"),
                    TransactionsTableFields.CATEGORY.value: project_name,
                    TransactionsTableFields.TAG.value: "Other",  # Unmatched tag
                    TransactionsTableFields.AMOUNT.value: -200.0,  # Expense
                    TransactionsTableFields.UNIQUE_ID.value: "tx2",
                    "type": "credit_card",
                },
                {
                    TransactionsTableFields.DATE.value: pd.Timestamp("2023-01-03"),
                    TransactionsTableFields.CATEGORY.value: project_name,
                    TransactionsTableFields.TAG.value: "Random",  # Unmatched tag
                    TransactionsTableFields.AMOUNT.value: -50.0,  # Expense
                    TransactionsTableFields.UNIQUE_ID.value: "tx3",
                    "type": "credit_card",
                },
            ]
        )

        service.transactions_service.get_data_for_analysis = (
            lambda include_split_parents=False: test_transactions
        )

        view_result = service.get_project_budget_view(project_name)

        # Total spent should be 1000 + 200 + 50 = 1250
        assert view_result["total_spent"] == 1250.0

        rules_view = view_result["rules"]

        # We expect 4 entries in 'rules':
        # 1. Total Budget Rule (implicit/explicit)
        # 2. Venue Rule
        # 3. "Other" Rule (synthetic)
        # 4. "Random" Rule (synthetic)

        # Find Venue rule
        # create_project already minted a "Venue" rule, so two rules name the
        # tag; the row belongs to exactly one of them, never both.
        venue_rules = [r for r in rules_view if r["rule"][TAGS] == ["Venue"]]
        assert len(venue_rules) == 2
        assert sum(r["current_amount"] for r in venue_rules) == 1000.0
        assert sum(len(r["data"]) for r in venue_rules) == 1

        # Find "Other" tag rule (which should now be auto-created and real)
        other_tag_rule = next(
            (r for r in rules_view if r["rule"][NAME] == "Other"), None
        )
        assert other_tag_rule is not None
        assert other_tag_rule["current_amount"] == 200.0
        assert len(other_tag_rule["data"]) == 1
        assert other_tag_rule["rule"][TAGS] == ["Other"]
        # New assertions for auto-created rules
        assert other_tag_rule["allow_edit"] is True
        assert other_tag_rule["allow_delete"] is True
        # ID should not be the old synthetic format
        assert "Synthetic" not in str(other_tag_rule["rule"][ID])

        # Find "Random" tag rule (which should now be auto-created and real)
        random_tag_rule = next(
            (r for r in rules_view if r["rule"][NAME] == "Random"), None
        )
        assert random_tag_rule is not None
        assert random_tag_rule["current_amount"] == 50.0
        assert len(random_tag_rule["data"]) == 1
        assert random_tag_rule["rule"][TAGS] == ["Random"]
        assert random_tag_rule["allow_edit"] is True
        assert random_tag_rule["allow_delete"] is True
        assert "Synthetic" not in str(random_tag_rule["rule"][ID])

        # Verify NO "Other Expenses" catch-all rule
        catch_all = next(
            (r for r in rules_view if r["rule"][NAME] == "Other Expenses"), None
        )
        assert catch_all is None

    def test_create_project(self, db_session):
        """Verify creating a project creates total budget + tag rules."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        rules = service.get_all_rules()
        wedding_rules = rules.loc[rules[CATEGORY] == "Wedding"]
        assert not wedding_rules.empty

        # Total Budget rule
        total = wedding_rules.loc[wedding_rules[NAME] == TOTAL_BUDGET]
        assert not total.empty
        assert total.iloc[0][AMOUNT] == 50000.0
        assert total.iloc[0][TAGS] == [ALL_TAGS]

        # Tag rules: one per tag in sample_categories_yaml["Wedding"] = ["Venue", "Catering"]
        tag_names = wedding_rules.loc[wedding_rules[NAME] != TOTAL_BUDGET][NAME].tolist()
        assert "Venue" in tag_names
        assert "Catering" in tag_names
        # Each tag rule starts with amount 0
        for _, rule in wedding_rules.loc[wedding_rules[NAME] != TOTAL_BUDGET].iterrows():
            assert rule[AMOUNT] == 0

    def test_get_all_projects_names(self, db_session):
        """Verify project names list is returned correctly."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)
        service.create_project("Renovation", 25000.0)

        names = service.get_all_projects_names()
        assert "Wedding" in names
        assert "Renovation" in names
        assert len(names) == 2

    def test_delete_project(self, db_session):
        """Verify deleting removes all project rules."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        # Confirm rules exist
        rules_before = service.get_all_rules()
        assert not rules_before.loc[rules_before[CATEGORY] == "Wedding"].empty

        service.delete_project("Wedding")

        rules_after = service.get_all_rules()
        wedding_after = rules_after.loc[rules_after[CATEGORY] == "Wedding"]
        assert wedding_after.empty

    def test_delete_project_not_resurrected_by_view(self, db_session):
        """Verify a deleted project's rules are not recreated when its view is
        fetched while other projects still exist and its transactions remain.

        Regression: after deleting a project, ``get_project_budget_view`` used
        to re-create zero-amount project rules for every still-categorized
        transaction (via the unmatched-transaction side-effect), because
        ``get_rules_for_project`` returned an empty frame instead of raising
        when other projects existed. The category then reappeared in the
        projects list and stayed excluded from the available-categories list.
        """
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 10000.0)
        # A second project keeps the overall project-rules table non-empty,
        # which is what previously suppressed the "not found" raise.
        service.create_project("Renovation", 5000.0)

        # Wedding transactions are still categorized under it after deletion.
        wedding_txns = pd.DataFrame(
            [
                {
                    TransactionsTableFields.DATE.value: pd.Timestamp("2023-01-01"),
                    TransactionsTableFields.CATEGORY.value: "Wedding",
                    TransactionsTableFields.TAG.value: "Venue",
                    TransactionsTableFields.AMOUNT.value: -1000.0,
                    TransactionsTableFields.UNIQUE_ID.value: "tx1",
                    "type": "credit_card",
                },
            ]
        )
        service.transactions_service.get_data_for_analysis = (
            lambda include_split_parents=False: wedding_txns
        )

        service.delete_project("Wedding")

        # Fetching the deleted project's view must raise (route maps to 404),
        # not silently recreate its rules.
        with pytest.raises(EntityNotFoundException):
            service.get_project_budget_view("Wedding")

        # No Wedding rules were resurrected, and it's gone from the projects
        # list so its category is available for a new project again.
        rules_after = service.get_all_rules()
        assert rules_after.loc[rules_after[CATEGORY] == "Wedding"].empty
        assert "Wedding" not in service.get_all_projects_names()

    def test_get_project_transactions(
        self, db_session, seed_project_transactions
    ):
        """Verify filtering transactions by project category."""
        service = ProjectBudgetService(db_session)

        wedding_txns = service.get_project_transactions("Wedding")
        assert not wedding_txns.empty

        # All returned transactions should have category "Wedding"
        categories = wedding_txns[TransactionsTableFields.CATEGORY.value].unique()
        assert list(categories) == ["Wedding"]

        # Verify transaction count: 5 wedding transactions in seed
        assert len(wedding_txns) == 5

        reno_txns = service.get_project_transactions("Renovation")
        assert not reno_txns.empty
        assert len(reno_txns) == 5


class TestBudgetServiceValidation:
    """Extended tests for budget rule input validation edge cases."""

    @pytest.mark.parametrize(
        "tags, expected",
        [
            ([""], "empty"),
            (["   "], "empty"),
            (["Groceries", ""], "empty"),
            (["Groceries;Restaurants"], ";"),
        ],
        ids=["empty", "whitespace", "mixed-empty", "semicolon"],
    )
    def test_validate_malformed_tags_rejected(
        self, db_session, seed_budget_rules, tags, expected
    ):
        """Verify blank tags and tags containing the ';' separator are rejected.

        Tags persist as a ``;``-joined string, so a ';' inside one tag would
        silently become two tags on the next read.
        """
        service = BudgetService(db_session)
        msg = rule_error(
            rules=service.get_all_rules(), kind="monthly",
            name="New Rule",
            category="Food",
            tags=tags,
            amount=100.0,
            year=2024,
            month=1,
            id_=None,
        )
        assert msg is not None
        assert expected in msg.lower()

    def test_validate_whitespace_only_name_rejected(self, db_session, seed_budget_rules):
        """Verify a name made only of whitespace is treated as empty, before any
        duplicate-name lookup (a blank name must never be reported as a duplicate)."""
        service = BudgetService(db_session)
        msg = rule_error(
            rules=service.get_all_rules(), kind="monthly",
            name="   ",
            category="Food",
            tags=["Groceries"],
            amount=100.0,
            year=2024,
            month=1,
            id_=None,
        )
        assert msg is not None
        assert msg == "Please enter a name"

    def test_validate_specific_tag_under_all_tags_rule_allowed(self, db_session):
        """Verify a specific-tag rule may sit under the category's all_tags rule.

        This is how a sub-budget inside a broader category is expressed, and
        the shipped demo data is shaped that way: Food carries an all_tags
        rule alongside Groceries and Restaurants. The monthly view does not
        yet split spend between the two, but that is a bug in the view rather
        than a reason to refuse the rule.
        """
        service = BudgetService(db_session)
        service.rules.insert(TOTAL_BUDGET, 10000.0, TOTAL_BUDGET, [ALL_TAGS], 3, 2024, kind="monthly")
        service.rules.insert("Food All", 500.0, "Food", [ALL_TAGS], 3, 2024, kind="monthly")

        msg = rule_error(
            rules=service.get_all_rules(), kind="monthly",
            name="Food Groceries",
            category="Food",
            tags=["Groceries"],
            amount=100.0,
            year=2024,
            month=3,
            id_=None,
        )
        assert msg is None
        assert msg is None

    def test_validate_update_same_values_returns_true(self, db_session, seed_budget_rules):
        """Verify updating a rule with identical values returns True (no-op)."""
        service = BudgetService(db_session)
        rules = service.get_all_rules()

        food_rule = rules.loc[rules[NAME] == "Food"].iloc[0]
        rule_id = int(food_rule[ID])

        msg = rule_error(
            rules=rules, kind="monthly",
            name=food_rule[NAME],
            category=food_rule[CATEGORY],
            tags=food_rule[TAGS],
            amount=food_rule[AMOUNT],
            year=2024,
            month=1,
            id_=rule_id,
        )
        assert msg is None
        assert msg is None

    def test_validate_create_project_total_rule_no_id(self, db_session):
        """Verify creating a project total rule (id_=None, no month/year) doesn't crash.

        Regression: the project branch previously looked up the existing rule
        row via ``budget_rules[ID] == None`` (always empty) and then indexed
        ``rule[TAGS]``/``rule[AMOUNT]`` on the empty result, raising KeyError.
        """
        service = BudgetService(db_session)
        rules = service.get_all_rules()

        msg = rule_error(
            rules=rules, kind="project",
            name=TOTAL_BUDGET,
            category="Renovation",
            tags=[ALL_TAGS],
            amount=5000.0,
            year=None,
            month=None,
            id_=None,
        )
        assert msg is None
        assert msg is None

    def test_validate_create_project_tag_rule_no_id(self, db_session):
        """Verify creating a project tag sub-rule (id_=None) validates against the project total."""
        service = BudgetService(db_session)

        # An existing project total rule (month/year NULL).
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=5000.0,
            category="Renovation",
            tags=[ALL_TAGS],
            month=None,
            year=None,
            kind="project",
        )

        rules = service.get_all_rules()
        msg = rule_error(
            rules=rules, kind="project",
            name="Renovation Materials",
            category="Renovation",
            tags=["Materials"],
            amount=1000.0,
            year=None,
            month=None,
            id_=None,
        )
        assert msg is None
        assert msg is None


class TestMonthlyBudgetServiceExtended:
    """Extended tests for MonthlyBudgetService."""

    def test_copy_last_month_rules_year_boundary(self, db_session):
        """Verify copying from December of previous year when month is January."""
        service = MonthlyBudgetService(db_session)

        # Create rules for December 2023
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=8000.0,
            category=TOTAL_BUDGET,
            tags=[ALL_TAGS],
            month=12,
            year=2023,
            kind="monthly",
        )
        service.rules.insert(
            name="Food",
            amount=2000.0,
            category="Food",
            tags=[ALL_TAGS],
            month=12,
            year=2023,
            kind="monthly",
        )

        all_rules = service.get_all_rules()
        result = service.copy_last_month_rules(2024, 1, all_rules)

        assert result == "Copied 2 rules from 2023-12"

        jan_rules = service.get_month_rules(2024, 1)
        assert len(jan_rules) == 2
        names = set(jan_rules[NAME].tolist())
        assert names == {TOTAL_BUDGET, "Food"}


class TestProjectBudgetServiceExtended:
    """Extended tests for ProjectBudgetService."""

    def test_get_rules_for_nonexistent_project_raises(self, db_session):
        """Verify ValueError raised when project has no rules."""
        service = ProjectBudgetService(db_session)

        with pytest.raises(EntityNotFoundException, match="not found"):
            service.get_rules_for_project("Nonexistent Project")

    def test_get_available_categories_for_new_project(self, db_session):
        """Verify every existing project's category drops out of the picker."""
        service = ProjectBudgetService(db_session)

        available_before = service.get_available_categories_for_new_project()
        assert "Wedding" in available_before
        assert "Renovation" in available_before

        service.create_project("Wedding", 50000.0)
        service.create_project("Renovation", 25000.0)

        available_after = service.get_available_categories_for_new_project()
        assert "Wedding" not in available_after
        assert "Renovation" not in available_after
        # Untouched categories stay available
        assert "Food" in available_after
        assert "Transport" in available_after

    def test_create_project_duplicate_raises_already_exists(self, db_session):
        """Verify a second project on the same category is rejected with 409
        semantics and leaves the original rule set untouched."""
        from backend.errors import EntityAlreadyExistsException

        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)
        before = len(service.get_rules_for_project("Wedding"))

        with pytest.raises(EntityAlreadyExistsException, match="Wedding"):
            service.create_project("Wedding", 1000.0)

        assert len(service.get_rules_for_project("Wedding")) == before

    def test_create_project_unknown_category_raises_validation(self, db_session):
        """Verify an unknown category is a validation error and writes nothing.

        The total rule used to be persisted before the tag lookup raised
        ``KeyError``, leaving a half-created project behind a 500.
        """
        from backend.errors import ValidationException

        service = ProjectBudgetService(db_session)
        with pytest.raises(ValidationException, match="Nope"):
            service.create_project("Nope", 1000.0)

        assert service.get_all_projects_names() == []


class TestProjectClosedState:
    """Closing a project, and what reads it back."""

    def test_new_project_is_open(self, db_session):
        """A freshly created project is open until it is explicitly closed."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        assert "Wedding" not in service.get_closed_projects_names()
        assert service.get_closed_projects_names() == []

    def test_close_flags_every_rule_of_the_project(self, db_session):
        """The flag lands on all the project's rules, not just its anchor."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        service.set_project_closed("Wedding", True)

        rules = service.get_rules_for_project("Wedding")
        assert len(rules) > 1
        assert (rules[IS_CLOSED] == 1).all()

    def test_close_then_reopen_round_trips(self, db_session):
        """Reopening clears the flag so the project counts as running again."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        service.set_project_closed("Wedding", True)
        assert "Wedding" in service.get_closed_projects_names()

        service.set_project_closed("Wedding", False)
        assert "Wedding" not in service.get_closed_projects_names()

    def test_close_leaves_rules_and_the_project_listing_intact(self, db_session):
        """Closing is not a delete — the project keeps its rules and its name."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)
        before = len(service.get_rules_for_project("Wedding"))

        service.set_project_closed("Wedding", True)

        assert len(service.get_rules_for_project("Wedding")) == before
        assert "Wedding" in service.get_all_projects_names()

    def test_close_does_not_free_the_category_for_a_new_project(self, db_session):
        """A closed project still owns its category — deleting it is what frees it."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        service.set_project_closed("Wedding", True)

        assert "Wedding" not in service.get_available_categories_for_new_project()

    def test_close_touches_only_the_named_project(self, db_session):
        """Closing one project leaves its siblings running."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)
        service.create_project("Renovation", 25000.0)

        service.set_project_closed("Wedding", True)

        assert service.get_closed_projects_names() == ["Wedding"]
        assert "Renovation" not in service.get_closed_projects_names()

    @pytest.mark.parametrize(
        "call",
        [
            lambda svc: svc.update_project("Nonexistent", 1000.0),
            lambda svc: svc.delete_project("Nonexistent"),
        ],
        ids=["update", "delete"],
    )
    def test_write_to_unknown_project_raises_not_found(self, db_session, call):
        """Updating or deleting a project that does not exist is a 404.

        Deleting an unknown project used to report success, and updating one
        surfaced a raw error as a 500.
        """
        with pytest.raises(EntityNotFoundException, match="'Nonexistent' not found"):
            call(ProjectBudgetService(db_session))

    def test_update_project_rejects_non_positive_total(self, db_session):
        """A non-positive project total fails rule validation as a 400."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        with pytest.raises(ValidationException, match="positive"):
            service.update_project("Wedding", -5.0)

    def test_close_unknown_project_raises_not_found(self, db_session):
        """Closing a project that does not exist is a 404, not a silent no-op."""
        from backend.errors import EntityNotFoundException

        service = ProjectBudgetService(db_session)
        with pytest.raises(EntityNotFoundException, match="Nonexistent"):
            service.set_project_closed("Nonexistent", True)

    def test_projects_status_pairs_every_project_with_its_flag(self, db_session):
        """One read answers both "which projects" and "which are finished"."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)
        service.create_project("Renovation", 25000.0)
        service.set_project_closed("Renovation", True)

        status = {entry["name"]: entry["closed"] for entry in service.get_projects_status()}
        assert status == {"Wedding": False, "Renovation": True}

    def test_project_view_reports_the_closed_flag(self, db_session):
        """The project's own page can tell the user it is closed."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        assert service.get_project_budget_view("Wedding")["closed"] is False
        service.set_project_closed("Wedding", True)
        assert service.get_project_budget_view("Wedding")["closed"] is True

    def test_a_rule_minted_after_closing_does_not_reopen_the_project(self, db_session):
        """A late zero-amount tag rule must not read as "some rules are open"."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)
        service.set_project_closed("Wedding", True)

        service.rules.insert(
            name="Flowers",
            amount=0,
            category="Wedding",
            tags=["Flowers"],
            month=None,
            year=None,
            kind="project",
        )

        assert "Wedding" in service.get_closed_projects_names()


class TestAutoFillEmptyMonths:
    """Tests for auto_fill_empty_months method."""

    def test_fills_current_month_from_previous(self, db_session):
        """Verify rules are copied from the latest month with rules to the current month."""
        service = MonthlyBudgetService(db_session)

        # Create rules for January 2026
        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 1, 2026, kind="monthly")
        service.rules.insert("Food", 1500.0, "Food", [ALL_TAGS], 1, 2026, kind="monthly")

        budget_rules = service.get_all_rules()
        result = service.auto_fill_empty_months(2026, 3, budget_rules)

        assert result is not None
        assert "January 2026" in result

        # February and March should both have rules now
        feb_rules = service.get_month_rules(2026, 2)
        mar_rules = service.get_month_rules(2026, 3)
        assert len(feb_rules) == 2
        assert len(mar_rules) == 2
        assert set(feb_rules[NAME].tolist()) == {TOTAL_BUDGET, "Food"}
        assert set(mar_rules[NAME].tolist()) == {TOTAL_BUDGET, "Food"}

    def test_no_rules_anywhere_returns_none(self, db_session):
        """Verify None returned when no monthly rules exist at all."""
        service = MonthlyBudgetService(db_session)
        budget_rules = service.get_all_rules()

        result = service.auto_fill_empty_months(2026, 3, budget_rules)
        assert result is None

    def test_current_month_has_rules_returns_none(self, db_session):
        """Verify no-op when the current month already has rules."""
        service = MonthlyBudgetService(db_session)

        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 3, 2026, kind="monthly")

        budget_rules = service.get_all_rules()
        result = service.auto_fill_empty_months(2026, 3, budget_rules)
        assert result is None

    def test_skips_months_that_already_have_rules(self, db_session):
        """Verify months with existing rules are not overwritten."""
        service = MonthlyBudgetService(db_session)

        # Jan has 2 rules, Feb has 1 custom rule, Mar is empty
        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 1, 2026, kind="monthly")
        service.rules.insert("Food", 1500.0, "Food", [ALL_TAGS], 1, 2026, kind="monthly")
        service.rules.insert(TOTAL_BUDGET, 9000.0, TOTAL_BUDGET, [ALL_TAGS], 2, 2026, kind="monthly")

        budget_rules = service.get_all_rules()
        result = service.auto_fill_empty_months(2026, 3, budget_rules)

        assert result is not None
        # Feb should still have its 1 custom rule, not overwritten
        feb_rules = service.get_month_rules(2026, 2)
        assert len(feb_rules) == 1
        assert feb_rules.iloc[0][AMOUNT] == 9000.0

        # Mar gets 1 rule copied from Feb (the latest month with rules
        # before current_month).
        mar_rules = service.get_month_rules(2026, 3)
        assert len(mar_rules) == 1
        assert mar_rules.iloc[0][AMOUNT] == 9000.0

    def test_year_boundary_fill(self, db_session):
        """Verify filling across year boundary (Dec -> Jan)."""
        service = MonthlyBudgetService(db_session)

        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 11, 2025, kind="monthly")
        service.rules.insert("Food", 1500.0, "Food", [ALL_TAGS], 11, 2025, kind="monthly")

        budget_rules = service.get_all_rules()
        result = service.auto_fill_empty_months(2026, 2, budget_rules)

        assert result is not None
        assert "November 2025" in result

        dec_rules = service.get_month_rules(2025, 12)
        jan_rules = service.get_month_rules(2026, 1)
        feb_rules = service.get_month_rules(2026, 2)
        assert len(dec_rules) == 2
        assert len(jan_rules) == 2
        assert len(feb_rules) == 2

    def test_ignores_future_months(self, db_session):
        """Verify rules in future months are not used as source."""
        service = MonthlyBudgetService(db_session)

        # Only rules in a future month (Dec 2026), none before current (Mar 2026)
        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 12, 2026, kind="monthly")

        budget_rules = service.get_all_rules()
        result = service.auto_fill_empty_months(2026, 3, budget_rules)
        assert result is None

    def test_stale_snapshot_does_not_duplicate_rules(self, db_session):
        """Verify a fill run with a pre-fill snapshot is a no-op, not a re-copy.

        The budget-analysis handlers run concurrently in the threadpool and the
        budget page fires the active month alongside adjacent-month prefetches.
        Each request holds a ``budget_rules`` snapshot read before the fill, so
        the request that loses the race still sees the month as empty in its
        snapshot. Auto-fill must re-read committed state inside its lock and no-op
        rather than copy the source month again and duplicate every rule.
        """
        service = MonthlyBudgetService(db_session)
        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 1, 2026, kind="monthly")
        service.rules.insert("Food", 1500.0, "Food", [ALL_TAGS], 1, 2026, kind="monthly")

        # Snapshot taken before any fill — what a racing request would hold.
        stale_snapshot = service.get_all_rules()

        # Winner of the race fills February and March from January.
        assert service.auto_fill_empty_months(2026, 3, stale_snapshot) is not None

        # Loser re-runs with the SAME stale snapshot (March still looks empty in
        # it), but must no-op because the lock re-reads committed state.
        assert service.auto_fill_empty_months(2026, 3, stale_snapshot) is None

        # Each filled month has exactly one copy, not two.
        assert len(service.get_month_rules(2026, 2)) == 2
        assert len(service.get_month_rules(2026, 3)) == 2

    def test_far_future_gap_fills_only_requested_month(self, db_session):
        """Verify a gap wider than the cap fills the viewed month alone.

        Viewing a mistyped far-future month used to copy the source rules into
        every month in between (hundreds of rows for a typo). Beyond
        ``MAX_AUTO_FILL_GAP_MONTHS`` only the requested month is filled.
        """
        service = MonthlyBudgetService(db_session)
        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 1, 2026, kind="monthly")
        service.rules.insert("Food", 1500.0, "Food", [ALL_TAGS], 1, 2026, kind="monthly")

        result = service.auto_fill_empty_months(2030, 1, service.get_all_rules())

        assert result == "January 2026"
        assert len(service.get_month_rules(2030, 1)) == 2
        # Nothing in between was minted: source + target only.
        assert len(service.get_all_rules()) == 4
        assert service.get_month_rules(2026, 2).empty
        assert service.get_month_rules(2029, 12).empty

    def test_gap_at_cap_still_fills_contiguously(self, db_session):
        """Verify a gap of exactly the cap keeps the contiguous fill behaviour."""
        service = MonthlyBudgetService(db_session)
        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 1, 2026, kind="monthly")

        result = service.auto_fill_empty_months(2027, 1, service.get_all_rules())

        assert result == "January 2026"
        # Feb 2026 .. Jan 2027 = 12 months, each with the one copied rule.
        assert len(service.get_all_rules()) == 13
        assert len(service.get_month_rules(2026, 7)) == 1


class TestUpdateRuleTagConversion:
    """Tests for update_rule tag list-to-string conversion."""

    def test_update_rule_converts_tags_list_to_string(self, db_session, seed_budget_rules):
        """Verify update_rule joins a tags list with semicolons before storage."""
        service = BudgetService(db_session)
        rules = service.get_all_rules()
        food_rule_id = int(rules.loc[rules[NAME] == "Food"].iloc[0][ID])

        service.update_rule(food_rule_id, tags=["Groceries", "Restaurants"])

        raw = service.budget_repository.read_all()
        stored_tags = raw.loc[raw[NAME] == "Food"].iloc[0][TAGS]
        assert stored_tags == "Groceries;Restaurants"


class TestUpdateRuleValidation:
    """update_rule enforces the same rules as create — an edit can't sneak past
    validation by changing one field at a time."""

    def _food_id(self, service) -> int:
        rules = service.get_all_rules()
        return int(rules.loc[rules[NAME] == "Food"].iloc[0][ID])

    def _total_id(self, service) -> int:
        rules = service.get_all_rules()
        return int(rules.loc[rules[NAME] == TOTAL_BUDGET].iloc[0][ID])

    @pytest.mark.parametrize("amount", [0, -50.0])
    def test_update_non_positive_amount_rejected(
        self, db_session, seed_budget_rules, amount
    ):
        """Verify an update to a zero or negative amount is rejected and not applied."""
        service = MonthlyBudgetService(db_session)
        food_id = self._food_id(service)

        with pytest.raises(ValidationException, match="positive"):
            service.update_rule(food_id, amount=amount)

        rules = service.get_all_rules()
        assert rules.loc[rules[ID] == food_id].iloc[0][AMOUNT] == 2000.0

    @pytest.mark.parametrize("name", ["", "   "])
    def test_update_blank_name_rejected(self, db_session, seed_budget_rules, name):
        """Verify an empty or whitespace-only name is rejected on update."""
        service = MonthlyBudgetService(db_session)
        with pytest.raises(ValidationException, match="name"):
            service.update_rule(self._food_id(service), name=name)

    def test_update_duplicate_name_rejected(self, db_session, seed_budget_rules):
        """Verify renaming a rule to a sibling's name in the same month is rejected."""
        service = MonthlyBudgetService(db_session)
        with pytest.raises(ValidationException, match="already exists"):
            service.update_rule(self._food_id(service), name="Transport")

    def test_update_name_is_stripped(self, db_session, seed_budget_rules):
        """Verify surrounding whitespace is stripped from the stored name."""
        service = MonthlyBudgetService(db_session)
        food_id = self._food_id(service)
        service.update_rule(food_id, name="  Food & Drink  ")
        rules = service.get_all_rules()
        assert rules.loc[rules[ID] == food_id].iloc[0][NAME] == "Food & Drink"

    def test_update_category_rule_over_total_cap_rejected(
        self, db_session, seed_budget_rules
    ):
        """Verify raising a category rule past the month's Total Budget is rejected.

        Food 2000 -> 9500 with Transport 500 + Entertainment 300 would put
        the month at 10300 against a 10000 cap.
        """
        service = MonthlyBudgetService(db_session)
        with pytest.raises(ValidationException, match="exceeded"):
            service.update_rule(self._food_id(service), amount=9500.0)

    def test_update_category_rule_within_cap_allowed(
        self, db_session, seed_budget_rules
    ):
        """Verify the cap check subtracts the rule's own old amount first."""
        service = MonthlyBudgetService(db_session)
        food_id = self._food_id(service)
        service.update_rule(food_id, amount=9200.0)  # 9200 + 500 + 300 = 10000
        rules = service.get_all_rules()
        assert rules.loc[rules[ID] == food_id].iloc[0][AMOUNT] == 9200.0

    def test_update_total_budget_below_rules_sum_rejected(
        self, db_session, seed_budget_rules
    ):
        """Verify the Total Budget can't be lowered under the sum of its rules (2800)."""
        service = MonthlyBudgetService(db_session)
        with pytest.raises(ValidationException, match="greater"):
            service.update_rule(self._total_id(service), amount=2000.0)

    @pytest.mark.parametrize(
        "tags", [[], ["Groceries;Restaurants"], [""], ["Groceries", " "]],
        ids=["empty-list", "semicolon", "blank", "mixed-blank"],
    )
    def test_update_malformed_tags_rejected(self, db_session, seed_budget_rules, tags):
        """Verify empty tag lists, blank tags and ';'-containing tags are rejected."""
        service = MonthlyBudgetService(db_session)
        with pytest.raises(ValidationException, match="(?i)tag"):
            service.update_rule(self._food_id(service), tags=tags)

    def test_update_unknown_id_raises_not_found(self, db_session, seed_budget_rules):
        """Verify an unknown id is not-found even with no fields to change."""
        from backend.errors import EntityNotFoundException

        service = MonthlyBudgetService(db_session)
        with pytest.raises(EntityNotFoundException, match="No rule found"):
            service.update_rule(99999)

    def test_update_project_total_with_two_projects_allowed(self, db_session):
        """Verify duplicate-name checks are scoped to the project.

        Every project's cap rule is named ``Total Budget``, so a cross-project
        uniqueness check would make ``update_project`` fail for any user with
        two projects.
        """
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)
        service.create_project("Renovation", 25000.0)

        service.update_project("Renovation", 30000.0)

        rules = service.get_rules_for_project("Renovation")
        total = rules.loc[rules[TAGS].apply(lambda x: x == [ALL_TAGS])]
        assert total.iloc[0][AMOUNT] == 30000.0


class TestDeleteRuleProtectsTotals:
    """A month's or project's Total Budget rule can't be deleted on its own."""

    def test_delete_monthly_total_budget_rule_refused(
        self, db_session, seed_budget_rules
    ):
        """Verify deleting the monthly Total Budget rule is refused and the row stays.

        The views already report it with ``allow_delete=False``; the service
        now enforces the same so a raw DELETE can't orphan the month's rules.
        """
        from backend.errors import ValidationException

        service = BudgetService(db_session)
        rules = service.get_all_rules()
        total_id = int(rules.loc[rules[NAME] == TOTAL_BUDGET].iloc[0][ID])

        with pytest.raises(ValidationException, match="Total Budget"):
            service.delete_rule(total_id)

        assert len(service.get_all_rules()) == 4

    def test_delete_project_total_rule_refused(self, db_session):
        """Verify a project's all_tags total rule is refused, tag rules are not."""
        from backend.errors import ValidationException

        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)
        rules = service.get_rules_for_project("Wedding")
        total_id = int(rules.loc[rules[TAGS].apply(lambda x: x == [ALL_TAGS])].iloc[0][ID])
        venue_id = int(rules.loc[rules[NAME] == "Venue"].iloc[0][ID])

        with pytest.raises(ValidationException, match="Total Budget"):
            service.delete_rule(total_id)
        service.delete_rule(venue_id)

        remaining = service.get_rules_for_project("Wedding")
        assert set(remaining[NAME]) == {TOTAL_BUDGET, "Catering"}

    def test_delete_category_rule_allowed(self, db_session, seed_budget_rules):
        """Verify an ordinary category rule still deletes."""
        service = BudgetService(db_session)
        rules = service.get_all_rules()
        food_id = int(rules.loc[rules[NAME] == "Food"].iloc[0][ID])

        service.delete_rule(food_id)

        assert "Food" not in set(service.get_all_rules()[NAME])


class TestValidateProjectRuleNameUniqueness:
    """Tests for the project-scoped rule name uniqueness check."""

    def test_duplicate_project_rule_name_rejected(self, db_session):
        """Verify validation rejects duplicate names among project rules."""
        service = BudgetService(db_session)
        service.rules.insert(
            name="Venue",
            amount=5000.0,
            category="Wedding",
            tags=["Venue"],
            month=None,
            year=None,
            kind="project",
        )
        rules = service.get_all_rules()

        msg = rule_error(
            rules=rules, kind="project",
            name="Venue",
            category="Wedding",
            tags=["Venue"],
            amount=3000.0,
            year=None,
            month=None,
            id_=None,
        )
        assert msg is not None
        assert "already exists" in msg.lower()

    def test_duplicate_project_rule_name_allowed_for_same_id(self, db_session):
        """Verify updating a project rule with same name passes uniqueness check."""
        service = BudgetService(db_session)
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=50000.0,
            category="Wedding",
            tags=[ALL_TAGS],
            month=None,
            year=None,
            kind="project",
        )
        service.rules.insert(
            name="Venue",
            amount=5000.0,
            category="Wedding",
            tags=["Venue"],
            month=None,
            year=None,
            kind="project",
        )
        rules = service.get_all_rules()
        venue_id = int(
            rules.loc[
                (rules[NAME] == "Venue") & rules[YEAR].isnull()
            ].iloc[0][ID]
        )

        msg = rule_error(
            rules=rules, kind="project",
            name="Venue",
            category="Wedding",
            tags=["Venue"],
            amount=8000.0,
            year=None,
            month=None,
            id_=venue_id,
        )
        assert msg is None

    def test_same_rule_name_allowed_across_projects(self, db_session):
        """Verify a name only has to be unique within its own project."""
        service = BudgetService(db_session)
        service.rules.insert(TOTAL_BUDGET, 50000.0, "Wedding", [ALL_TAGS], None, None, kind="project")
        service.rules.insert(TOTAL_BUDGET, 25000.0, "Renovation", [ALL_TAGS], None, None, kind="project")
        service.rules.insert("Deposit", 500.0, "Wedding", ["Venue"], None, None, kind="project")

        msg = rule_error(
            rules=service.get_all_rules(), kind="project",
            name="Deposit",
            category="Renovation",
            tags=["Materials"],
            amount=300.0,
            year=None,
            month=None,
            id_=None,
        )
        assert msg is None


class TestValidateProjectBudgetHierarchy:
    """Tests for project budget hierarchy validation (total vs tag rules)."""

    def test_project_total_budget_below_tag_rules_sum_rejected(self, db_session):
        """Verify project total budget cannot be set below sum of tag rules."""
        service = BudgetService(db_session)
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=10000.0,
            category="Wedding",
            tags=[ALL_TAGS],
            month=None,
            year=None,
            kind="project",
        )
        service.rules.insert(
            name="Venue",
            amount=5000.0,
            category="Wedding",
            tags=["Venue"],
            month=None,
            year=None,
            kind="project",
        )
        service.rules.insert(
            name="Catering",
            amount=4000.0,
            category="Wedding",
            tags=["Catering"],
            month=None,
            year=None,
            kind="project",
        )
        rules = service.get_all_rules()
        total_id = int(
            rules.loc[
                (rules[NAME] == TOTAL_BUDGET)
                & rules[YEAR].isnull()
                & (rules[CATEGORY] == "Wedding")
            ].iloc[0][ID]
        )

        # Try to set total to 5000, below sum of 9000
        msg = rule_error(
            rules=rules, kind="project",
            name=TOTAL_BUDGET,
            category="Wedding",
            tags=[ALL_TAGS],
            amount=5000.0,
            year=None,
            month=None,
            id_=total_id,
        )
        assert msg is not None
        assert "greater" in msg.lower()

    def test_project_tag_rule_exceeds_total_rejected(self, db_session):
        """Verify project tag rule that would exceed total budget is rejected."""
        service = BudgetService(db_session)
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=10000.0,
            category="Wedding",
            tags=[ALL_TAGS],
            month=None,
            year=None,
            kind="project",
        )
        service.rules.insert(
            name="Venue",
            amount=6000.0,
            category="Wedding",
            tags=["Venue"],
            month=None,
            year=None,
            kind="project",
        )
        rules = service.get_all_rules()
        venue_id = int(
            rules.loc[
                (rules[NAME] == "Venue") & rules[YEAR].isnull()
            ].iloc[0][ID]
        )

        # Try to update Venue to 11000, exceeding total of 10000
        msg = rule_error(
            rules=rules, kind="project",
            name="Venue",
            category="Wedding",
            tags=["Venue"],
            amount=11000.0,
            year=None,
            month=None,
            id_=venue_id,
        )
        assert msg is not None
        assert "exceeded" in msg.lower()


class TestValidateMonthlyBudgetHierarchyAndCap:
    """Tests for monthly budget hierarchy and cap checks."""

    def test_monthly_all_tags_rejected_when_category_has_rules(self, db_session):
        """Verify ALL_TAGS rejected when other rules exist for same monthly category."""
        service = BudgetService(db_session)
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=10000.0,
            category=TOTAL_BUDGET,
            tags=[ALL_TAGS],
            month=8,
            year=2024,
            kind="monthly",
        )
        service.rules.insert(
            name="Food Groceries",
            amount=500.0,
            category="Food",
            tags=["Groceries"],
            month=8,
            year=2024,
            kind="monthly",
        )
        rules = service.get_all_rules()

        msg = rule_error(
            rules=rules, kind="monthly",
            name="Food All",
            category="Food",
            tags=[ALL_TAGS],
            amount=1000.0,
            year=2024,
            month=8,
            id_=None,
        )
        assert msg is not None
        assert ALL_TAGS in msg

    def test_amounts_that_add_up_to_the_cap_fit_under_it(self, db_session):
        """0.1 and 0.2 fill a cap of 0.3, though as floats they come to a hair more."""
        service = BudgetService(db_session)
        service.rules.create(
            "monthly", TOTAL_BUDGET, 0.3, TOTAL_BUDGET, [ALL_TAGS], year=2024, month=8
        )
        service.rules.create("monthly", "A", 0.1, "Food", ["Groceries"], year=2024, month=8)

        service.rules.create("monthly", "B", 0.2, "Transport", ["Gas"], year=2024, month=8)

        assert len(service.get_all_rules()) == 3

    def test_monthly_all_tags_allowed_when_updating_self(self, db_session):
        """Verify ALL_TAGS rule can update itself without triggering the mixing check."""
        service = BudgetService(db_session)
        service.rules.insert(
            name=TOTAL_BUDGET,
            amount=10000.0,
            category=TOTAL_BUDGET,
            tags=[ALL_TAGS],
            month=8,
            year=2024,
            kind="monthly",
        )
        service.rules.insert(
            name="Food All",
            amount=500.0,
            category="Food",
            tags=[ALL_TAGS],
            month=8,
            year=2024,
            kind="monthly",
        )
        rules = service.get_all_rules()
        food_id = int(
            rules.loc[
                (rules[NAME] == "Food All")
                & (rules[YEAR] == 2024)
                & (rules[MONTH] == 8)
            ].iloc[0][ID]
        )

        # Updating existing ALL_TAGS rule should pass (only that rule for Food)
        msg = rule_error(
            rules=rules, kind="monthly",
            name="Food All",
            category="Food",
            tags=[ALL_TAGS],
            amount=800.0,
            year=2024,
            month=8,
            id_=food_id,
        )
        assert msg is None


class TestMonthlyAnalysisTotalBudgetRows:
    """The analysis response lists each pool row once, under its own rule."""

    @staticmethod
    def _rules(service: MonthlyBudgetService, *, with_food: bool = True) -> None:
        """Insert a January 2024 Total Budget, and a Food rule unless told not to."""
        service.rules.insert(
            name=TOTAL_BUDGET, amount=10000.0, category=TOTAL_BUDGET,
            tags=[ALL_TAGS], month=1, year=2024, kind="monthly",
        )
        if with_food:
            service.rules.insert(
                name="Food", amount=2000.0, category="Food",
                tags=[ALL_TAGS], month=1, year=2024, kind="monthly",
            )

    def test_total_budget_data_is_empty_when_other_rules_list_the_pool(
        self, db_session, seed_base_transactions, seed_untagged_transactions
    ):
        """Total Budget sends no rows; the other entries hold every pool row once."""
        service = MonthlyBudgetService(db_session)
        self._rules(service)
        full = service.get_monthly_budget_view(2024, 1)
        pool = {(r["source"], r["unique_id"]) for r in full[0]["data"]}

        analysis = service.get_monthly_analysis(2024, 1)

        total = next(e for e in analysis["rules"] if e["rule"][NAME] == TOTAL_BUDGET)
        assert total["data"] == []
        assert total["current_amount"] == full[0]["current_amount"]
        listed = [
            (r["source"], r["unique_id"])
            for e in analysis["rules"]
            if e is not total
            for r in e["data"]
        ]
        assert len(listed) == len(set(listed))
        assert set(listed) == pool

    def test_total_only_month_keeps_its_rows(self, db_session, seed_untagged_transactions):
        """With nothing else to list them, the Total Budget keeps the pool's rows."""
        service = MonthlyBudgetService(db_session)
        self._rules(service, with_food=False)

        analysis = service.get_monthly_analysis(2024, 1)

        assert len(analysis["rules"]) == 1
        assert len(analysis["rules"][0]["data"]) == 3

    def test_uncategorized_fields_count_the_pool_rows_without_a_category(
        self, db_session, seed_base_transactions, seed_untagged_transactions
    ):
        """Count and gross absolute sum of the month's uncategorized pool rows."""
        service = MonthlyBudgetService(db_session)
        self._rules(service)
        pool = service.get_monthly_budget_view(2024, 1)[0]["data"]
        expected = [r for r in pool if pd.isna(r.get("category")) or not r.get("category")]

        analysis = service.get_monthly_analysis(2024, 1)

        assert analysis["uncategorized_count"] == len(expected) >= 3
        assert analysis["uncategorized_amount"] == pytest.approx(
            sum(abs(r["amount"]) for r in expected)
        )

    def test_uncategorized_fields_are_zero_without_a_total_budget(
        self, db_session, seed_untagged_transactions
    ):
        """A month with no rules reports nothing uncategorized, as before."""
        analysis = MonthlyBudgetService(db_session).get_monthly_analysis(2024, 1)

        assert analysis["uncategorized_count"] == 0
        assert analysis["uncategorized_amount"] == 0.0


class TestGetMonthlyAnalysisAutoFill:
    """Tests for the auto-fill of empty months on get_monthly_analysis."""

    def test_monthly_analysis_auto_fills_current_month(
        self, db_session, seed_base_transactions
    ):
        """Verify get_monthly_analysis auto-fills the current calendar month."""
        from datetime import date as date_cls
        from unittest.mock import patch

        service = MonthlyBudgetService(db_session)

        # Create rules for a past month
        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 2, 2026, kind="monthly")
        service.rules.insert("Food", 1500.0, "Food", [ALL_TAGS], 2, 2026, kind="monthly")

        # Patch date.today() to return March 2026 (the current month for the test)
        fake_today = date_cls(2026, 3, 15)
        with patch("backend.services.budget.monthly.date") as mock_date:
            mock_date.today.return_value = fake_today
            mock_date.side_effect = lambda *args, **kw: date_cls(*args, **kw)

            analysis = service.get_monthly_analysis(2026, 3)

        assert analysis["copied_from"] == "February 2026"
        # The view now reflects the two copied rules (no Other Expenses: the
        # only seeded spend is in 2024).
        assert {e["rule"][NAME] for e in analysis["rules"]} == {TOTAL_BUDGET, "Food"}
        assert len(service.get_month_rules(2026, 3)) == 2

    def test_monthly_analysis_auto_fills_future_month(
        self, db_session, seed_base_transactions
    ):
        """Verify a future month is filled contiguously from the prior rules."""
        from datetime import date as date_cls
        from unittest.mock import patch

        service = MonthlyBudgetService(db_session)
        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 2, 2026, kind="monthly")
        service.rules.insert("Food", 1500.0, "Food", [ALL_TAGS], 2, 2026, kind="monthly")

        fake_today = date_cls(2026, 3, 15)
        with patch("backend.services.budget.monthly.date") as mock_date:
            mock_date.today.return_value = fake_today
            mock_date.side_effect = lambda *args, **kw: date_cls(*args, **kw)
            # A month later than "today" should still auto-fill from prior rules.
            analysis = service.get_monthly_analysis(2026, 5)

        assert analysis["copied_from"] == "February 2026"
        assert len(analysis["rules"]) == 2
        # Every month between the source and the target was filled too.
        for month in (3, 4, 5):
            assert len(service.get_month_rules(2026, month)) == 2

    def test_monthly_analysis_does_not_fill_past_month(
        self, db_session, seed_base_transactions
    ):
        """Verify get_monthly_analysis leaves empty past months untouched."""
        from datetime import date as date_cls
        from unittest.mock import patch

        service = MonthlyBudgetService(db_session)
        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 2, 2026, kind="monthly")

        fake_today = date_cls(2026, 3, 15)
        with patch("backend.services.budget.monthly.date") as mock_date:
            mock_date.today.return_value = fake_today
            mock_date.side_effect = lambda *args, **kw: date_cls(*args, **kw)
            # January 2026 is before today and has no rules — must stay empty.
            analysis = service.get_monthly_analysis(2026, 1)

        assert analysis["copied_from"] is None


class TestGetFilteredExpensesDateConversion:
    """Tests for get_filtered_expenses date conversion."""

    def test_expense_dates_are_converted_to_datetime(self, db_session, seed_base_transactions):
        """Verify get_filtered_expenses returns dates as pandas Timestamps."""
        service = MonthlyBudgetService(db_session)
        expenses = service.get_filtered_expenses()

        assert not expenses.empty
        date_col = TransactionsTableFields.DATE.value
        assert pd.api.types.is_datetime64_any_dtype(expenses[date_col])


class TestGetMonthlyBudgetViewNoRulesExit:
    """Tests for the no-rules early exit in get_monthly_budget_view."""

    def test_returns_none_when_no_rules_for_month(self, db_session, seed_base_transactions):
        """Verify get_monthly_budget_view returns None when no rules exist for the month."""
        service = MonthlyBudgetService(db_session)

        # No budget rules created for February 2024
        result = service.get_monthly_budget_view(2024, 2)
        assert result is None

    def test_refund_nets_against_spend_in_same_rule(self, db_session):
        """Verify a positive refund row reduces the rule's spend (-100 + 30 -> 70).

        Amounts are signed (negative = expense, positive = refund), so a
        refund tagged like its purchase nets against it rather than being
        dropped as income.
        """
        from backend.models.transaction import BankTransaction

        for suffix, amount in (("buy", -100.0), ("refund", 30.0)):
            db_session.add(
                BankTransaction(
                    id=f"net-{suffix}", date="2026-03-10", provider="p",
                    account_name="a", description=suffix, amount=amount,
                    category="Food", tag="Groceries", source="bank_transactions",
                    type="normal", status="completed",
                )
            )
        db_session.commit()
        service = MonthlyBudgetService(db_session)
        service.rules.insert(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 3, 2026, kind="monthly")
        service.rules.insert("Food", 500.0, "Food", ["Groceries"], 3, 2026, kind="monthly")

        view = service.get_monthly_budget_view(2026, 3)
        by_name = {e["rule"][NAME]: e for e in view}
        assert by_name["Food"]["current_amount"] == 70.0
        assert by_name[TOTAL_BUDGET]["current_amount"] == 70.0


class TestGetMonthlyProjectTransactions:
    """Tests for get_monthly_project_transactions."""

    def test_returns_transactions_when_projects_exist(
        self, db_session, seed_base_transactions, seed_project_transactions
    ):
        """Verify project transactions returned when project rules and matching data exist."""
        service = MonthlyBudgetService(db_session)

        result = service.get_monthly_project_transactions(2024, 1)
        assert result is not None
        # January 2024 has wedding (cc_wedding_1) and renovation (cc_reno_1) project txns
        assert len(result) == 2


class TestGetMonthlyProjectSpendingSummary:
    """Tests for project spending summary construction."""

    def test_project_spending_summary_groups_by_category(
        self, db_session, seed_base_transactions, seed_project_transactions
    ):
        """Verify project spending summary groups transactions by project category."""
        service = MonthlyBudgetService(db_session)

        summary = service.get_monthly_project_spending_summary(2024, 2)

        assert "projects" in summary
        assert len(summary["projects"]) > 0
        assert "total_spent" in summary

        # February 2024 has wedding (cc_wedding_2, bank_wedding_1) and
        # renovation (bank_reno_1, cc_reno_2) transactions
        project_names = [p["category"] for p in summary["projects"]]
        assert "Wedding" in project_names
        assert "Renovation" in project_names

        wedding = next(p for p in summary["projects"] if p["category"] == "Wedding")
        # cc_wedding_2(-800) + bank_wedding_1(-15000) = 15800 spent
        assert wedding["spent"] == 15800.0

    def test_project_spending_summary_empty_when_no_projects(
        self, db_session, seed_base_transactions
    ):
        """Verify empty projects list returned when no project budget rules exist."""
        service = MonthlyBudgetService(db_session)

        summary = service.get_monthly_project_spending_summary(2024, 1)
        assert summary == {"projects": []}

    def test_project_spending_summary_empty_db(self, db_session):
        """Verify empty database returns empty projects without raising KeyError."""
        service = MonthlyBudgetService(db_session)

        summary = service.get_monthly_project_spending_summary(2024, 1)
        assert summary == {"projects": []}


class TestGetProjectBudgetViewConstruction:
    """Tests for project budget rule view construction."""

    def test_project_view_constructs_tag_rule_entries(self, db_session):
        """Verify project budget view includes per-tag rule entries with correct amounts."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        # Create test transactions matching the project
        test_transactions = pd.DataFrame(
            [
                {
                    TransactionsTableFields.DATE.value: pd.Timestamp("2024-01-15"),
                    TransactionsTableFields.CATEGORY.value: "Wedding",
                    TransactionsTableFields.TAG.value: "Venue",
                    TransactionsTableFields.AMOUNT.value: -5000.0,
                    TransactionsTableFields.UNIQUE_ID.value: "tx_w1",
                    "type": "normal",
                },
                {
                    TransactionsTableFields.DATE.value: pd.Timestamp("2024-02-10"),
                    TransactionsTableFields.CATEGORY.value: "Wedding",
                    TransactionsTableFields.TAG.value: "Catering",
                    TransactionsTableFields.AMOUNT.value: -3000.0,
                    TransactionsTableFields.UNIQUE_ID.value: "tx_w2",
                    "type": "normal",
                },
            ]
        )
        service.transactions_service.get_data_for_analysis = (
            lambda include_split_parents=False: test_transactions
        )

        view = service.get_project_budget_view("Wedding")

        assert view["total_spent"] == 8000.0
        assert view["name"] == "Wedding"

        rules_view = view["rules"]
        # Should have Total Budget + Venue + Catering
        rule_names = [r["rule"][NAME] for r in rules_view]
        assert TOTAL_BUDGET in rule_names

        venue_entry = next(r for r in rules_view if r["rule"][NAME] == "Venue")
        assert venue_entry["current_amount"] == 5000.0
        assert venue_entry["allow_edit"] is True
        assert venue_entry["allow_delete"] is True

        catering_entry = next(r for r in rules_view if r["rule"][NAME] == "Catering")
        assert catering_entry["current_amount"] == 3000.0

    def test_project_view_without_type_column(self, db_session):
        """Verify project budget view handles DataFrames missing the type column."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        # Transactions without a 'type' column (no split-parent filtering possible)
        test_transactions = pd.DataFrame(
            [
                {
                    TransactionsTableFields.DATE.value: pd.Timestamp("2024-01-15"),
                    TransactionsTableFields.CATEGORY.value: "Wedding",
                    TransactionsTableFields.TAG.value: "Venue",
                    TransactionsTableFields.AMOUNT.value: -2000.0,
                    TransactionsTableFields.UNIQUE_ID.value: "tx_notype",
                },
            ]
        )
        service.transactions_service.get_data_for_analysis = (
            lambda include_split_parents=False: test_transactions
        )

        view = service.get_project_budget_view("Wedding")
        assert view["total_spent"] == 2000.0

    def test_project_view_auto_creates_rules_for_unmatched_tags(self, db_session):
        """Verify project view auto-creates rules for tags without existing rules."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)

        # Transaction with a tag not matching any existing rule
        test_transactions = pd.DataFrame(
            [
                {
                    TransactionsTableFields.DATE.value: pd.Timestamp("2024-01-20"),
                    TransactionsTableFields.CATEGORY.value: "Wedding",
                    TransactionsTableFields.TAG.value: "Photography",
                    TransactionsTableFields.AMOUNT.value: -1500.0,
                    TransactionsTableFields.UNIQUE_ID.value: "tx_photo",
                    "type": "normal",
                },
            ]
        )
        service.transactions_service.get_data_for_analysis = (
            lambda include_split_parents=False: test_transactions
        )

        view = service.get_project_budget_view("Wedding")

        # "Photography" rule should be auto-created
        photo_entry = next(
            (r for r in view["rules"] if r["rule"][NAME] == "Photography"), None
        )
        assert photo_entry is not None
        assert photo_entry["current_amount"] == 1500.0
        assert photo_entry["rule"][TAGS] == ["Photography"]


class TestPeriodTypeDiscriminator:
    """Monthly/yearly services filter by period_type, not year/month nulls."""

    def test_monthly_filters_on_period_type(self, db_session):
        """get_all_rules keys on period_type == 'monthly'."""
        svc = MonthlyBudgetService(db_session)
        svc.rules.insert("M", 10.0, "Food", ["Groceries"], month=5, year=2026, kind="monthly")
        # A yearly-typed row written directly must be excluded.
        svc.budget_repository.add("Y", 20.0, "Travel", "Hotels", None, 2026, period_type="yearly")
        names = list(svc.get_all_rules()["name"])
        assert names == ["M"]

    def test_yearly_filters_on_period_type(self, db_session):
        """get_all_rules keys on period_type == 'yearly'."""
        svc = YearlyBudgetService(db_session)
        svc.rules.insert("Y", 20.0, "Travel", ["Hotels"], month=None, year=2026, kind="yearly")
        # A monthly-typed row written directly must be excluded.
        svc.budget_repository.add("M", 10.0, "Food", "Groceries", 5, 2026, period_type="monthly")
        names = list(svc.get_all_rules()["name"])
        assert names == ["Y"]


class TestMonthlyYearlyIntegration:
    """Yearly-managed spend is excluded from the monthly view and mutually blocked."""

    def _seed(self, db_session, date, category, tag, amount):
        """Seed one bank transaction with the real ORM field shape."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id=f"tx_{date}_{tag}",
                date=date,
                provider="p",
                account_name="a",
                description="x",
                amount=amount,
                category=category,
                tag=tag,
                source="bank_transactions",
                type="normal",
                status="completed",
            )
        )
        db_session.commit()

    def test_yearly_claimed_tag_absent_from_monthly_other_expenses(self, db_session):
        """A vacation tag under a yearly rule does not appear in monthly Other Expenses."""
        YearlyBudgetService(db_session).create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)
        MonthlyBudgetService(db_session).create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 3, 2026)
        # A per-category rule that matches nothing seeded, so the "Other Expenses"
        # remainder bucket is populated (it only appears when at least one
        # non-Total-Budget rule exists for the month).
        MonthlyBudgetService(db_session).create_rule("Placeholder", 100.0, "Transport", ["Gas"], 3, 2026)
        self._seed(db_session, "2026-03-10", "Travel", "Hotels", -3000.0)
        self._seed(db_session, "2026-03-11", "Food", "Groceries", -500.0)

        view = MonthlyBudgetService(db_session).get_monthly_budget_view(2026, 3)
        other = next((e for e in view if e["rule"]["category"] == "Other Expenses"), None)
        # Only the 500 groceries remains; the 3000 hotels is yearly-managed.
        assert other is not None and other["current_amount"] == 500.0

    def test_yearly_claimed_tag_excluded_from_total_budget(self, db_session):
        """Yearly-managed spend also drops out of the monthly Total Budget figure."""
        YearlyBudgetService(db_session).create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)
        MonthlyBudgetService(db_session).create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 3, 2026)
        self._seed(db_session, "2026-03-10", "Travel", "Hotels", -3000.0)
        self._seed(db_session, "2026-03-11", "Food", "Groceries", -500.0)

        view = MonthlyBudgetService(db_session).get_monthly_budget_view(2026, 3)
        total = next((e for e in view if e["rule"]["category"] == "Total Budget"), None)
        assert total is not None and total["current_amount"] == 500.0

    def test_monthly_view_unaffected_without_yearly_rules(self, db_session):
        """No-op guarantee: with zero yearly rules the monthly view is unchanged."""
        MonthlyBudgetService(db_session).create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 3, 2026)
        MonthlyBudgetService(db_session).create_rule("Placeholder", 100.0, "Transport", ["Gas"], 3, 2026)
        self._seed(db_session, "2026-03-10", "Travel", "Hotels", -3000.0)
        self._seed(db_session, "2026-03-11", "Food", "Groceries", -500.0)

        view = MonthlyBudgetService(db_session).get_monthly_budget_view(2026, 3)
        other = next((e for e in view if e["rule"]["category"] == "Other Expenses"), None)
        assert other is not None and other["current_amount"] == 3500.0

    def test_monthly_create_conflict_with_yearly_raises(self, db_session):
        """A monthly rule reusing a yearly tag for the same year is rejected."""
        YearlyBudgetService(db_session).create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)
        MonthlyBudgetService(db_session).create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 3, 2026)
        with pytest.raises(ValidationException, match="yearly budget"):
            MonthlyBudgetService(db_session).create_rule("Hotels M", 1000.0, "Travel", ["Hotels"], 3, 2026)

    def test_monthly_create_total_budget_bypasses_yearly_check(self, db_session):
        """The Total Budget category is exempt from the yearly-conflict check."""
        YearlyBudgetService(db_session).create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)
        # Must not raise even though "all_tags" would otherwise "conflict" with everything.
        service = MonthlyBudgetService(db_session)
        service.create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 3, 2026)

        # The rule was actually created, not silently skipped.
        rules = service.get_month_rules(2026, 3)
        total_rule = rules.loc[rules[NAME] == "Total Budget"]
        assert len(total_rule) == 1
        assert total_rule.iloc[0][AMOUNT] == 9999.0

    def test_copy_last_month_rules_skips_yearly_conflicting_tag(self, db_session):
        """copy_last_month_rules drops tags claimed by a yearly rule for the target year.

        The source rule lives in Dec 2025 (year 2025) so it never conflicted
        with the year-2026 yearly rule at creation time; the conflict only
        surfaces once it's copied forward into 2026.
        """
        service = MonthlyBudgetService(db_session)
        service.rules.insert("Travel M", 1000.0, "Travel", ["Hotels", "Flights"], month=12, year=2025, kind="monthly")
        YearlyBudgetService(db_session).create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)

        all_rules = service.get_all_rules()
        message = service.copy_last_month_rules(2026, 1, all_rules)

        assert message == "Copied 1 rules from 2025-12"
        jan_rules = service.get_month_rules(2026, 1)
        travel_rule = jan_rules.loc[jan_rules[NAME] == "Travel M"].iloc[0]
        assert travel_rule[TAGS] == ["Flights"]
        assert service._last_copy_skipped == ["Hotels"]

    def test_copy_last_month_rules_skips_whole_rule_when_all_tags_conflict(self, db_session):
        """If every copied tag conflicts, the rule is skipped entirely (not created
        empty) and the message reports the rules actually created, not the
        source month's count."""
        service = MonthlyBudgetService(db_session)
        service.rules.insert("Travel M", 1000.0, "Travel", ["Hotels"], month=12, year=2025, kind="monthly")
        YearlyBudgetService(db_session).create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)

        all_rules = service.get_all_rules()
        message = service.copy_last_month_rules(2026, 1, all_rules)

        assert message == "Copied 0 rules from 2025-12"
        jan_rules = service.get_month_rules(2026, 1)
        assert "Travel M" not in list(jan_rules[NAME])
        assert service._last_copy_skipped == ["Hotels"]

    def test_auto_fill_skips_yearly_conflicting_tag_and_reports_it(self, db_session):
        """auto_fill_empty_months strips yearly-conflicting tags and records the skip."""
        service = MonthlyBudgetService(db_session)
        service.rules.insert("Travel M", 1000.0, "Travel", ["Hotels", "Flights"], month=12, year=2025, kind="monthly")
        YearlyBudgetService(db_session).create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)

        all_rules = service.get_all_rules()
        # Source is Dec 2025; current month Jan 2026 is a single-month gap so
        # only one fill iteration runs (avoids double-counting the skip).
        result = service.auto_fill_empty_months(2026, 1, all_rules)

        assert result is not None
        jan_rules = service.get_month_rules(2026, 1)
        travel_rule = jan_rules.loc[jan_rules[NAME] == "Travel M"].iloc[0]
        assert travel_rule[TAGS] == ["Flights"]
        assert service._auto_fill_skipped == ["Hotels"]

    def test_get_monthly_analysis_reports_skipped_yearly_conflicts(self, db_session):
        """get_monthly_analysis surfaces skipped_yearly_conflicts from auto-fill."""
        from datetime import date as date_cls
        from unittest.mock import patch

        service = MonthlyBudgetService(db_session)
        service.rules.insert("Travel M", 1000.0, "Travel", ["Hotels", "Flights"], month=12, year=2025, kind="monthly")
        YearlyBudgetService(db_session).create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)

        fake_today = date_cls(2026, 1, 15)
        with patch("backend.services.budget.monthly.date") as mock_date:
            mock_date.today.return_value = fake_today
            mock_date.side_effect = lambda *args, **kw: date_cls(*args, **kw)
            analysis = service.get_monthly_analysis(2026, 1)

        assert analysis["skipped_yearly_conflicts"] == ["Hotels"]

    def test_get_monthly_analysis_skipped_yearly_conflicts_empty_by_default(
        self, db_session, seed_base_transactions
    ):
        """Existing behavior: no yearly rules means an empty skip list, not a missing key."""
        service = MonthlyBudgetService(db_session)
        service.rules.insert(
            name=TOTAL_BUDGET, amount=10000.0, category=TOTAL_BUDGET,
            tags=[ALL_TAGS], month=1, year=2024,
            kind="monthly",
        )
        analysis = service.get_monthly_analysis(2024, 1)
        assert analysis["skipped_yearly_conflicts"] == []


class TestMonthlyUpdateRuleYearlyConflict:
    """MonthlyBudgetService.update_rule blocks EDITs that claim a yearly-owned tag.

    Mirrors the CREATE-time guard in ``create_rule`` — mutual exclusion must be
    enforced on both create and edit, in both directions.
    """

    def test_edit_adding_yearly_conflicting_tag_raises(self, db_session):
        """Adding a tag already claimed by a yearly rule for the same year is rejected."""
        YearlyBudgetService(db_session).create_rule(
            "Vacations", 20000.0, "Travel", ["Hotels"], 2026
        )
        service = MonthlyBudgetService(db_session)
        service.create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026)
        service.create_rule("Travel M", 500.0, "Travel", ["Car rental"], 5, 2026)

        travel_rule_id = int(
            service.get_month_rules(2026, 5).set_index(NAME).loc["Travel M", ID]
        )
        with pytest.raises(ValidationException, match="Hotels"):
            service.update_rule(travel_rule_id, tags=["Car rental", "Hotels"])

        # Rule is untouched — the failed edit didn't partially apply.
        unchanged = service.get_month_rules(2026, 5)
        travel_rule = unchanged.loc[unchanged[NAME] == "Travel M"].iloc[0]
        assert travel_rule[TAGS] == ["Car rental"]

    def test_edit_excludes_self_from_conflict_check(self, db_session):
        """Editing a monthly rule's own already-owned tag does not self-conflict."""
        service = MonthlyBudgetService(db_session)
        service.create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026)
        service.create_rule("Travel M", 500.0, "Travel", ["Car rental"], 5, 2026)
        travel_rule_id = int(
            service.get_month_rules(2026, 5).set_index(NAME).loc["Travel M", ID]
        )
        # Renaming/re-amounting the same rule (tags unchanged) must not raise.
        service.update_rule(travel_rule_id, amount=750.0, tags=["Car rental"])
        updated = service.get_month_rules(2026, 5)
        travel_rule = updated.loc[updated[NAME] == "Travel M"].iloc[0]
        assert travel_rule[AMOUNT] == 750.0

    def test_edit_total_budget_category_bypasses_check(self, db_session):
        """The Total Budget category is exempt from the yearly-conflict guard on edit."""
        YearlyBudgetService(db_session).create_rule(
            "Vacations", 20000.0, "Travel", ["Hotels"], 2026
        )
        service = MonthlyBudgetService(db_session)
        service.create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026)
        total_rule_id = int(
            service.get_month_rules(2026, 5).set_index(NAME).loc["Total Budget", ID]
        )
        # Must not raise even though "all_tags" would otherwise "conflict" with everything.
        service.update_rule(total_rule_id, amount=12000.0)

        # The edit actually applied.
        updated = service.get_month_rules(2026, 5)
        total_rule = updated.loc[updated[NAME] == "Total Budget"].iloc[0]
        assert total_rule[AMOUNT] == 12000.0

    def test_edit_project_rule_is_noop_for_guard(self, db_session):
        """Project rules (year is None) skip the yearly-conflict guard entirely.

        The PUT /budget/rules/{id} route is shared between monthly and project
        rules, so ``MonthlyBudgetService.update_rule`` may be invoked with a
        project rule's id. It must fall through to a plain delegate.
        """
        project_service = ProjectBudgetService(db_session)
        project_service.create_project("Wedding", 10000.0)
        rules = project_service.get_all_rules()
        total_rule_id = int(
            rules.loc[rules[TAGS].apply(lambda x: x == [ALL_TAGS])].iloc[0][ID]
        )
        # Must not raise (no year -> guard short-circuits) and must still update,
        # even though the service used is MonthlyBudgetService (the route's choice).
        MonthlyBudgetService(db_session).update_rule(total_rule_id, amount=15000.0)
        updated = project_service.get_all_rules()
        updated_rule = updated.loc[updated[ID] == total_rule_id].iloc[0]
        assert updated_rule[AMOUNT] == 15000.0

    def test_edit_without_touching_tags_or_category_unaffected(self, db_session):
        """Editing only the amount/name (tags/category untouched) is unaffected by the guard."""
        YearlyBudgetService(db_session).create_rule(
            "Vacations", 20000.0, "Travel", ["Hotels"], 2026
        )
        service = MonthlyBudgetService(db_session)
        service.create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026)
        service.create_rule("Travel M", 500.0, "Travel", ["Car rental"], 5, 2026)
        travel_rule_id = int(
            service.get_month_rules(2026, 5).set_index(NAME).loc["Travel M", ID]
        )
        service.update_rule(travel_rule_id, name="Travel M2", amount=600.0)
        updated = service.get_month_rules(2026, 5)
        travel_rule = updated.loc[updated[NAME] == "Travel M2"].iloc[0]
        assert travel_rule[AMOUNT] == 600.0


class TestMonthlySkippedYearlyConflictsDedup:
    """skipped_yearly_conflicts must not repeat a tag skipped across multiple months."""

    def test_auto_fill_skip_deduped_across_gap_months(self, db_session):
        """A tag stripped in two separate auto-filled months appears only once."""
        from datetime import date as date_cls
        from unittest.mock import patch

        YearlyBudgetService(db_session).create_rule(
            "Vacations", 20000.0, "Travel", ["Hotels"], 2026
        )
        service = MonthlyBudgetService(db_session)
        service.rules.insert("Travel M", 1000.0, "Travel", ["Hotels"], month=8, year=2026, kind="monthly")

        fake_today = date_cls(2026, 10, 15)
        with patch("backend.services.budget.monthly.date") as mock_date:
            mock_date.today.return_value = fake_today
            mock_date.side_effect = lambda *args, **kw: date_cls(*args, **kw)
            # Gap fills Sept and Oct 2026 — "Hotels" conflicts with the 2026
            # yearly rule in both fill iterations.
            analysis = service.get_monthly_analysis(2026, 10)

        assert analysis["skipped_yearly_conflicts"] == ["Hotels"]


class TestProjectCategoryExclusion:
    """A project can't claim a category already used by monthly/yearly budgets."""

    def test_create_project_on_budget_used_category_raises(self, db_session):
        """Creating a project on a category with a monthly rule is rejected."""
        MonthlyBudgetService(db_session).create_rule(
            "Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026
        )
        MonthlyBudgetService(db_session).create_rule(
            "Food M", 500.0, "Food", ["Groceries"], 5, 2026
        )
        with pytest.raises(ValidationException, match="Food"):
            ProjectBudgetService(db_session).create_project("Food", 5000.0)

    def test_available_categories_excludes_budget_used(self, db_session):
        """The new-project picker hides categories that have monthly/yearly rules."""
        MonthlyBudgetService(db_session).create_rule(
            "Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026
        )
        MonthlyBudgetService(db_session).create_rule(
            "Food M", 500.0, "Food", ["Groceries"], 5, 2026
        )
        YearlyBudgetService(db_session).create_rule(
            "Transport Y", 20000.0, "Transport", ["Gas"], 2026
        )
        available = ProjectBudgetService(db_session).get_available_categories_for_new_project()
        assert "Food" not in available and "Transport" not in available

    def _make_project(self, db_session, category):
        """Seed a project owning a category (bypasses the config-tag loop)."""
        ProjectBudgetService(db_session).budget_repository.add(
            "Total Budget", 5000.0, category, "all_tags", None, None, period_type="project")

    def test_monthly_create_on_project_category_raises(self, db_session):
        """A monthly rule on a project-owned category is rejected."""
        self._make_project(db_session, "Renovation")
        MonthlyBudgetService(db_session).create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026)
        with pytest.raises(ValidationException, match="project"):
            MonthlyBudgetService(db_session).create_rule("Reno M", 500.0, "Renovation", ["Materials"], 5, 2026)

    def test_monthly_edit_into_project_category_raises(self, db_session):
        """Editing a monthly rule to a project-owned category is rejected."""
        svc = MonthlyBudgetService(db_session)
        svc.create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026)
        svc.create_rule("Food M", 500.0, "Food", ["Groceries"], 5, 2026)
        self._make_project(db_session, "Renovation")
        rules = svc.get_all_rules()
        rid = int(rules.loc[rules[NAME] == "Food M"].iloc[0][ID])
        with pytest.raises(ValidationException, match="project"):
            svc.update_rule(rid, category="Renovation", tags=["Materials"])

    def test_shared_put_route_blocks_project_edit_into_budget_used_category(self, db_session):
        """The shared PUT /budget/rules/{id} route (MonthlyBudgetService.update_rule)
        must reject changing a PROJECT rule's category to one already claimed by a
        monthly/yearly budget — not just the reverse (monthly-into-project) direction.

        Project rules store ``year = NaN``, so without an explicit guard for the
        NaN-year branch this edit falls straight through to the base update and
        creates the exact category-name-used-for-two-purposes-at-once,
        overlap the feature exists to forbid.
        """
        self._make_project(db_session, "Renovation")
        MonthlyBudgetService(db_session).create_rule(
            "Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026
        )
        MonthlyBudgetService(db_session).create_rule(
            "Food M", 500.0, "Food", ["Groceries"], 5, 2026
        )
        project_rules = ProjectBudgetService(db_session).get_all_rules()
        project_rule_id = int(
            project_rules.loc[project_rules[CATEGORY] == "Renovation"].iloc[0][ID]
        )

        with pytest.raises(ValidationException, match="Food"):
            MonthlyBudgetService(db_session).update_rule(
                project_rule_id, category="Food", tags=["Materials"]
            )

        # No overlap was created — the project rule's category is unchanged.
        unchanged = ProjectBudgetService(db_session).get_all_rules()
        unchanged_rule = unchanged.loc[unchanged[ID] == project_rule_id].iloc[0]
        assert unchanged_rule[CATEGORY] == "Renovation"


class TestIgnoreCategoryExcludedFromBudget:
    """The Ignore category marks internal transfers — it must not consume budget."""

    def _seed(self, db_session, suffix, category, amount):
        """Seed one bank transaction in March 2026."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id=f"ignore-{suffix}", date="2026-03-10", provider="p",
                account_name="a", description=f"d{suffix}", amount=amount,
                category=category, tag=None, source="bank_transactions",
                type="normal", status="completed",
            )
        )
        db_session.commit()

    def test_ignore_absent_from_filtered_expenses(self, db_session):
        """An internal transfer categorized Ignore is not an expense row."""
        self._seed(db_session, "food", "Food", -300.0)
        self._seed(db_session, "transfer", "Ignore", -20000.0)

        categories = set(BudgetService(db_session).get_filtered_expenses()["category"])
        assert "Ignore" not in categories
        assert "Food" in categories

    def test_ignore_does_not_consume_total_budget(self, db_session):
        """Ignore spend does not count against the monthly Total Budget."""
        MonthlyBudgetService(db_session).create_rule(
            "Total Budget", 5000.0, TOTAL_BUDGET, [ALL_TAGS], 3, 2026
        )
        self._seed(db_session, "food", "Food", -300.0)
        self._seed(db_session, "transfer", "Ignore", -20000.0)

        view = MonthlyBudgetService(db_session).get_monthly_budget_view(2026, 3)
        total = next(e for e in view if e["rule"][CATEGORY] == TOTAL_BUDGET)
        assert total["current_amount"] == 300.0


class TestPendingRefundOnSplitSlice:
    """A refund marked on one slice must drop only that slice from spend."""

    def test_pending_split_slice_is_excluded(self, db_session):
        """Marking a slice as awaiting refund removes it from filtered expenses.

        Split children reach analysis through the repository, which sets
        ``split_id``; the service then blanket-assigned ``None`` over it, so
        the exclusion keyed on ``split_id`` never matched and a refunded
        slice kept counting as budget spend.
        """
        from backend.models.transaction import CashTransaction
        from backend.repositories.split_transactions_repository import (
            SplitTransactionsRepository,
        )
        from backend.services.pending_refunds_service import (
            PendingRefundsService,
        )
        from backend.services.transactions_service import TransactionsService

        db_session.add(
            CashTransaction(
                id="slice-refund-1", date="2026-03-10", account_name="Wallet",
                description="mixed", amount=-100.0, category="Food",
                tag="Groceries", source="cash_transactions", type="normal",
                status="completed",
            )
        )
        db_session.commit()
        unique_id = db_session.query(CashTransaction).one().unique_id

        TransactionsService(db_session).split_transaction(
            unique_id,
            "cash_transactions",
            [
                {"amount": -60.0, "category": "Food", "tag": "Groceries"},
                {"amount": -40.0, "category": "Other", "tag": "Misc"},
            ],
        )

        splits = SplitTransactionsRepository(db_session).get_data()
        slice_id = int(splits.iloc[0]["id"])
        PendingRefundsService(db_session).mark_as_pending_refund(
            "split", slice_id, "cash", 60.0
        )

        expenses = BudgetService(db_session).get_filtered_expenses()
        assert expenses["amount"].sum() == -40.0


class TestMonthlyBudgetViewOverlappingRules:
    """Tests for apportioning spend between overlapping rules in one category.

    Jan 2024 Food in ``seed_base_transactions`` is Groceries 150, Restaurants 80
    and Coffee 15 — 245 in total.
    """

    @staticmethod
    def _add(service, name, amount, category, tags):
        service.rules.insert(
            name=name, amount=amount, category=category, tags=tags, month=1, year=2024, kind="monthly"
        )

    @staticmethod
    def _by_name(view):
        return {entry["rule"][NAME]: entry for entry in view}

    def test_view_tag_rules_claim_their_tags_before_all_tags(
        self, db_session, seed_base_transactions
    ):
        """Verify sibling tag rules keep their spend, all_tags covers only the rest, and row order holds."""
        service = MonthlyBudgetService(db_session)
        self._add(service, "Food", 1000.0, "Food", [ALL_TAGS])
        self._add(service, "Groceries", 500.0, "Food", ["Groceries"])
        self._add(service, "Restaurants", 500.0, "Food", ["Restaurants"])

        view = service.get_monthly_budget_view(2024, 1)
        rows = self._by_name(view)

        # Claim priority does not reorder the rows the page renders.
        assert [entry["rule"][NAME] for entry in view] == ["Food", "Groceries", "Restaurants"]
        assert rows["Groceries"]["current_amount"] == 150.0
        assert [tx["tag"] for tx in rows["Groceries"]["data"]] == ["Groceries"]
        assert rows["Restaurants"]["current_amount"] == 80.0
        assert [tx["tag"] for tx in rows["Restaurants"]["data"]] == ["Restaurants"]
        assert rows["Food"]["current_amount"] == 15.0
        assert [tx["tag"] for tx in rows["Food"]["data"]] == ["Coffee"]

    def test_view_overlapping_rows_are_disjoint_and_sum_to_category_spend(
        self, db_session, seed_base_transactions
    ):
        """Verify no transaction lands in two rows and the rows add up to the category."""
        service = MonthlyBudgetService(db_session)
        self._add(service, TOTAL_BUDGET, 10000.0, TOTAL_BUDGET, [ALL_TAGS])
        self._add(service, "Food", 1000.0, "Food", [ALL_TAGS])
        self._add(service, "Groceries", 500.0, "Food", ["Groceries"])

        rows = self._by_name(service.get_monthly_budget_view(2024, 1))
        food_rows = [rows["Food"], rows["Groceries"]]
        keys = [
            {(tx["source"], tx["unique_id"]) for tx in row["data"]} for row in food_rows
        ]

        assert keys[0].isdisjoint(keys[1])
        assert len(keys[0] | keys[1]) == 3
        assert sum(row["current_amount"] for row in food_rows) == 245.0
        # Other Expenses: Transport(60+10) + Entertainment(40) + Home(3000) + Other(250)
        assert rows["Other Expenses"]["current_amount"] == 3360.0

    def test_view_apportioning_is_independent_of_rule_creation_order(
        self, db_session, seed_base_transactions
    ):
        """Verify an all_tags rule created after its tag rule still yields the tagged spend."""
        service = MonthlyBudgetService(db_session)
        self._add(service, "Groceries", 500.0, "Food", ["Groceries"])
        self._add(service, "Food", 1000.0, "Food", [ALL_TAGS])

        rows = self._by_name(service.get_monthly_budget_view(2024, 1))

        assert rows["Groceries"]["current_amount"] == 150.0
        assert rows["Food"]["current_amount"] == 95.0

    def test_view_narrower_tag_rule_wins_over_broader_tag_rule(
        self, db_session, seed_base_transactions
    ):
        """Verify a single-tag rule claims its tag from an earlier multi-tag rule."""
        service = MonthlyBudgetService(db_session)
        self._add(
            service, "All Food Tags", 1000.0, "Food", ["Groceries", "Restaurants", "Coffee"]
        )
        self._add(service, "Groceries", 500.0, "Food", ["Groceries"])

        rows = self._by_name(service.get_monthly_budget_view(2024, 1))

        assert rows["Groceries"]["current_amount"] == 150.0
        assert rows["All Food Tags"]["current_amount"] == 95.0

    def test_alerts_use_apportioned_spend(self, db_session, seed_base_transactions):
        """Verify alerts fire on the tag rule's own spend, not the all_tags row's total."""
        service = MonthlyBudgetService(db_session)
        self._add(service, "Food", 300.0, "Food", [ALL_TAGS])
        self._add(service, "Groceries", 100.0, "Food", ["Groceries"])

        alerts = service.get_alerts(2024, 1)

        assert [a["name"] for a in alerts] == ["Groceries"]
        assert alerts[0]["spent"] == 150.0
        assert alerts[0]["severity"] == "critical"


class TestMonthlyBudgetTrend:
    """Tests for ``MonthlyBudgetService.get_budget_trend``.

    The budget page's sparkline used to fetch one month of analysis per
    point — twelve concurrent requests for a twelve-month series, re-fired in
    full by the global query invalidation after every mutation. They starved
    ``/budget/overview`` (~0.5 s alone, ~12 s alongside them), which is what
    left a reopened project missing from the Overview for twelve seconds.
    """

    def test_returns_one_point_per_month_oldest_first(
        self, db_session, seed_budget_rules, seed_base_transactions
    ):
        """The series spans `months` calendar months, ending at the one asked for."""
        service = MonthlyBudgetService(db_session)

        series = service.get_budget_trend(2024, 3, months=3)

        assert [(p["year"], p["month"]) for p in series] == [
            (2024, 1),
            (2024, 2),
            (2024, 3),
        ]

    def test_steps_back_across_a_year_boundary(self, db_session, seed_budget_rules):
        """January's predecessors are the previous December and November."""
        service = MonthlyBudgetService(db_session)

        series = service.get_budget_trend(2024, 1, months=3)

        assert [(p["year"], p["month"]) for p in series] == [
            (2023, 11),
            (2023, 12),
            (2024, 1),
        ]

    def test_reads_the_headline_pair_from_the_total_budget_row(
        self, db_session, seed_budget_rules, seed_base_transactions
    ):
        """`budget`/`actual` come from the Total Budget row, not a sum of rules.

        Summing the per-category rules would undercount the budget (it ignores
        headroom no rule claims) and the actual (it drops the "Other Expenses"
        catch-all).
        """
        service = MonthlyBudgetService(db_session)

        [point] = service.get_budget_trend(2024, 1, months=1)

        assert point["budget"] == 10000.0
        assert point["actual"] == pytest.approx(3605.0)

    def test_matches_the_analysis_endpoint_month_for_month(
        self, db_session, seed_budget_rules, seed_base_transactions
    ):
        """The trend must agree with the per-month analysis it replaces.

        This is the contract the sparkline depended on when it was built from
        those responses directly.
        """
        service = MonthlyBudgetService(db_session)

        series = service.get_budget_trend(2024, 1, months=1)
        analysis = service.get_monthly_analysis(2024, 1)
        total = next(
            item for item in analysis["rules"] if item["rule"][NAME] == TOTAL_BUDGET
        )

        assert series[0]["budget"] == total["rule"][AMOUNT]
        assert series[0]["actual"] == pytest.approx(abs(total["current_amount"]))

    def test_per_rule_spend_is_keyed_by_name(
        self, db_session, seed_budget_rules, seed_base_transactions
    ):
        """Rules are keyed by name, not id.

        A month auto-filled from its predecessor gets freshly created rows, so
        the same envelope carries a different id in every month — an id-keyed
        series would break apart across the range.
        """
        service = MonthlyBudgetService(db_session)

        [point] = service.get_budget_trend(2024, 1, months=1)

        assert point["rules"]["Food"] == pytest.approx(245.0)
        assert point["rules"]["Transport"] == pytest.approx(70.0)

    def test_a_month_with_no_rules_reports_zeros(self, db_session):
        """An empty month plots a zero bar rather than dropping a point."""
        service = MonthlyBudgetService(db_session)

        [point] = service.get_budget_trend(2020, 5, months=1)

        assert point == {
            "year": 2020,
            "month": 5,
            "budget": 0,
            "actual": 0,
            "rules": {},
            "limits": {},
        }

    def test_a_renamed_total_budget_still_heads_the_month(
        self, db_session, seed_budget_rules, seed_base_transactions
    ):
        """The headline pair is the Total Budget rule's, whatever it is called."""
        service = MonthlyBudgetService(db_session)
        [before] = service.get_budget_trend(2024, 1, months=1)
        rules = service.get_month_rules(2024, 1)
        total_id = int(rules.loc[rules[CATEGORY] == TOTAL_BUDGET, ID].iloc[0])

        service.update_rule(total_id, name="Everything")

        [after] = service.get_budget_trend(2024, 1, months=1)
        assert after["budget"] == before["budget"] > 0
        assert after["actual"] == before["actual"]

    def test_a_month_refunded_past_its_spending_spent_nothing(
        self, db_session, seed_budget_rules, seed_base_transactions
    ):
        """More money back than out plots as zero, not as that much spending."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id="refund-past-spending",
                date="2024-01-20",
                provider="hapoalim",
                account_name="Main Account",
                description="Returned furniture",
                amount=5000.0,
                category="Food",
                tag="Groceries",
                source="bank_transactions",
                type="normal",
                status="completed",
            )
        )
        db_session.commit()
        service = MonthlyBudgetService(db_session)

        [point] = service.get_budget_trend(2024, 1, months=1)

        total = next(
            item
            for item in service.get_monthly_analysis(2024, 1)["rules"]
            if item["rule"][CATEGORY] == TOTAL_BUDGET
        )
        assert total["current_amount"] < 0
        assert point["actual"] == 0

    def test_a_month_without_rules_reports_what_it_spent(
        self, db_session, seed_budget_rules, seed_base_transactions
    ):
        """A month with spending but no budget plots that spend against zero.

        The month strip reaches back through the history this way rather than
        starting at the first month anyone set a budget. The figure is the
        month's monthly pool, the same rows a Total Budget would have claimed.
        """
        service = MonthlyBudgetService(db_session)

        [point] = service.get_budget_trend(2024, 2, months=1)

        pool = ledger.of_kind(service.get_claims(), *ledger.MONTHLY_POOL)
        expected = ledger.spent(ledger.in_budget_month(pool, 2024, 2))
        assert point["budget"] == 0
        assert point["rules"] == {}
        assert expected > 0
        assert point["actual"] == pytest.approx(expected)

    def test_reports_the_limit_each_rule_carried_that_month(
        self, db_session, seed_budget_rules, seed_base_transactions
    ):
        """Each month reports its own caps, not the latest ones.

        A monthly envelope is a fresh, separately editable row per month, so
        a series drawn against today's cap rewrites its own history: a month
        that came in on budget would turn red once the envelope is tightened.
        """
        service = MonthlyBudgetService(db_session)
        # February tightens Food and raises the overall cap.
        service.rules.insert(TOTAL_BUDGET, 12000.0, TOTAL_BUDGET, [ALL_TAGS], 2, 2024, kind="monthly")
        service.rules.insert("Food", 1500.0, "Food", [ALL_TAGS], 2, 2024, kind="monthly")

        january, february = service.get_budget_trend(2024, 2, months=2)

        assert january["limits"]["Food"] == 2000.0
        assert february["limits"]["Food"] == 1500.0
        assert january["limits"][TOTAL_BUDGET] == 10000.0
        assert february["limits"][TOTAL_BUDGET] == 12000.0

    def test_omits_a_rule_from_the_months_it_did_not_exist_in(
        self, db_session, seed_budget_rules, seed_base_transactions
    ):
        """A month without the envelope reports no limit for it.

        Zero and "no envelope" are the same thing to the sparkline, which
        draws a gap there rather than a reference line along the floor.
        """
        service = MonthlyBudgetService(db_session)

        december, _january = service.get_budget_trend(2024, 1, months=2)

        assert december["limits"] == {}

    def test_does_not_auto_fill_an_empty_current_month(self, db_session, monkeypatch):
        """The trend is read-only; only the analysis endpoint may auto-fill.

        Two endpoints racing to copy the previous month's rules into the same
        empty month is exactly the write this one has no business doing — the
        frontend overlays the viewed month from the analysis it already holds.
        """
        service = MonthlyBudgetService(db_session)
        called = False

        def spy(*args, **kwargs):
            nonlocal called
            called = True

        monkeypatch.setattr(service, "auto_fill_empty_months", spy)
        from datetime import date as date_cls

        today = date_cls.today()

        service.get_budget_trend(today.year, today.month, months=2)

        assert called is False


class TestMonthlyBudgetRefundNetting:
    """Envelopes total what a month cost net of refunds; their rows stay real."""

    def _seed(self, db_session, id_, date, category, tag, amount):
        """Seed one bank transaction and return its assigned unique_id."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id=id_, date=date, provider="p", account_name="a", description=id_,
                amount=amount, category=category, tag=tag,
                source="bank_transactions", type="normal", status="completed",
            )
        )
        db_session.commit()
        return (
            db_session.query(BankTransaction).filter(BankTransaction.id == id_).one().unique_id
        )

    @staticmethod
    def _envelope(view, category):
        return next(item for item in view if item["rule"][CATEGORY] == category)

    @staticmethod
    def _rules(db_session):
        """A month needs its Total Budget rule before any category rule."""
        service = MonthlyBudgetService(db_session)
        service.create_rule("Total Budget", 9999.0, TOTAL_BUDGET, [ALL_TAGS], 1, 2026)
        service.create_rule("Electronics", 2000.0, "Electronics", [ALL_TAGS], 1, 2026)

    def test_a_refund_from_a_later_month_nets_the_purchases_envelope(self, db_session):
        """March's repayment reduces the January envelope that carried the charge."""
        from backend.services.pending_refunds_service import PendingRefundsService

        self._rules(db_session)
        tv = self._seed(db_session, "tv", "2026-01-10", "Electronics", None, -1000.0)
        refund = self._seed(db_session, "tv-refund", "2026-03-14", "Electronics", None, 1000.0)

        service = PendingRefundsService(db_session)
        pending = service.mark_as_pending_refund(
            source_type="transaction", source_id=tv,
            source_table="banks", expected_amount=1000.0,
        )
        service.link_refund(
            pending_refund_id=pending["id"], refund_transaction_id=refund,
            refund_source="banks", amount=1000.0,
        )

        view = MonthlyBudgetService(db_session).get_monthly_budget_view(2026, 1)

        assert self._envelope(view, "Electronics")["current_amount"] == 0.0

    def test_the_drilldown_lists_the_real_charge_not_the_netted_one(self, db_session):
        """Rows the user can act on must carry the amount the database holds."""
        from backend.services.pending_refunds_service import (
            GROSS_AMOUNT_COLUMN,
            PendingRefundsService,
        )

        self._rules(db_session)
        tv = self._seed(db_session, "tv", "2026-01-10", "Electronics", None, -1000.0)
        refund = self._seed(db_session, "tv-refund", "2026-03-14", "Electronics", None, 300.0)

        service = PendingRefundsService(db_session)
        pending = service.mark_as_pending_refund(
            source_type="transaction", source_id=tv,
            source_table="banks", expected_amount=300.0,
        )
        service.link_refund(
            pending_refund_id=pending["id"], refund_transaction_id=refund,
            refund_source="banks", amount=300.0,
        )

        envelope = self._envelope(
            MonthlyBudgetService(db_session).get_monthly_budget_view(2026, 1),
            "Electronics",
        )
        rows = envelope["data"]

        assert [r[TransactionsTableFields.AMOUNT.value] for r in rows] == [-1000.0]
        # The netting helper column must never reach the client.
        assert all(GROSS_AMOUNT_COLUMN not in r for r in rows)
        # The total still nets, so the two deliberately disagree.
        assert envelope["current_amount"] == 700.0

    def test_a_netted_row_names_what_it_counts_for(self, db_session):
        """A refund from another month leaves the purchase's row explaining the total.

        The charge is listed gross but carries ``net_amount``; an untouched row
        carries ``None``. Dates go out as plain ``YYYY-MM-DD`` so the edit
        dialog's date input and the edit endpoint both accept them.
        """
        from backend.services.pending_refunds_service import PendingRefundsService

        self._rules(db_session)
        tv = self._seed(db_session, "tv", "2026-01-10", "Electronics", None, -1000.0)
        self._seed(db_session, "cable", "2026-01-12", "Electronics", None, -50.0)
        refund = self._seed(db_session, "tv-refund", "2026-03-14", "Electronics", None, 300.0)

        service = PendingRefundsService(db_session)
        pending = service.mark_as_pending_refund(
            source_type="transaction", source_id=tv,
            source_table="banks", expected_amount=300.0,
        )
        service.link_refund(
            pending_refund_id=pending["id"], refund_transaction_id=refund,
            refund_source="banks", amount=300.0,
        )

        rows = self._envelope(
            MonthlyBudgetService(db_session).get_monthly_budget_view(2026, 1),
            "Electronics",
        )["data"]
        by_id = {r["id"]: r for r in rows}

        assert by_id["tv"]["net_amount"] == -700.0
        assert by_id["cable"]["net_amount"] is None
        assert sorted(r[TransactionsTableFields.DATE.value] for r in rows) == [
            "2026-01-10",
            "2026-01-12",
        ]

    def test_an_open_expectation_still_leaves_the_envelope(self, db_session):
        """Nothing matched yet means the money is expected back, so it is not spend."""
        from backend.services.pending_refunds_service import PendingRefundsService

        self._rules(db_session)
        tv = self._seed(db_session, "tv", "2026-01-10", "Electronics", None, -1000.0)
        PendingRefundsService(db_session).mark_as_pending_refund(
            source_type="transaction", source_id=tv,
            source_table="banks", expected_amount=1000.0,
        )

        view = MonthlyBudgetService(db_session).get_monthly_budget_view(2026, 1)

        assert self._envelope(view, "Electronics")["current_amount"] == 0.0


class TestProjectBudgetRefundNetting:
    """A project envelope reports net cost; its transaction list stays real."""

    def _seed(self, db_session, id_, date, category, tag, amount):
        """Seed one bank transaction and return its assigned unique_id."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id=id_, date=date, provider="p", account_name="a", description=id_,
                amount=amount, category=category, tag=tag,
                source="bank_transactions", type="normal", status="completed",
            )
        )
        db_session.commit()
        return (
            db_session.query(BankTransaction).filter(BankTransaction.id == id_).one().unique_id
        )

    @staticmethod
    def _total(view):
        return view["total_spent"]

    def _project_with_refund(self, db_session, expected, matched):
        """A Wedding project with one charge partly or wholly repaid later."""
        from backend.services.pending_refunds_service import PendingRefundsService

        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 50000.0)
        venue = self._seed(db_session, "venue", "2026-01-10", "Wedding", "Venue", -10000.0)
        refund = self._seed(db_session, "venue-refund", "2026-04-02", "Wedding", "Venue", matched)

        refunds = PendingRefundsService(db_session)
        pending = refunds.mark_as_pending_refund(
            source_type="transaction", source_id=venue,
            source_table="banks", expected_amount=expected,
        )
        if matched:
            refunds.link_refund(
                pending_refund_id=pending["id"], refund_transaction_id=refund,
                refund_source="banks", amount=matched,
            )
        return service

    def test_a_later_refund_reduces_what_the_project_cost(self, db_session):
        """A April repayment nets against the January charge it repays."""
        service = self._project_with_refund(db_session, 10000.0, 10000.0)

        view = service.get_project_budget_view("Wedding")

        assert self._total(view) == 0.0

    def test_the_project_transaction_list_keeps_the_real_amounts(self, db_session):
        """Rows the user can act on must carry the amount the database holds."""
        from backend.services.pending_refunds_service import GROSS_AMOUNT_COLUMN

        service = self._project_with_refund(db_session, 2500.0, 2500.0)

        view = service.get_project_budget_view("Wedding")
        rows = view["rules"][0]["data"]
        amounts = sorted(r[TransactionsTableFields.AMOUNT.value] for r in rows)

        assert amounts == [-10000.0, 2500.0]
        assert all(GROSS_AMOUNT_COLUMN not in r for r in rows)
        # The total nets even though the rows do not.
        assert self._total(view) == 7500.0
        # Each row also says what it counts for: the charge less its refund,
        # and the refund absorbed into it.
        assert {r["id"]: r["net_amount"] for r in rows} == {
            "venue": -7500.0,
            "venue-refund": 0.0,
        }


class TestBudgetRuleStoreKinds:
    """Every rule write is validated by the kind of rule it touches."""

    def test_second_monthly_total_budget_rejected(self, db_session):
        """A month already holding a Total Budget rule can't take a second one."""
        service = MonthlyBudgetService(db_session)
        service.create_rule(TOTAL_BUDGET, 5000.0, TOTAL_BUDGET, [ALL_TAGS], 3, 2024)

        with pytest.raises(ValidationException, match="already has a Total Budget"):
            service.create_rule("Total 2", 6000.0, TOTAL_BUDGET, [ALL_TAGS], 3, 2024)

    def test_update_yearly_rule_through_base_service_uses_yearly_rules(
        self, db_session
    ):
        """A yearly id edited through the kind-less update is checked as yearly."""
        YearlyBudgetService(db_session).create_rule(
            "Vacations", 1000.0, "Travel", ["Hotels"], 2026
        )
        rule_id = int(YearlyBudgetService(db_session).get_year_rules(2026).iloc[0][ID])

        with pytest.raises(ValidationException, match="positive"):
            BudgetService(db_session).update_rule(rule_id, amount=-5.0)

    def test_project_tag_rule_created_through_project_service(self, db_session):
        """A project tag rule is accepted under the project's total budget."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 10000.0)

        service.create_rule("Flowers", 500.0, "Wedding", ["Flowers"])

        rules = service.rules.of_kind(PERIOD_PROJECT)
        assert "Flowers" in set(rules[NAME])

    def test_zero_amount_project_tag_rule_can_be_renamed(self, db_session):
        """The zero-amount tag rules a new project mints stay editable."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 10000.0)
        rules = service.rules.of_kind(PERIOD_PROJECT)
        venue_id = int(rules.loc[rules[NAME] == "Venue"].iloc[0][ID])

        service.update_rule(venue_id, name="The Venue")

        assert service.rules.get(venue_id)[NAME] == "The Venue"

    def test_project_tag_rule_edited_to_all_tags_rejected(self, db_session):
        """A tag rule can't become a second all-tags anchor of its project."""
        service = ProjectBudgetService(db_session)
        service.create_project("Wedding", 10000.0)
        rules = service.rules.of_kind(PERIOD_PROJECT)
        venue_id = int(rules.loc[rules[NAME] == "Venue"].iloc[0][ID])

        with pytest.raises(ValidationException, match="already has a total budget"):
            service.update_rule(venue_id, tags=[ALL_TAGS], amount=100.0)

    def test_create_project_with_zero_total_rejected(self, db_session):
        """A project needs a positive total budget, and nothing is written without one."""
        service = ProjectBudgetService(db_session)

        with pytest.raises(ValidationException, match="positive"):
            service.create_project("Wedding", 0)
        assert service.rules.of_kind(PERIOD_PROJECT).empty


class TestClaimsCache:
    """The claim ledger is built once per write, not once per budget read.

    A Budget page opens the month, its neighbours, the trend, the alerts and
    the overview together, and each used to rebuild the ledger over the whole
    history. A file-backed database is required: in-memory ones are never
    cached (they have no file identity to version against).
    """

    @pytest.fixture
    def file_session(self, tmp_path):
        """A session on an empty, fully migrated database file."""
        from sqlalchemy import create_engine
        from sqlalchemy.orm import sessionmaker

        from backend.models import Base
        from backend.utils import data_cache

        engine = create_engine(f"sqlite:///{tmp_path / 'claims.db'}")
        Base.metadata.create_all(engine)
        session = sessionmaker(bind=engine)()
        data_cache.clear()
        try:
            yield session
        finally:
            session.close()
            engine.dispose()
            data_cache.clear()

    @staticmethod
    def _counting(session, monkeypatch):
        """Count ledger builds across every service on ``session``."""
        calls: list[int] = []
        original = BudgetService._compute_claims

        def spy(self):
            calls.append(1)
            return original(self)

        monkeypatch.setattr(BudgetService, "_compute_claims", spy)
        return calls

    def test_reads_share_one_build(self, file_session, monkeypatch):
        """Separate services — separate requests — reuse the first build."""
        calls = self._counting(file_session, monkeypatch)

        BudgetService(file_session).get_claims()
        MonthlyBudgetService(file_session).get_claims()

        assert len(calls) == 1

    def test_a_commit_rebuilds_it(self, file_session, monkeypatch):
        """Any write may move a row between pools, so it discards the ledger."""
        from sqlalchemy import text

        calls = self._counting(file_session, monkeypatch)
        BudgetService(file_session).get_claims()

        file_session.execute(text("CREATE TABLE touched (id INTEGER)"))
        file_session.commit()
        BudgetService(file_session).get_claims()

        assert len(calls) == 2

    def test_callers_get_their_own_copy(self, file_session):
        """A caller changing its frame must not change what the next one reads."""
        first = BudgetService(file_session).get_claims()
        first["scribble"] = 1

        assert "scribble" not in BudgetService(file_session).get_claims().columns
