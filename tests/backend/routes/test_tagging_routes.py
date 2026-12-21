"""Tests for the /api/tagging API endpoints."""

import pytest
from sqlalchemy import select

import backend.services.tagging_service as ts
from backend.models.budget import BudgetRule
from backend.models.category import Category


@pytest.fixture(autouse=True)
def seed_route_categories(db_session):
    """Seed categories into the DB and reset cache for each route test."""
    ts._categories_cache = {}
    categories = {
        "Food": ["Groceries", "Restaurants"],
        "Transport": ["Gas", "Public Transport"],
        "Entertainment": ["Cinema", "Streaming"],
        "Salary": [],
        "Other Income": [],
        "Investments": [],
        "Ignore": [],
        "Liabilities": [],
        "Credit Cards": [],
        "Housing": ["Rent", "Utilities"],
    }
    for name, tags in categories.items():
        db_session.add(Category(name=name, tags=tags))
    db_session.commit()
    yield
    ts._categories_cache = {}


class TestTaggingRoutes:
    """Tests for category and tag management endpoints."""

    def test_get_categories(self, test_client):
        """GET /api/tagging/categories returns categories dict."""
        response = test_client.get("/api/tagging/categories")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, dict)
        assert "Food" in data
        assert "Groceries" in data["Food"]
        assert "Transport" in data

    def test_add_category(self, test_client):
        """POST /api/tagging/categories adds a new category."""
        response = test_client.post(
            "/api/tagging/categories",
            json={"name": "Health", "tags": ["Doctor", "Pharmacy"]},
        )
        assert response.status_code == 200
        assert response.json()["status"] == "success"
        # Verify the category was added
        get_resp = test_client.get("/api/tagging/categories")
        data = get_resp.json()
        assert "Health" in data
        assert "Doctor" in data["Health"]

    def test_add_category_duplicate(self, test_client):
        """POST /api/tagging/categories with an existing name returns 400."""
        response = test_client.post(
            "/api/tagging/categories",
            json={"name": "Food", "tags": []},
        )
        assert response.status_code == 400
        assert "Cannot add category 'Food'" in response.json()["detail"]
        # The existing category is untouched.
        assert test_client.get("/api/tagging/categories").json()["Food"] == [
            "Groceries",
            "Restaurants",
        ]

    def test_delete_category(self, test_client, db_session):
        """DELETE /api/tagging/categories/{name} deletes it and untags its rows."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id="bank_del_cat",
                date="2024-01-05",
                provider="hapoalim",
                account_name="Checking",
                description="Cinema ticket",
                amount=-40.0,
                category="Entertainment",
                tag="Cinema",
                source="bank_transactions",
            )
        )
        db_session.commit()

        response = test_client.delete("/api/tagging/categories/Entertainment")
        assert response.status_code == 200
        assert response.json()["status"] == "success"
        # Verify it was deleted
        get_resp = test_client.get("/api/tagging/categories")
        assert "Entertainment" not in get_resp.json()

        db_session.expire_all()
        row = db_session.execute(
            select(BankTransaction).where(BankTransaction.id == "bank_del_cat")
        ).scalar_one()
        assert row.category is None
        assert row.tag is None

    def test_create_tag(self, test_client):
        """POST /api/tagging/tags adds tag to category."""
        response = test_client.post(
            "/api/tagging/tags",
            json={"category": "Food", "name": "Delivery"},
        )
        assert response.status_code == 200
        assert response.json()["status"] == "success"
        # Verify the tag was added
        get_resp = test_client.get("/api/tagging/categories")
        assert "Delivery" in get_resp.json()["Food"]

    def test_delete_tag(self, test_client, db_session):
        """DELETE /api/tagging/tags removes tag and untags rows."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id="bank_del_tag",
                date="2024-01-05",
                provider="hapoalim",
                account_name="Checking",
                description="Shufersal",
                amount=-40.0,
                category="Food",
                tag="Groceries",
                source="bank_transactions",
            )
        )
        db_session.commit()

        response = test_client.delete(
            "/api/tagging/tags", params={"category": "Food", "name": "Groceries"}
        )
        assert response.status_code == 200
        assert response.json()["status"] == "success"
        # Verify the tag was removed
        get_resp = test_client.get("/api/tagging/categories")
        assert "Groceries" not in get_resp.json()["Food"]

        db_session.expire_all()
        row = db_session.execute(
            select(BankTransaction).where(BankTransaction.id == "bank_del_tag")
        ).scalar_one()
        assert row.category is None
        assert row.tag is None

    def test_relocate_tag(self, test_client, db_session):
        """POST /api/tagging/tags/relocate moves the tag and re-categorises rows."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id="bank_reloc",
                date="2024-01-05",
                provider="hapoalim",
                account_name="Checking",
                description="Dinner out",
                amount=-120.0,
                category="Food",
                tag="Restaurants",
                source="bank_transactions",
            )
        )
        db_session.commit()

        response = test_client.post(
            "/api/tagging/tags/relocate",
            json={
                "old_category": "Food",
                "new_category": "Entertainment",
                "tag": "Restaurants",
            },
        )
        assert response.status_code == 200
        assert response.json()["status"] == "success"
        # Verify the tag moved
        get_resp = test_client.get("/api/tagging/categories")
        data = get_resp.json()
        assert "Restaurants" not in data["Food"]
        assert "Restaurants" in data["Entertainment"]

        db_session.expire_all()
        row = db_session.execute(
            select(BankTransaction).where(BankTransaction.id == "bank_reloc")
        ).scalar_one()
        assert row.category == "Entertainment"
        assert row.tag == "Restaurants"

    def test_get_category_icons(self, test_client, db_session):
        """GET /api/tagging/icons returns icon mapping."""
        from sqlalchemy import select

        food = db_session.execute(
            select(Category).where(Category.name == "Food")
        ).scalar_one()
        food.icon = "utensils"
        transport = db_session.execute(
            select(Category).where(Category.name == "Transport")
        ).scalar_one()
        transport.icon = "car"
        db_session.commit()
        ts._categories_cache = {}

        response = test_client.get("/api/tagging/icons")
        assert response.status_code == 200
        data = response.json()
        assert data["Food"] == "utensils"
        assert data["Transport"] == "car"

    def test_update_category_icon(self, test_client):
        """PUT /api/tagging/icons/{category} updates icon."""
        response = test_client.put("/api/tagging/icons/Food?icon=pizza")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "success"
        assert data["changed"] is True


class TestCategoryUsageRoute:
    """Tests for GET /tagging/categories/usage.

    The file-level ``seed_route_categories`` fixture (autouse) already seeds
    categories for every test here, so these don't request the brief's
    ``seed_categories`` fixture on top -- doing so double-inserts and trips
    the ``categories.name`` unique constraint.
    """

    def test_returns_an_entry_per_category(self, test_client):
        """Every category appears in the usage response."""
        response = test_client.get("/api/tagging/categories/usage")

        assert response.status_code == 200
        body = response.json()
        categories = test_client.get("/api/tagging/categories").json()
        assert set(body) == set(categories)

    def test_entry_shape(self, test_client):
        """Each entry carries last_used and unused."""
        response = test_client.get("/api/tagging/categories/usage")

        entry = next(iter(response.json().values()))
        assert set(entry) == {"last_used", "unused"}
        assert isinstance(entry["unused"], bool)

    def test_freshly_seeded_categories_are_not_unused(self, test_client):
        """Categories created just now are inside the creation grace."""
        body = test_client.get("/api/tagging/categories/usage").json()

        assert all(entry["unused"] is False for entry in body.values())


class TestTaggingRoutesRejections:
    """A service that refuses the change becomes a 4xx, never a silent 200.

    The routes used to swallow every rejection and answer ``{"status":
    "success"}``, so a duplicate name, a protected category or an unknown tag
    all looked like they had worked. Each rejection now maps to 400
    (validation) or 404 (missing entity), and nothing in the DB changes.
    """

    @pytest.mark.parametrize("name", ["   ", "", "Food;Drink"])
    def test_add_category_invalid_name_is_400(self, test_client, name):
        """A blank or ``;``-containing category name is rejected with 400."""
        before = test_client.get("/api/tagging/categories").json()
        response = test_client.post(
            "/api/tagging/categories", json={"name": name, "tags": []}
        )
        assert response.status_code == 400
        assert "Cannot add category" in response.json()["detail"]
        assert test_client.get("/api/tagging/categories").json() == before

    def test_add_category_with_invalid_tag_is_400(self, test_client):
        """A ``;`` inside one of the tags rejects the whole category."""
        before = test_client.get("/api/tagging/categories").json()
        response = test_client.post(
            "/api/tagging/categories",
            json={"name": "Health", "tags": ["Doctor", "Dentist;Ortho"]},
        )
        assert response.status_code == 400
        assert test_client.get("/api/tagging/categories").json() == before

    def test_delete_protected_category_is_400(self, test_client):
        """A protected category cannot be deleted and survives the request."""
        response = test_client.delete("/api/tagging/categories/Salary")
        assert response.status_code == 400
        assert "protected" in response.json()["detail"]
        assert "Salary" in test_client.get("/api/tagging/categories").json()

    def test_delete_unknown_category_is_404(self, test_client, db_session):
        """Deleting a category that does not exist is 404 and touches no rows."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id="bank_keep",
                date="2024-01-05",
                provider="hapoalim",
                account_name="Checking",
                description="Shufersal",
                amount=-40.0,
                category="Food",
                tag="Groceries",
                source="bank_transactions",
            )
        )
        db_session.commit()

        response = test_client.delete("/api/tagging/categories/DoesNotExist")
        assert response.status_code == 404
        assert "not found" in response.json()["detail"]

        db_session.expire_all()
        row = db_session.execute(
            select(BankTransaction).where(BankTransaction.id == "bank_keep")
        ).scalar_one()
        assert (row.category, row.tag) == ("Food", "Groceries")

    def test_create_tag_in_unknown_category_is_404(self, test_client):
        """Adding a tag under a category that does not exist is 404."""
        response = test_client.post(
            "/api/tagging/tags", json={"category": "Nope", "name": "Snacks"}
        )
        assert response.status_code == 404
        assert "not found" in response.json()["detail"]

    @pytest.mark.parametrize("name", ["Groceries", "  ", "Snacks;Sweets"])
    def test_create_duplicate_or_invalid_tag_is_400(self, test_client, name):
        """A duplicate, blank or ``;``-containing tag name is rejected with 400."""
        response = test_client.post(
            "/api/tagging/tags", json={"category": "Food", "name": name}
        )
        assert response.status_code == 400
        assert "Cannot add tag" in response.json()["detail"]
        assert test_client.get("/api/tagging/categories").json()["Food"] == [
            "Groceries",
            "Restaurants",
        ]

    def test_delete_unknown_tag_is_404(self, test_client):
        """Deleting a tag the category does not have is 404, category untouched."""
        response = test_client.delete(
            "/api/tagging/tags", params={"category": "Food", "name": "DoesNotExist"}
        )
        assert response.status_code == 404
        assert "not found" in response.json()["detail"]
        assert test_client.get("/api/tagging/categories").json()["Food"] == [
            "Groceries",
            "Restaurants",
        ]

    @pytest.mark.parametrize(
        "old_category, new_category, tag",
        [
            ("Nope", "Transport", "Groceries"),
            ("Food", "Nope", "Groceries"),
            ("Food", "Transport", "DoesNotExist"),
        ],
        ids=["unknown-old", "unknown-new", "unknown-tag"],
    )
    def test_relocate_unknown_entity_is_404(
        self, test_client, db_session, old_category, new_category, tag
    ):
        """A missing category or tag makes a relocate 404 and changes no row."""
        from backend.models.transaction import BankTransaction

        db_session.add(
            BankTransaction(
                id="bank_reloc_fail",
                date="2024-01-05",
                provider="hapoalim",
                account_name="Checking",
                description="Shufersal",
                amount=-40.0,
                category="Food",
                tag="Groceries",
                source="bank_transactions",
            )
        )
        db_session.commit()

        response = test_client.post(
            "/api/tagging/tags/relocate",
            json={
                "old_category": old_category,
                "new_category": new_category,
                "tag": tag,
            },
        )
        assert response.status_code == 404

        db_session.expire_all()
        row = db_session.execute(
            select(BankTransaction).where(BankTransaction.id == "bank_reloc_fail")
        ).scalar_one()
        assert (row.category, row.tag) == ("Food", "Groceries")

    def test_relocate_tag_to_its_own_category_is_400(self, test_client):
        """Moving a tag to the category it already lives in is rejected."""
        response = test_client.post(
            "/api/tagging/tags/relocate",
            json={
                "old_category": "Food",
                "new_category": "Food",
                "tag": "Groceries",
            },
        )
        assert response.status_code == 400
        assert "itself" in response.json()["detail"]

    def test_delete_or_relocate_a_liability_tag_is_400(self, test_client, db_session):
        """A tag a liability tracks can be neither deleted nor moved."""
        from backend.repositories.liabilities_repository import (
            LiabilitiesRepository,
        )

        test_client.post(
            "/api/tagging/tags", json={"category": "Liabilities", "name": "Car Loan"}
        )
        LiabilitiesRepository(db_session).create_liability(
            name="Car",
            tag="Car Loan",
            principal_amount=80_000,
            interest_rate=5.0,
            term_months=60,
            start_date="2024-01-01",
        )

        deleted = test_client.delete(
            "/api/tagging/tags", params={"category": "Liabilities", "name": "Car Loan"}
        )
        moved = test_client.post(
            "/api/tagging/tags/relocate",
            json={
                "old_category": "Liabilities",
                "new_category": "Housing",
                "tag": "Car Loan",
            },
        )

        assert deleted.status_code == 400
        assert moved.status_code == 400
        assert "'Car'" in deleted.json()["detail"]
        listing = test_client.get("/api/tagging/categories").json()
        assert "Car Loan" in listing["Liabilities"]


class TestRenameRoutes:
    """PUT /categories/{name} and PUT /tags/{category}/{name}."""

    def test_rename_category_cascades_to_listing(self, test_client):
        """A renamed category appears under its new (title-cased) name with its tags."""
        response = test_client.put("/api/tagging/categories/Food", json={"new_name": "groceries & dining"})
        assert response.status_code == 200
        categories = test_client.get("/api/tagging/categories").json()
        assert "Food" not in categories
        assert categories["Groceries & Dining"] == ["Groceries", "Restaurants"]

    @pytest.mark.parametrize(
        "old, new",
        [
            ("Salary", "Wages"),
            ("Nope", "Whatever"),
            ("Food", "Transport"),
            ("Food", "   "),
        ],
    )
    def test_rename_category_rejections_are_400(self, test_client, old, new):
        """Protected, missing, colliding and blank renames are all 400."""
        response = test_client.put(f"/api/tagging/categories/{old}", json={"new_name": new})
        assert response.status_code == 400
        assert "Cannot rename category" in response.json()["detail"]

    def test_rename_tag_cascades_to_listing(self, test_client):
        """A renamed tag is replaced in place in its category's tag list."""
        response = test_client.put(
            "/api/tagging/tags",
            json={"category": "Food", "name": "Groceries", "new_name": "supermarket"},
        )
        assert response.status_code == 200
        assert test_client.get("/api/tagging/categories").json()["Food"] == ["Supermarket", "Restaurants"]

    @pytest.mark.parametrize(
        "category, old, new",
        [
            ("Food", "Nope", "X"),
            ("Nope", "Groceries", "X"),
            ("Food", "Groceries", "Restaurants"),
            ("Food", "Groceries", ""),
        ],
    )
    def test_rename_tag_rejections_are_400(self, test_client, category, old, new):
        """Missing tag, missing category, collision and blank name are all 400."""
        response = test_client.put(
            "/api/tagging/tags",
            json={"category": category, "name": old, "new_name": new},
        )
        assert response.status_code == 400
        assert "Cannot rename tag" in response.json()["detail"]


class TestNamesWithSlashes:
    """A slash in a name is part of the name, not of the route."""

    def test_category_with_a_slash_can_be_renamed_and_deleted(self, test_client):
        """``Gas/Water`` answers to its own encoded name on every category route."""
        test_client.post("/api/tagging/categories", json={"name": "Gas/Water", "tags": []})

        icon = test_client.put(
            "/api/tagging/icons/Gas%2FWater", params={"icon": "drop"}
        )
        renamed = test_client.put(
            "/api/tagging/categories/Gas%2FWater", json={"new_name": "Heat/Water"}
        )
        deleted = test_client.delete("/api/tagging/categories/Heat%2FWater")

        assert [r.status_code for r in (icon, renamed, deleted)] == [200, 200, 200]
        assert "Heat/Water" not in test_client.get("/api/tagging/categories").json()

    def test_tag_with_a_slash_can_be_renamed_and_deleted(self, test_client):
        """A tag and its category may both carry a slash without being confused."""
        test_client.post(
            "/api/tagging/categories", json={"name": "Gas/Water", "tags": ["In/Out"]}
        )

        renamed = test_client.put(
            "/api/tagging/tags",
            json={"category": "Gas/Water", "name": "In/Out", "new_name": "Up/Down"},
        )
        assert renamed.status_code == 200
        assert test_client.get("/api/tagging/categories").json()["Gas/Water"] == [
            "Up/Down"
        ]

        deleted = test_client.delete(
            "/api/tagging/tags", params={"category": "Gas/Water", "name": "Up/Down"}
        )
        assert deleted.status_code == 200
        assert test_client.get("/api/tagging/categories").json()["Gas/Water"] == []


class TestDeletingTakesBudgetRulesAlong:
    """A budget rule never outlives the category or tag it budgets."""

    @staticmethod
    def _rule(db_session, category: str, tags: str, period_type: str) -> int:
        """Store one rule and return its id."""
        rule = BudgetRule(
            name=f"{category} {tags}",
            amount=100.0,
            category=category,
            tags=tags,
            year=None if period_type == "project" else 2026,
            month=3 if period_type == "monthly" else None,
            period_type=period_type,
        )
        db_session.add(rule)
        db_session.commit()
        return rule.id

    def test_deleting_a_category_deletes_its_rules_of_every_kind(
        self, test_client, db_session
    ):
        """Monthly, yearly and project rules on the category go; others stay."""
        for kind in ("monthly", "yearly", "project"):
            self._rule(db_session, "Food", "all_tags", kind)
        kept = self._rule(db_session, "Transport", "Gas", "monthly")

        assert test_client.delete("/api/tagging/categories/Food").status_code == 200

        db_session.expire_all()
        assert db_session.execute(select(BudgetRule.id)).scalars().all() == [kept]

    def test_deleting_a_tag_drops_it_from_its_rules(self, test_client, db_session):
        """A rule on that tag alone goes; one with other tags keeps those."""
        self._rule(db_session, "Food", "Groceries", "monthly")
        shared = self._rule(db_session, "Food", "Groceries;Restaurants", "monthly")

        response = test_client.delete(
            "/api/tagging/tags", params={"category": "Food", "name": "Groceries"}
        )

        assert response.status_code == 200
        db_session.expire_all()
        rules = db_session.execute(select(BudgetRule.id, BudgetRule.tags)).all()
        assert [tuple(r) for r in rules] == [(shared, "Restaurants")]


class TestCreditCardTagDiscovery:
    """POST /add-new-credit-card-tags."""

    def test_registers_each_card_account_as_a_tag(self, test_client, db_session):
        """Unique provider/account pairs from CC transactions become Credit Cards tags."""
        from backend.models.transaction import CreditCardTransaction

        for i, (provider, account) in enumerate([("isracard", "Main"), ("isracard", "Main"), ("max", "Joint")]):
            db_session.add(
                CreditCardTransaction(
                    id=f"cc_{i}",
                    date="2024-01-0" + str(i + 1),
                    provider=provider,
                    account_name=account,
                    description="x",
                    amount=-10.0,
                    source="credit_card_transactions",
                )
            )
        db_session.commit()

        response = test_client.post("/api/tagging/add-new-credit-card-tags")
        assert response.status_code == 200
        tags = test_client.get("/api/tagging/categories").json()["Credit Cards"]
        assert len(tags) == 2
        assert all(any(p in t.lower() for p in ("isracard", "max")) for t in tags)

        # Idempotent: a second discovery adds nothing.
        test_client.post("/api/tagging/add-new-credit-card-tags")
        assert test_client.get("/api/tagging/categories").json()["Credit Cards"] == tags

    def test_with_no_card_transactions_nothing_changes(self, test_client):
        """An empty CC table leaves the Credit Cards category empty."""
        response = test_client.post("/api/tagging/add-new-credit-card-tags")
        assert response.status_code == 200
        assert test_client.get("/api/tagging/categories").json()["Credit Cards"] == []
