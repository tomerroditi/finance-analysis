"""Tests for the /api/transactions API endpoints."""

import pytest
from unittest.mock import patch, MagicMock

from backend.errors import (
    EntityNotFoundException,
    ForbiddenException,
    ValidationException,
)


class TestTransactionsRoutes:
    """Tests for transaction API endpoints."""

    def test_get_transactions(self, test_client, seed_base_transactions):
        """GET /api/transactions returns 200 with transaction list."""
        response = test_client.get("/api/transactions/")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)
        assert len(data) > 0

    def test_get_transactions_list_shape(
        self, test_client, seed_base_transactions, seed_split_transactions
    ):
        """The list carries no audit timestamps, nulls for missing values, plain dates."""
        response = test_client.get("/api/transactions/")
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("application/json")
        data = response.json()
        assert all("created_at" not in tx and "updated_at" not in tx for tx in data)
        assert all(tx["source"] != "insurance_transactions" for tx in data)
        assert all(len(tx["date"]) == 10 for tx in data)
        parts = [tx for tx in data if tx["split_id"] is not None]
        assert parts and all(tx["parent_unique_id"] is not None for tx in parts)
        whole = [tx for tx in data if tx["split_id"] is None]
        assert whole and all(tx["parent_amount"] is None for tx in whole)

    def test_get_transactions_filter_service(self, test_client, seed_base_transactions):
        """GET /api/transactions?service=credit_cards filters correctly."""
        response = test_client.get("/api/transactions/?service=credit_cards")
        assert response.status_code == 200
        data = response.json()
        assert len(data) > 0
        # All returned should be from credit card source
        for tx in data:
            assert tx["source"] == "credit_card_transactions"

    def test_create_cash_transaction(self, test_client):
        """POST /api/transactions creates cash transaction."""
        payload = {
            "date": "2024-06-01",
            "description": "Test cash purchase",
            "amount": -50.0,
            "account_name": "Wallet",
            "service": "cash",
        }
        response = test_client.post("/api/transactions/", json=payload)
        assert response.status_code == 200
        assert response.json()["status"] == "success"
        # Verify it was created
        get_response = test_client.get("/api/transactions/?service=cash")
        data = get_response.json()
        assert any(t["description"] == "Test cash purchase" for t in data)

    def test_create_transaction_invalid_service(self, test_client):
        """POST /api/transactions with invalid service returns 400."""
        # service must be 'cash' or 'manual_investments'
        payload = {
            "date": "2024-06-01",
            "description": "Bad transaction",
            "amount": -50.0,
            "account_name": "Test",
            "service": "credit_cards",
        }
        response = test_client.post("/api/transactions/", json=payload)
        assert response.status_code == 400

    def test_update_transaction_category(self, test_client, seed_base_transactions):
        """PUT /api/transactions/{id} updates transaction category."""
        # Get a transaction first
        get_resp = test_client.get("/api/transactions/?service=credit_cards")
        tx = get_resp.json()[0]
        uid = tx["unique_id"]
        response = test_client.put(
            f"/api/transactions/{uid}",
            json={
                "category": "Entertainment",
                "tag": "Movies",
                "source": "credit_card_transactions",
            },
        )
        assert response.status_code == 200
        assert response.json()["status"] == "success"

        persisted = test_client.get(
            f"/api/transactions/{uid}", params={"source": "credit_card_transactions"}
        ).json()
        assert (persisted["category"], persisted["tag"]) == ("Entertainment", "Movies")

    def test_note_round_trips_and_clears(self, test_client, seed_base_transactions):
        """PUT with only a note writes it; the list serves it; "" clears it."""
        tx = test_client.get("/api/transactions/?service=credit_cards").json()[0]
        uid = tx["unique_id"]
        assert tx["note"] is None

        response = test_client.put(
            f"/api/transactions/{uid}",
            json={"note": "Team lunch, expensed", "source": "credit_card_transactions"},
        )
        assert response.status_code == 200
        assert response.json()["status"] == "success"

        listed = {
            t["unique_id"]: t
            for t in test_client.get("/api/transactions/?service=credit_cards").json()
        }
        assert listed[uid]["note"] == "Team lunch, expensed"
        assert (listed[uid]["category"], listed[uid]["tag"]) == (
            tx["category"],
            tx["tag"],
        )

        test_client.put(
            f"/api/transactions/{uid}",
            json={"note": "", "source": "credit_card_transactions"},
        )
        persisted = test_client.get(
            f"/api/transactions/{uid}", params={"source": "credit_card_transactions"}
        ).json()
        assert persisted["note"] is None

    def test_note_over_the_limit_is_a_400(self, test_client, seed_base_transactions):
        """A note longer than 100 characters is refused, not truncated."""
        uid = test_client.get("/api/transactions/?service=credit_cards").json()[0][
            "unique_id"
        ]

        response = test_client.put(
            f"/api/transactions/{uid}",
            json={"note": "x" * 101, "source": "credit_card_transactions"},
        )

        assert response.status_code == 400

    def test_create_cash_transaction_with_a_note(self, test_client):
        """POST /api/transactions stores the note it is given."""
        payload = {
            "date": "2024-06-01",
            "description": "Noted cash purchase",
            "amount": -50.0,
            "account_name": "Wallet",
            "service": "cash",
            "note": "tip for the movers",
        }
        assert test_client.post("/api/transactions/", json=payload).status_code == 200

        created = [
            t
            for t in test_client.get("/api/transactions/?service=cash").json()
            if t["description"] == "Noted cash purchase"
        ]
        assert [t["note"] for t in created] == ["tip for the movers"]

    def test_update_cash_transaction_account_name(self, test_client):
        """PUT /api/transactions/{id} updates cash transaction account_name."""
        # Create a cash transaction first
        create_resp = test_client.post(
            "/api/transactions/",
            json={
                "date": "2024-06-01",
                "description": "Test account update",
                "amount": -30.0,
                "account_name": "Wallet A",
                "service": "cash",
            },
        )
        assert create_resp.status_code == 200

        # Get the transaction to find its ID
        get_resp = test_client.get("/api/transactions/?service=cash")
        txs = get_resp.json()
        tx = next((t for t in txs if t.get("description") == "Test account update"), None)
        assert tx is not None
        uid = tx["unique_id"]

        # Update the account_name
        response = test_client.put(
            f"/api/transactions/{uid}",
            json={
                "account_name": "Wallet B",
                "source": "cash_transactions",
            },
        )
        assert response.status_code == 200
        assert response.json()["status"] == "success"

        # Verify the update was applied
        get_resp2 = test_client.get(
            f"/api/transactions/{uid}", params={"source": "cash_transactions"}
        )
        assert get_resp2.status_code == 200
        updated_tx = get_resp2.json()
        assert updated_tx["account_name"] == "Wallet B"

    def test_delete_cash_transaction(self, test_client):
        """DELETE /api/transactions/{id} deletes cash transaction."""
        # Create one first
        test_client.post(
            "/api/transactions/",
            json={
                "date": "2024-06-01",
                "description": "To be deleted",
                "amount": -10.0,
                "account_name": "Wallet",
                "service": "cash",
            },
        )
        # Find it
        txns = test_client.get("/api/transactions/?service=cash").json()
        cash_tx = next(t for t in txns if t["description"] == "To be deleted")
        uid = cash_tx["unique_id"]
        response = test_client.delete(
            f"/api/transactions/{uid}?source=cash_transactions"
        )
        assert response.status_code == 200

        remaining = test_client.get("/api/transactions/?service=cash").json()
        assert not any(t["unique_id"] == uid for t in remaining)
        assert test_client.get(
            f"/api/transactions/{uid}", params={"source": "cash_transactions"}
        ).status_code == 404

    def test_delete_scraped_transaction_forbidden(
        self, test_client, seed_base_transactions
    ):
        """DELETE /api/transactions/{id} for scraped source returns 403."""
        txns = test_client.get("/api/transactions/?service=credit_cards").json()
        uid = txns[0]["unique_id"]
        response = test_client.delete(
            f"/api/transactions/{uid}?source=credit_card_transactions"
        )
        assert response.status_code == 403

    def test_split_transaction(self, test_client, seed_base_transactions):
        """POST /api/transactions/{id}/split creates splits."""
        txns = test_client.get("/api/transactions/?service=credit_cards").json()
        # Find one with known amount
        tx = next(t for t in txns if abs(t["amount"]) > 100)
        uid = tx["unique_id"]
        amt = abs(tx["amount"])
        response = test_client.post(
            f"/api/transactions/{uid}/split",
            json={
                "source": "credit_card_transactions",
                "splits": [
                    {"amount": -(amt / 2), "category": "Food", "tag": "Groceries"},
                    {"amount": -(amt / 2), "category": "Transport", "tag": "Gas"},
                ],
            },
        )
        assert response.status_code == 200

        after = test_client.get("/api/transactions/?service=credit_cards").json()
        children = [t for t in after if t.get("split_id") is not None]
        assert sorted(c["amount"] for c in children) == [-(amt / 2), -(amt / 2)]
        assert {c["category"] for c in children} == {"Food", "Transport"}
        # The parent is out of the merged view, replaced by its slices.
        assert not any(t["unique_id"] == uid for t in after)

    def test_bulk_tag(self, test_client, seed_untagged_transactions):
        """POST /api/transactions/bulk-tag tags multiple transactions."""
        txns = test_client.get("/api/transactions/?service=credit_cards").json()
        untagged = [t for t in txns if t.get("category") is None]
        assert len(untagged) >= 2, "seed_untagged_transactions seeds 4 untagged CC rows"
        ids = [t["unique_id"] for t in untagged[:2]]
        response = test_client.post(
            "/api/transactions/bulk-tag",
            json={
                "transaction_ids": ids,
                "source": "credit_card_transactions",
                "category": "Food",
                "tag": "Groceries",
            },
        )
        assert response.status_code == 200

        after = test_client.get("/api/transactions/?service=credit_cards").json()
        tagged = [t for t in after if t["unique_id"] in ids]
        assert len(tagged) == 2
        assert all((t["category"], t["tag"]) == ("Food", "Groceries") for t in tagged)

    def test_get_transaction_by_id(self, test_client, seed_base_transactions):
        """GET /api/transactions/{id} returns the row from the requested source table."""
        cc_txns = test_client.get("/api/transactions/?service=credit_cards").json()
        uid = min(t["unique_id"] for t in cc_txns)
        response = test_client.get(
            f"/api/transactions/{uid}", params={"source": "credit_card_transactions"}
        )
        assert response.status_code == 200
        data = response.json()
        assert data["unique_id"] == uid
        assert data["source"] == "credit_card_transactions"

    def test_get_transaction_by_id_requires_source(self, test_client, seed_base_transactions):
        """GET /api/transactions/{id} without a source param is a validation error."""
        response = test_client.get("/api/transactions/1")
        assert response.status_code == 422

    def test_get_transaction_not_found(self, test_client, seed_base_transactions):
        """GET /api/transactions/{id} for non-existent ID returns 404.

        """
        response = test_client.get(
            "/api/transactions/99999", params={"source": "bank_transactions"}
        )
        assert response.status_code == 404

    def test_get_latest_date(self, test_client, seed_base_transactions):
        """GET /api/transactions/latest-date returns the latest transaction date.

        The literal ``/latest-date`` route is registered before the
        ``/{transaction_id}`` path-param route so it is not shadowed (FastAPI
        matches in registration order with ``redirect_slashes=False``).
        """
        response = test_client.get("/api/transactions/latest-date")
        assert response.status_code == 200
        body = response.json()
        assert "latest_date" in body
        # get_latest_data_date returns the *minimum* of each table's latest
        # date (so all sources have data up to at least this point); for the
        # seeded data that is 2024-03-10.
        assert body["latest_date"].startswith("2024-03-10")

    def test_get_uncategorized_count(
        self, test_client, seed_base_transactions, seed_untagged_transactions
    ):
        """GET /api/transactions/uncategorized-count returns a non-zero count.

        The literal ``/uncategorized-count`` route is registered before the
        ``/{transaction_id}`` path-param route so it is not shadowed (same
        ordering concern as ``/latest-date``).
        """
        response = test_client.get("/api/transactions/uncategorized-count")
        assert response.status_code == 200
        body = response.json()
        assert isinstance(body["count"], int)
        assert body["count"] == len(seed_untagged_transactions)

    def test_get_uncategorized_count_empty_db(self, test_client):
        """GET /api/transactions/uncategorized-count returns 0 on a fresh DB."""
        response = test_client.get("/api/transactions/uncategorized-count")
        assert response.status_code == 200
        assert response.json() == {"count": 0}


class TestTransactionsRoutesErrors:
    """Tests for error handling in transaction route endpoints."""

    # -- POST / error paths --

    @pytest.mark.parametrize(
        "service_method, http_method, url, body",
        [
            (
                "create_transaction",
                "post",
                "/api/transactions/",
                {
                    "date": "2024-01-01",
                    "description": "Test",
                    "amount": -50.0,
                    "account_name": "Cash",
                    "service": "invalid",
                },
            ),
            (
                "update_transaction",
                "put",
                "/api/transactions/1",
                {
                    "category": "Food",
                    "tag": "Groceries",
                    "source": "credit_card_transactions",
                },
            ),
            (
                "split_transaction",
                "post",
                "/api/transactions/1/split",
                {
                    "source": "credit_card_transactions",
                    "splits": [
                        {"amount": -25.0, "category": "Food", "tag": "Groceries"},
                        {"amount": -25.0, "category": "Transport", "tag": "Gas"},
                    ],
                },
            ),
            (
                "revert_split",
                "delete",
                "/api/transactions/1/split?source=credit_card_transactions",
                None,
            ),
            (
                "bulk_tag_transactions",
                "post",
                "/api/transactions/bulk-tag",
                {
                    "transaction_ids": [1, 2],
                    "source": "credit_card_transactions",
                    "category": "Food",
                    "tag": "Groceries",
                },
            ),
            (
                "update_tagging_by_id",
                "put",
                "/api/transactions/1/tag?category=Food&tag=Groceries&service=credit_cards",
                None,
            ),
        ],
        ids=["create", "update", "split", "revert-split", "bulk-tag", "legacy-tag"],
    )
    def test_service_validation_error_returns_400(
        self, test_client, service_method, http_method, url, body
    ):
        """Verify a ValidationException from the service maps to 400 with its message."""
        with patch("backend.routes.transactions.TransactionsService") as mock_cls:
            mock_svc = MagicMock()
            mock_cls.return_value = mock_svc
            getattr(mock_svc, service_method).side_effect = ValidationException(
                "Bad input"
            )
            kwargs = {"json": body} if body is not None else {}
            response = getattr(test_client, http_method)(url, **kwargs)
            assert response.status_code == 400
            assert "Bad input" in response.json()["detail"]

    def test_create_transaction_runtime_error(self, test_client_no_raise):
        """Verify a RuntimeError 500s without echoing the exception text.

        The message can carry SQL fragments, file paths, or credential
        values, so the global handler keeps the response body opaque and
        the detail goes to the server log instead.
        """
        with patch("backend.routes.transactions.TransactionsService") as mock_cls:
            mock_svc = MagicMock()
            mock_cls.return_value = mock_svc
            mock_svc.create_transaction.side_effect = RuntimeError("DB write failed")
            response = test_client_no_raise.post(
                "/api/transactions/",
                json={
                    "date": "2024-01-01",
                    "description": "Test",
                    "amount": -50.0,
                    "account_name": "Cash",
                    "service": "cash",
                },
            )
            assert response.status_code == 500
            assert response.json()["detail"] == "Internal server error"
            assert "DB write failed" not in response.text

    def test_internal_value_error_is_not_a_400(self, test_client_no_raise):
        """Verify a bare ValueError from the service is an opaque 500, not a 400.

        Routes no longer translate ``ValueError``: an internal (e.g. pandas)
        ``ValueError`` is a server bug, and echoing its text as a 400 would
        both misreport it and leak its message.
        """
        with patch("backend.routes.transactions.TransactionsService") as mock_cls:
            mock_svc = MagicMock()
            mock_cls.return_value = mock_svc
            mock_svc.update_transaction.side_effect = ValueError("secret detail")
            response = test_client_no_raise.put(
                "/api/transactions/1",
                json={"category": "Food", "source": "credit_card_transactions"},
            )
        assert response.status_code == 500
        assert "secret detail" not in response.text

    # -- PUT /{unique_id} error path --

    def test_update_transaction_internal_error(self, test_client):
        """Verify unexpected exceptions propagate out of the route (no try/except)."""
        with patch("backend.routes.transactions.TransactionsService") as mock_cls:
            mock_svc = MagicMock()
            mock_cls.return_value = mock_svc
            mock_svc.update_transaction.side_effect = RuntimeError("Update crashed")
            with pytest.raises(RuntimeError, match="Update crashed"):
                test_client.put(
                    "/api/transactions/1",
                    json={
                        "category": "Food",
                        "tag": "Groceries",
                        "source": "credit_card_transactions",
                    },
                )

    # -- DELETE /{unique_id} error paths --

    def test_delete_transaction_permission_error(self, test_client):
        """Verify 403 when delete_transaction raises ForbiddenException."""
        with patch("backend.routes.transactions.TransactionsService") as mock_cls:
            mock_svc = MagicMock()
            mock_cls.return_value = mock_svc
            mock_svc.delete_transaction.side_effect = ForbiddenException(
                "Cannot delete scraped transactions"
            )
            response = test_client.delete(
                "/api/transactions/1?source=credit_card_transactions"
            )
            assert response.status_code == 403
            assert "Cannot delete" in response.json()["detail"]

    def test_delete_transaction_not_found(self, test_client):
        """Verify 404 when delete_transaction raises EntityNotFoundException."""
        with patch("backend.routes.transactions.TransactionsService") as mock_cls:
            mock_svc = MagicMock()
            mock_cls.return_value = mock_svc
            mock_svc.delete_transaction.side_effect = EntityNotFoundException(
                "Transaction not found"
            )
            response = test_client.delete(
                "/api/transactions/99999?source=cash_transactions"
            )
            assert response.status_code == 404
            assert "not found" in response.json()["detail"]

class TestTransactionsRoutesAdditional:
    """Tests for additional and legacy transaction route endpoints."""

    # -- PUT /{transaction_id}/tag legacy endpoint --

    def test_update_transaction_tag_success(self, test_client):
        """Verify legacy PUT /{id}/tag endpoint returns success."""
        with patch("backend.routes.transactions.TransactionsService") as mock_cls:
            mock_svc = MagicMock()
            mock_cls.return_value = mock_svc
            mock_svc.update_tagging_by_id.return_value = 0
            response = test_client.put(
                "/api/transactions/1/tag?category=Food&tag=Groceries&service=credit_cards"
            )
            assert response.status_code == 200
            assert response.json()["status"] == "success"
            mock_svc.update_tagging_by_id.assert_called_once_with(
                "credit_cards", "1", "Food", "Groceries"
            )

    # -- GET / internal error --

    def test_get_transactions_internal_error(self, test_client):
        """Verify unexpected exceptions propagate out of the GET route (no try/except)."""
        with patch(
            "backend.routes.transactions.TransactionsService"
        ) as mock_cls:
            mock_svc = MagicMock()
            mock_cls.return_value = mock_svc
            mock_svc.get_transactions_list.side_effect = RuntimeError("Read failed")
            with pytest.raises(RuntimeError, match="Read failed"):
                test_client.get("/api/transactions/")
