"""Tests for the /api/investments API endpoints."""



class TestInvestmentsRoutes:
    """Tests for investment API endpoints."""

    def test_get_investments(self, test_client, seed_investments):
        """GET /api/investments/ returns investment list."""
        response = test_client.get("/api/investments/")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)
        # By default include_closed=False, so only open investments
        assert len(data) >= 1
        # The open one (stock fund) should be present
        names = [inv["name"] for inv in data]
        assert "Migdal S&P 500 Fund" in names

    def test_get_investments_include_closed(self, test_client, seed_investments):
        """GET /api/investments/?include_closed=true returns all investments."""
        response = test_client.get("/api/investments/?include_closed=true")
        assert response.status_code == 200
        data = response.json()
        assert len(data) >= 2
        names = [inv["name"] for inv in data]
        assert "Psagot Government Bond" in names

    def test_create_investment(self, test_client):
        """POST /api/investments/ creates a new investment."""
        payload = {
            "category": "Investments",
            "tag": "Stocks",
            "type": "stock",
            "name": "Test Fund",
        }
        response = test_client.post("/api/investments/", json=payload)
        assert response.status_code == 200
        assert response.json()["status"] == "success"

        # Verify it exists
        list_resp = test_client.get("/api/investments/")
        data = list_resp.json()
        assert any(inv["name"] == "Test Fund" for inv in data)

    def test_get_investment_by_id(self, test_client, seed_investments):
        """GET /api/investments/{id} returns single investment."""
        # Get list first to find a valid ID
        list_resp = test_client.get("/api/investments/?include_closed=true")
        investments = list_resp.json()
        inv_id = investments[0]["id"]

        response = test_client.get(f"/api/investments/{inv_id}")
        assert response.status_code == 200
        data = response.json()
        assert data["id"] == inv_id

    def test_update_investment(self, test_client, seed_investments):
        """PUT /api/investments/{id} updates investment."""
        list_resp = test_client.get("/api/investments/")
        inv_id = list_resp.json()[0]["id"]

        response = test_client.put(
            f"/api/investments/{inv_id}",
            json={"name": "Updated Fund Name"},
        )
        assert response.status_code == 200
        assert response.json()["status"] == "success"

        # Verify update
        get_resp = test_client.get(f"/api/investments/{inv_id}")
        assert get_resp.json()["name"] == "Updated Fund Name"

    def test_close_investment(self, test_client, seed_investments):
        """POST /api/investments/{id}/close closes investment."""
        list_resp = test_client.get("/api/investments/")
        inv_id = list_resp.json()[0]["id"]

        response = test_client.post(
            f"/api/investments/{inv_id}/close?closed_date=2024-06-01"
        )
        assert response.status_code == 200
        closed = test_client.get(f"/api/investments/{inv_id}").json()
        assert closed["is_closed"] == 1
        assert closed["closed_date"] == "2024-06-01"

    def test_reopen_investment(self, test_client, seed_investments):
        """POST /api/investments/{id}/reopen reopens investment."""
        # Get the closed bond fund
        list_resp = test_client.get("/api/investments/?include_closed=true")
        closed = [inv for inv in list_resp.json() if inv["is_closed"]]
        assert len(closed) > 0, "Need a closed investment to test reopen"
        inv_id = closed[0]["id"]

        response = test_client.post(f"/api/investments/{inv_id}/reopen")
        assert response.status_code == 200
        reopened = test_client.get(f"/api/investments/{inv_id}").json()
        assert reopened["is_closed"] == 0
        assert reopened["closed_date"] is None

    def test_delete_investment(self, test_client, seed_investments):
        """DELETE /api/investments/{id} removes investment."""
        list_resp = test_client.get("/api/investments/?include_closed=true")
        inv_id = list_resp.json()[0]["id"]

        response = test_client.delete(f"/api/investments/{inv_id}")
        assert response.status_code == 200
        assert test_client.get(f"/api/investments/{inv_id}").status_code == 404

    def test_get_portfolio_analysis(self, test_client, seed_investments):
        """GET /api/investments/analysis/portfolio returns portfolio metrics."""
        response = test_client.get("/api/investments/analysis/portfolio")
        assert response.status_code == 200
        data = response.json()
        assert "total_value" in data
        assert "total_profit" in data
        assert "portfolio_roi" in data
        assert "allocation" in data

    def test_update_investment_type_and_kh_fields(self, test_client, seed_investments):
        """Verify PUT accepts type plus the Keren Hishtalmut metadata fields."""
        list_resp = test_client.get("/api/investments/")
        inv_id = list_resp.json()[0]["id"]

        response = test_client.put(
            f"/api/investments/{inv_id}",
            json={
                "type": "hishtalmut",
                "commission_deposit": 1.5,
                "commission_management": 0.4,
                "liquidity_date": "2030-01-01",
            },
        )

        assert response.status_code == 200
        updated = test_client.get(f"/api/investments/{inv_id}").json()
        assert updated["type"] == "hishtalmut"
        assert updated["commission_deposit"] == 1.5
        assert updated["commission_management"] == 0.4
        assert updated["liquidity_date"] == "2030-01-01"

    def test_update_investment_accepts_genuine_zero_commission_deposit(
        self, test_client, seed_investments
    ):
        """Verify a PUT with commission_deposit=0 persists 0, not omitted.

        The route filters ``investment.model_dump()`` with
        ``if v is not None`` (not truthiness) specifically so a genuine 0%
        fee survives — a truthiness filter would silently drop it.
        """
        list_resp = test_client.get("/api/investments/")
        inv_id = list_resp.json()[0]["id"]

        response = test_client.put(
            f"/api/investments/{inv_id}",
            json={
                "type": "hishtalmut",
                "commission_deposit": 0,
                "commission_management": 0.4,
                "liquidity_date": "2030-01-01",
            },
        )

        assert response.status_code == 200
        updated = test_client.get(f"/api/investments/{inv_id}").json()
        assert updated["commission_deposit"] == 0
        assert updated["commission_management"] == 0.4

    def test_update_investment_null_clears_kh_fields(
        self, test_client, seed_investments
    ):
        """Verify null removes the date and fees, and omitted fields are kept."""
        inv_id = test_client.get("/api/investments/").json()[0]["id"]
        url = f"/api/investments/{inv_id}"
        test_client.put(
            url,
            json={
                "commission_deposit": 1.5,
                "commission_management": 0.4,
                "liquidity_date": "2030-01-01",
            },
        )
        name = test_client.get(url).json()["name"]

        response = test_client.put(
            url,
            json={"name": None, "liquidity_date": None, "commission_deposit": None},
        )

        assert response.status_code == 200
        updated = test_client.get(url).json()
        assert updated["liquidity_date"] is None
        assert updated["commission_deposit"] is None
        assert updated["commission_management"] == 0.4
        assert updated["name"] == name

    def test_balance_routes_reject_another_investments_snapshot(
        self, test_client, seed_investments
    ):
        """Verify a snapshot is 404 through any investment but its own."""
        investments = test_client.get(
            "/api/investments/", params={"include_closed": True}
        ).json()
        first = next(inv["id"] for inv in investments if inv["is_closed"])
        second = next(inv["id"] for inv in investments if not inv["is_closed"])
        test_client.post(
            f"/api/investments/{second}/balances",
            json={"date": "2024-06-01", "balance": 500.0},
        )
        before = test_client.get(f"/api/investments/{second}/balances").json()
        url = f"/api/investments/{first}/balances/{before[0]['id']}"

        assert test_client.put(url, json={"balance": 1.0}).status_code == 404
        assert test_client.delete(url).status_code == 404
        missing = f"/api/investments/{first}/balances/99999"
        assert test_client.put(missing, json={}).status_code == 404
        assert test_client.get(f"/api/investments/{second}/balances").json() == before

    def test_update_investment_rejects_malformed_liquidity_date(
        self, test_client, seed_investments
    ):
        """Verify a non-ISO liquidity_date is rejected before it is persisted."""
        list_resp = test_client.get("/api/investments/")
        inv_id = list_resp.json()[0]["id"]

        response = test_client.put(
            f"/api/investments/{inv_id}", json={"liquidity_date": "01/01/2030"}
        )

        assert response.status_code == 422
