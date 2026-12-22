from datetime import date

import pytest

from backend.errors import ValidationException


class TestYearlyBudgetView:
    """The yearly view accumulates spend across the whole calendar year."""

    def _seed_expense(self, db_session, unique_id, date, category, tag, amount):
        """Insert a bank transaction (mirrors the seeding pattern in conftest.py)."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id=unique_id,
                date=date,
                provider="hapoalim",
                account_name="Checking",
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

    def test_view_sums_full_year(self, db_session):
        """Two transactions in different months of the year both count."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)
        self._seed_expense(db_session, "y1", "2026-03-02", "Travel", "Hotels", -5900.0)
        self._seed_expense(db_session, "y2", "2026-08-14", "Travel", "Hotels", -3200.0)
        self._seed_expense(
            db_session, "y3", "2025-12-31", "Travel", "Hotels", -1000.0
        )  # prior year excluded

        view = svc.get_yearly_budget_view(2026)
        entry = next(e for e in view if e["rule"]["name"] == "Vacations")
        assert entry["current_amount"] == 9100.0

    def test_view_none_when_no_rules(self, db_session):
        """No yearly rules for the year returns None."""
        from backend.services.budget import YearlyBudgetService

        assert YearlyBudgetService(db_session).get_yearly_budget_view(2026) is None


class TestYearSummary:
    """The computed, display-only roll-up."""

    def test_summary_totals(self, db_session):
        """Allocated/spent/remaining and health counts are computed from the view."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)
        svc.create_rule("Car", 15000.0, "Transport", ["Insurance"], 2026)
        s = svc.get_year_summary(2026)
        assert s["total_allocated"] == 35000.0
        assert s["total_spent"] == 0.0
        assert s["remaining"] == 35000.0
        assert s["on_track"] == 2 and s["over"] == 0
        assert s["biggest_overspend"] is None

    def test_summary_overspend(self, db_session):
        """An over-budget rule is counted in ``over``, names the biggest overspend,
        and drives ``remaining`` negative once total spend exceeds allocation."""
        from backend.models.transaction import BankTransaction
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("Vacations", 1000.0, "Travel", ["Hotels"], 2026)
        svc.create_rule("Car", 500.0, "Transport", ["Insurance"], 2026)
        for uid, category, tag, amount in (
            ("o1", "Travel", "Hotels", -1500.0),  # 150 % -> over
            ("o2", "Transport", "Insurance", -600.0),  # 120 % -> over
        ):
            db_session.add(
                BankTransaction(
                    id=uid, date="2026-04-01", provider="hapoalim",
                    account_name="Checking", description="x", amount=amount,
                    category=category, tag=tag, source="bank_transactions",
                    type="normal", status="completed",
                )
            )
        db_session.commit()

        s = svc.get_year_summary(2026)
        assert s["total_allocated"] == 1500.0
        assert s["total_spent"] == 2100.0
        assert s["remaining"] == -600.0
        assert s["on_track"] == 0 and s["over"] == 2
        assert s["biggest_overspend"] == {"name": "Vacations", "percentage": 1.5}


class TestYearlyValidation:
    """Manual create/edit hard-blocks conflicts with monthly budgets."""

    @pytest.mark.parametrize(
        "name, category, tags, amount, expected",
        [
            ("", "Travel", ["Hotels"], 100.0, "name"),
            ("   ", "Travel", ["Hotels"], 100.0, "name"),
            ("Vacations", "", ["Hotels"], 100.0, "category"),
            ("Vacations", "Travel", [], 100.0, "at least one tag"),
            ("Vacations", "Travel", [""], 100.0, "empty"),
            ("Vacations", "Travel", ["Hotels;Flights"], 100.0, ";"),
            ("Vacations", "Travel", ["Hotels"], 0, "positive"),
            ("Vacations", "Travel", ["Hotels"], -5.0, "positive"),
        ],
        ids=[
            "empty-name", "blank-name", "empty-category", "no-tags",
            "blank-tag", "semicolon-tag", "zero-amount", "negative-amount",
        ],
    )
    def test_validate_scalar_branches(
        self, db_session, name, category, tags, amount, expected
    ):
        """Each scalar precondition of a yearly create raises its own message."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        with pytest.raises(ValidationException, match=f"(?i){expected}"):
            svc.create_rule(name, amount, category, tags, 2026)
        assert svc.get_year_rules(2026).empty

    def test_create_strips_name(self, db_session):
        """Surrounding whitespace is stripped from the stored rule name."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("  Vacations ", 100.0, "Travel", ["Hotels"], 2026)
        assert list(svc.get_year_rules(2026)["name"]) == ["Vacations"]

    def test_create_conflict_with_monthly_raises(self, db_session):
        """A yearly rule reusing a monthly tag for the same year is rejected."""
        from backend.services.budget import MonthlyBudgetService, YearlyBudgetService

        MonthlyBudgetService(db_session).create_rule(
            "Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026
        )
        MonthlyBudgetService(db_session).create_rule(
            "Food M", 500.0, "Food", ["Groceries"], 5, 2026
        )
        with pytest.raises(ValidationException, match="Groceries"):
            YearlyBudgetService(db_session).create_rule(
                "Food Y", 6000.0, "Food", ["Groceries"], 2026
            )

    def test_duplicate_name_in_year_raises(self, db_session):
        """Two yearly rules with the same name in one year are rejected."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)
        with pytest.raises(ValidationException, match="already exists"):
            svc.create_rule("Vacations", 100.0, "Travel", ["Activities"], 2026)


class TestYearlyAlerts:
    """Alerts fire on spend/limit thresholds, mirroring monthly."""

    def test_over_budget_is_critical(self, db_session):
        """A rule at/over 100% is tagged critical."""
        from backend.models.transaction import BankTransaction
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("Car", 1000.0, "Transport", ["Insurance"], 2026)
        db_session.add(
            BankTransaction(
                id="y4",
                date="2026-02-01",
                provider="hapoalim",
                account_name="Checking",
                description="x",
                amount=-1200.0,
                category="Transport",
                tag="Insurance",
                source="bank_transactions",
                type="normal",
                status="completed",
            )
        )
        db_session.commit()
        alerts = svc.get_alerts(2026)
        assert alerts and alerts[0]["severity"] == "critical"


class TestYearlyCarryForward:
    """Prior-year rules carry into an empty current/future year, minus conflicts."""

    def test_carries_prior_year_rules(self, db_session, monkeypatch):
        """An empty 2026 inherits 2025's yearly rules."""
        from backend.services.budget import YearlyBudgetService
        import backend.services.budget.yearly as mod
        svc = YearlyBudgetService(db_session)
        svc.create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2025)

        # Pretend "today" is in 2026 so carry-forward is allowed.
        monkeypatch.setattr(mod, "_today", lambda: date(2026, 1, 1))
        result = svc.auto_carry_forward(2026)
        assert result["copied_from"] == 2025 and result["skipped"] == []
        assert "Vacations" in list(svc.get_year_rules(2026)["name"])

    def test_skips_tags_conflicting_with_monthly(self, db_session, monkeypatch):
        """A carried tag that a 2026 monthly rule owns is skipped and reported."""
        from backend.services.budget import YearlyBudgetService, MonthlyBudgetService
        import backend.services.budget.yearly as mod
        svc = YearlyBudgetService(db_session)
        svc.create_rule("Trips", 20000.0, "Travel", ["Flights", "Hotels"], 2025)
        MonthlyBudgetService(db_session).create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 3, 2026)
        MonthlyBudgetService(db_session).create_rule("Flights M", 4000.0, "Travel", ["Flights"], 3, 2026)

        monkeypatch.setattr(mod, "_today", lambda: date(2026, 1, 1))
        result = svc.auto_carry_forward(2026)
        assert result["skipped"] == ["Flights"]
        carried = svc.get_year_rules(2026)
        trips = carried.loc[carried["name"] == "Trips"].iloc[0]
        assert trips["tags"] == ["Hotels"]  # Flights stripped


class TestYearlyAnalysisSkippedConflictsDedup:
    """get_yearly_analysis must not repeat a tag skipped by more than one carried rule."""

    def test_skipped_conflicts_deduped_across_rules(self, db_session, monkeypatch):
        """Two prior-year rules skipping the same tag report it only once."""
        from backend.services.budget import YearlyBudgetService, MonthlyBudgetService
        import backend.services.budget.yearly as mod

        svc = YearlyBudgetService(db_session)
        # Two independent 2025 yearly rules in DIFFERENT categories both carry a
        # "Hotels" tag; each collides with its category's 2026 monthly rule when
        # carried forward, so both skip "Hotels". (Same-category overlap is now
        # blocked by the yearly-vs-yearly guard, so the dedup scenario is
        # constructed across categories that happen to share a tag name.)
        svc.create_rule("VacA", 5000.0, "Travel", ["Hotels"], 2025)
        svc.create_rule("VacB", 3000.0, "Leisure", ["Hotels"], 2025)

        MonthlyBudgetService(db_session).create_rule(
            "Total Budget", 9999.0, "Total Budget", ["all_tags"], 3, 2026
        )
        MonthlyBudgetService(db_session).create_rule(
            "Travel M", 500.0, "Travel", ["Hotels"], 3, 2026
        )
        MonthlyBudgetService(db_session).create_rule(
            "Leisure M", 500.0, "Leisure", ["Hotels"], 3, 2026
        )

        monkeypatch.setattr(mod, "_today", lambda: date(2026, 1, 1))
        analysis = svc.get_yearly_analysis(2026)
        assert analysis["skipped_conflicts"] == ["Hotels"]


class TestForceCopyFromPriorYear:
    """Explicit user-triggered "Copy from previous year" — must never lose data."""

    def test_copies_prior_year_rules_stripping_conflicts(self, db_session):
        """Target year's rules become the source year's, minus conflicting tags."""
        from backend.services.budget import MonthlyBudgetService, YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("Trips", 20000.0, "Travel", ["Flights", "Hotels"], 2025)
        MonthlyBudgetService(db_session).create_rule(
            "Total Budget", 9999.0, "Total Budget", ["all_tags"], 3, 2026
        )
        MonthlyBudgetService(db_session).create_rule(
            "Flights M", 4000.0, "Travel", ["Flights"], 3, 2026
        )

        result = svc.force_copy_from_prior_year(2026)
        assert result == {"copied_from": 2025, "skipped": ["Flights"]}
        carried = svc.get_year_rules(2026)
        trips = carried.loc[carried["name"] == "Trips"].iloc[0]
        assert trips["tags"] == ["Hotels"]

    def test_no_prior_year_returns_none_and_does_not_delete_target(self, db_session):
        """Data-loss regression: no source year -> 404-worthy None, target rules survive.

        This is the exact bug the fix targets: previously the route deleted
        the target year's existing rules *before* checking whether a prior
        year existed to copy from, silently destroying data when there was
        no source. ``force_copy_from_prior_year`` must resolve the source
        first and leave the target untouched when none is found.
        """
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        # Target year already has rules of its own — there is no earlier
        # year with yearly rules anywhere in the DB.
        svc.create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)

        result = svc.force_copy_from_prior_year(2026)

        assert result is None
        survivors = svc.get_year_rules(2026)
        assert list(survivors["name"]) == ["Vacations"]

    def test_overwrites_non_empty_target_when_source_exists(self, db_session):
        """Unlike auto_carry_forward, this explicit action may overwrite a non-empty year."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("OldRule", 1000.0, "Food", ["Groceries"], 2026)
        svc.create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2025)

        result = svc.force_copy_from_prior_year(2026)

        assert result == {"copied_from": 2025, "skipped": []}
        names = list(svc.get_year_rules(2026)["name"])
        assert names == ["Vacations"]
        assert "OldRule" not in names


class TestYearlyVsYearlyExclusion:
    """A (category, tag) cannot be covered by two yearly rules in the same year."""

    def test_create_conflicting_tag_with_another_yearly_raises(self, db_session):
        """A second yearly rule sharing a tag in the same category+year is rejected."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("VacA", 5000.0, "Travel", ["Hotels", "Flights"], 2026)
        with pytest.raises(ValidationException, match="Hotels"):
            svc.create_rule("VacB", 3000.0, "Travel", ["Hotels"], 2026)

    def test_non_overlapping_tags_same_category_ok(self, db_session):
        """Two yearly rules in one category+year with disjoint tags coexist."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("VacA", 5000.0, "Travel", ["Hotels"], 2026)
        svc.create_rule("VacB", 3000.0, "Travel", ["Flights"], 2026)
        assert len(svc.get_year_rules(2026)) == 2

    def test_new_all_tags_conflicts_with_existing_yearly(self, db_session):
        """An all_tags yearly rule collides with any existing yearly rule in the category+year."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("VacA", 5000.0, "Travel", ["Hotels"], 2026)
        with pytest.raises(ValidationException, match="Travel"):
            svc.create_rule("VacAll", 3000.0, "Travel", ["all_tags"], 2026)

    def test_existing_all_tags_blocks_new_specific(self, db_session):
        """A specific-tag yearly rule is rejected when an all_tags rule already covers the category+year."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("VacAll", 5000.0, "Travel", ["all_tags"], 2026)
        with pytest.raises(ValidationException, match="Hotels"):
            svc.create_rule("VacB", 3000.0, "Travel", ["Hotels"], 2026)

    def test_same_tag_different_category_ok(self, db_session):
        """The same tag name in a different category does not conflict."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("VacA", 5000.0, "Travel", ["Hotels"], 2026)
        svc.create_rule("StayB", 3000.0, "Leisure", ["Hotels"], 2026)
        assert len(svc.get_year_rules(2026)) == 2

    def test_same_category_tag_different_year_ok(self, db_session):
        """The same (category, tag) in a different year does not conflict."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("Vac25", 5000.0, "Travel", ["Hotels"], 2025)
        svc.create_rule("Vac26", 3000.0, "Travel", ["Hotels"], 2026)
        assert not svc.get_year_rules(2026).empty

    def test_edit_amount_does_not_conflict_with_itself(self, db_session):
        """Editing a yearly rule's amount does not trip the self-overlap guard."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("VacA", 5000.0, "Travel", ["Hotels"], 2026)
        rid = int(svc.get_year_rules(2026).iloc[0]["id"])
        svc.update_rule(rid, amount=6000.0)
        assert float(svc.get_year_rules(2026).iloc[0]["amount"]) == 6000.0

    def test_edit_to_add_conflicting_tag_raises(self, db_session):
        """Editing a yearly rule to add a tag owned by another yearly rule is rejected."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("VacA", 5000.0, "Travel", ["Hotels"], 2026)
        svc.create_rule("VacB", 3000.0, "Travel", ["Flights"], 2026)
        rules = svc.get_year_rules(2026)
        rid_b = int(rules.loc[rules["name"] == "VacB"].iloc[0]["id"])
        with pytest.raises(ValidationException, match="Hotels"):
            svc.update_rule(rid_b, tags=["Flights", "Hotels"])


class TestYearlyIdScoping:
    """The yearly update/delete paths only ever touch yearly rules."""

    def _monthly_rule_id(self, db_session) -> int:
        from backend.services.budget import MonthlyBudgetService

        svc = MonthlyBudgetService(db_session)
        svc.create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026)
        svc.create_rule("Food M", 500.0, "Food", ["Groceries"], 5, 2026)
        rules = svc.get_month_rules(2026, 5)
        return int(rules.loc[rules["name"] == "Food M"].iloc[0]["id"])

    def test_update_unknown_id_raises_not_found(self, db_session):
        """An id that matches no rule at all is not-found (404), not a 500."""
        from backend.errors import EntityNotFoundException
        from backend.services.budget import YearlyBudgetService

        with pytest.raises(EntityNotFoundException, match="99999"):
            YearlyBudgetService(db_session).update_rule(99999, amount=10.0)

    def test_update_monthly_id_raises_not_found(self, db_session):
        """A monthly rule's id is invisible to the yearly update path."""
        from backend.errors import EntityNotFoundException
        from backend.services.budget import MonthlyBudgetService, YearlyBudgetService

        rid = self._monthly_rule_id(db_session)
        with pytest.raises(EntityNotFoundException, match="yearly"):
            YearlyBudgetService(db_session).update_rule(rid, amount=10.0)
        rules = MonthlyBudgetService(db_session).get_month_rules(2026, 5)
        assert float(rules.loc[rules["id"] == rid].iloc[0]["amount"]) == 500.0

    def test_delete_monthly_id_raises_not_found_and_keeps_rule(self, db_session):
        """Deleting through the yearly service can't remove a monthly rule."""
        from backend.errors import EntityNotFoundException
        from backend.services.budget import MonthlyBudgetService, YearlyBudgetService

        rid = self._monthly_rule_id(db_session)
        with pytest.raises(EntityNotFoundException, match="yearly"):
            YearlyBudgetService(db_session).delete_rule(rid)
        assert len(MonthlyBudgetService(db_session).get_month_rules(2026, 5)) == 2


class TestYearlyProjectCategoryExclusion:
    """A yearly rule can't target a category already owned by a project budget."""

    def test_yearly_create_on_project_category_raises(self, db_session):
        """A yearly rule on a project-owned category is rejected."""
        from backend.services.budget import ProjectBudgetService, YearlyBudgetService

        ProjectBudgetService(db_session).budget_repository.add(
            "Total Budget", 5000.0, "Renovation", "all_tags", None, None, period_type="project")
        with pytest.raises(ValidationException, match="project"):
            YearlyBudgetService(db_session).create_rule("Reno Y", 3000.0, "Renovation", ["Materials"], 2026)

    def test_yearly_edit_into_project_category_raises(self, db_session):
        """Editing a yearly rule to a project-owned category is rejected."""
        from backend.services.budget import ProjectBudgetService, YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("VacA", 5000.0, "Travel", ["Hotels"], 2026)
        ProjectBudgetService(db_session).budget_repository.add(
            "Total Budget", 5000.0, "Renovation", "all_tags", None, None, period_type="project")
        rid = int(svc.get_year_rules(2026).iloc[0]["id"])
        with pytest.raises(ValidationException, match="project"):
            svc.update_rule(rid, category="Renovation", tags=["Materials"])


    def test_a_rule_older_than_the_project_can_still_be_edited(self, db_session):
        """An overlap that already exists does not freeze the rule's amount."""
        from backend.services.budget import ProjectBudgetService, YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule("Reno Y", 3000.0, "Renovation", ["Materials"], 2026)
        ProjectBudgetService(db_session).budget_repository.add(
            "Total Budget", 5000.0, "Renovation", "all_tags", None, None, period_type="project")
        rid = int(svc.get_year_rules(2026).iloc[0]["id"])

        svc.update_rule(rid, amount=4000.0)

        assert svc.get_year_rules(2026).iloc[0]["amount"] == 4000.0


class TestClosingAYearlyRule:
    """A settled yearly envelope is retired, not deleted."""

    @staticmethod
    def _seed(db_session, unique_id, date_, category, tag, amount):
        """Insert one bank transaction."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id=unique_id,
                date=date_,
                provider="hapoalim",
                account_name="Checking",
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

    @staticmethod
    def _service_with_rule(db_session, name="Car insurance"):
        """Return ``(service, rule_id)`` for one open yearly rule in 2026."""
        from backend.services.budget import YearlyBudgetService

        svc = YearlyBudgetService(db_session)
        svc.create_rule(name, 6000.0, "Transport", ["Insurance"], 2026)
        rules = svc.get_year_rules(2026)
        return svc, int(rules.loc[rules["name"] == name].iloc[0]["id"])

    @staticmethod
    def _is_closed(svc, rule_id):
        """Read a 2026 rule's closed flag back through the yearly view."""
        return next(
            e for e in svc.get_yearly_budget_view(2026) if e["rule"]["id"] == rule_id
        )["closed"]

    def test_new_rule_is_open(self, db_session):
        """A rule is open until it is explicitly closed."""
        svc, rule_id = self._service_with_rule(db_session)
        assert self._is_closed(svc, rule_id) is False

    def test_close_sets_the_flag(self, db_session):
        """Closing is visible through the service and the view."""
        svc, rule_id = self._service_with_rule(db_session)
        svc.set_rule_closed(rule_id, True)

        assert self._is_closed(svc, rule_id) is True

    def test_reopen_clears_the_flag(self, db_session):
        """Closing is reversible."""
        svc, rule_id = self._service_with_rule(db_session)
        svc.set_rule_closed(rule_id, True)
        svc.set_rule_closed(rule_id, False)
        assert self._is_closed(svc, rule_id) is False

    def test_closed_rule_keeps_its_row_and_spend(self, db_session):
        """The year's own tab still reports the envelope in full."""
        svc, rule_id = self._service_with_rule(db_session)
        self._seed(db_session, "c1", "2026-02-01", "Transport", "Insurance", -4500.0)
        svc.set_rule_closed(rule_id, True)

        entry = next(
            e for e in svc.get_yearly_budget_view(2026) if e["rule"]["id"] == rule_id
        )
        assert entry["rule"]["amount"] == 6000.0
        assert entry["current_amount"] == 4500.0

    def test_closed_rule_raises_no_alert(self, db_session):
        """An alert asks for action on an envelope the user has finished with."""
        svc, rule_id = self._service_with_rule(db_session)
        self._seed(db_session, "c2", "2026-02-01", "Transport", "Insurance", -7000.0)
        assert svc.get_alerts(2026)

        svc.set_rule_closed(rule_id, True)
        assert svc.get_alerts(2026) == []

    def test_summary_counts_closed_apart_but_keeps_the_money(self, db_session):
        """Health counts drop the closed rule; the year's totals do not."""
        svc, rule_id = self._service_with_rule(db_session)
        svc.create_rule("Vacations", 20000.0, "Travel", ["Hotels"], 2026)
        self._seed(db_session, "c3", "2026-02-01", "Transport", "Insurance", -7000.0)
        svc.set_rule_closed(rule_id, True)

        summary = svc.get_year_summary(2026)
        assert summary["closed"] == 1
        assert summary["over"] == 0
        assert summary["on_track"] == 1
        assert summary["biggest_overspend"] is None
        assert summary["total_allocated"] == 26000.0
        assert summary["total_spent"] == 7000.0

    def test_closed_rule_still_claims_its_tags(self, db_session):
        """Mutual exclusion with monthly rules survives the close.

        A closed envelope's spend must not silently reappear inside the
        monthly budget, so the rule goes on owning its ``(category, tag)``.
        """
        from backend.services.budget import MonthlyBudgetService

        svc, rule_id = self._service_with_rule(db_session)
        svc.set_rule_closed(rule_id, True)

        monthly = MonthlyBudgetService(db_session)
        monthly.create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 3, 2026)
        with pytest.raises(ValidationException, match="Insurance"):
            monthly.create_rule("Car M", 500.0, "Transport", ["Insurance"], 3, 2026)

    def test_carry_forward_reopens_the_copy(self, db_session, monkeypatch):
        """Next year's copy of a closed envelope starts open — it is a new year."""
        import backend.services.budget.yearly as mod

        svc, rule_id = self._service_with_rule(db_session)
        svc.set_rule_closed(rule_id, True)

        monkeypatch.setattr(mod, "_today", lambda: date(2027, 1, 1))
        assert svc.auto_carry_forward(2027)["copied_from"] == 2026
        copied = svc.get_year_rules(2027)
        assert not copied.empty
        assert [
            svc.rule_is_closed(row) for _, row in copied.iterrows()
        ] == [False] * len(copied)

    def test_closing_a_monthly_id_is_not_found(self, db_session):
        """The yearly close endpoint must never reach a monthly rule."""
        from backend.errors import EntityNotFoundException
        from backend.services.budget import MonthlyBudgetService

        monthly = MonthlyBudgetService(db_session)
        monthly.create_rule("Total Budget", 9999.0, "Total Budget", ["all_tags"], 5, 2026)
        rid = int(monthly.get_month_rules(2026, 5).iloc[0]["id"])

        svc, _ = self._service_with_rule(db_session)
        with pytest.raises(EntityNotFoundException, match="yearly"):
            svc.set_rule_closed(rid, True)
