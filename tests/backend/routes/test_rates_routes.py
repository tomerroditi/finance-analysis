"""Tests for the /api/rates API endpoints."""

from unittest.mock import MagicMock, patch

from backend.models.investment import Investment
from backend.models.transaction import ManualInvestmentTransaction


class TestRatesRoutes:
    """Tests for interest rate API endpoints."""

    def test_get_current_rates(self, test_client):
        """GET /api/rates/current returns the latest BoI rate and derived prime."""
        response = test_client.get("/api/rates/current")
        assert response.status_code == 200
        data = response.json()
        assert data["boi_rate"] is not None
        assert abs(data["prime"] - (data["boi_rate"] + 1.5)) < 1e-9
        assert data["as_of"] is not None

    def test_get_history_default_series(self, test_client):
        """GET /api/rates/history returns the seeded BoI series ascending."""
        response = test_client.get("/api/rates/history")
        assert response.status_code == 200
        data = response.json()
        assert len(data) > 20
        dates = [p["date"] for p in data]
        assert dates == sorted(dates)

    def test_get_history_prime_series(self, test_client):
        """GET /api/rates/history?series=prime returns BoI + 1.5."""
        boi = test_client.get("/api/rates/history?series=boi_rate").json()
        prime = test_client.get("/api/rates/history?series=prime").json()
        assert len(boi) == len(prime)
        assert abs(prime[0]["value"] - (boi[0]["value"] + 1.5)) < 1e-9

    def test_get_history_unknown_series_returns_400(self, test_client):
        """GET /api/rates/history with an unknown series returns 400."""
        response = test_client.get("/api/rates/history?series=libor")
        assert response.status_code == 400

    def test_refresh_unavailable_when_offline(self, test_client):
        """POST /api/rates/refresh degrades to status=unavailable on network failure."""
        with patch(
            "backend.services.rates_service.httpx.get",
            side_effect=OSError("offline"),
        ):
            response = test_client.post("/api/rates/refresh")
        assert response.status_code == 200
        assert response.json()["status"] == "unavailable"

    def test_refresh_updated_recalculates_prime_linked_investments(
        self, test_client, db_session
    ):
        """POST /api/rates/refresh recalculates prime-linked balances when a new rate lands."""
        investment = Investment(
            category="Investments",
            tag="Pakam",
            type="deposit",
            name="Pakam",
            interest_rate_type="prime_linked",
            rate_spread=-1.5,
            created_date="2024-01-15",
            is_closed=0,
        )
        deposit = ManualInvestmentTransaction(
            id="pakam_deposit",
            date="2024-01-15",
            provider="manual_investments",
            account_name="Pakam",
            description="Deposit",
            amount=-10000.0,
            category="Investments",
            tag="Pakam",
            source="manual_investment_transactions",
        )
        db_session.add_all([investment, deposit])
        db_session.commit()
        response = MagicMock()
        response.json.return_value = {"currentInterest": 3.75}

        with patch(
            "backend.services.rates_service.httpx.get", return_value=response
        ):
            result = test_client.post("/api/rates/refresh")

        assert result.status_code == 200
        body = result.json()
        assert body["status"] == "updated"
        assert body["investments_recalculated"] == 1
        balances = test_client.get(
            f"/api/investments/{investment.id}/balances"
        ).json()
        assert balances and {b["source"] for b in balances} == {"calculated"}
