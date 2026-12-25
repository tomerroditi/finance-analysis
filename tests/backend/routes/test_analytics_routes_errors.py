"""Tests for error/negative paths in the /api/analytics API endpoints."""

import pytest


class TestAnalyticsRoutesErrors:
    """Tests for analytics endpoints with invalid inputs and error conditions."""

    @pytest.mark.parametrize(
        "path",
        [
            "/api/analytics/net-balance-over-time",
            "/api/analytics/income-expenses-over-time",
            "/api/analytics/net-worth-over-time",
        ],
    )
    def test_time_series_empty_db_returns_empty_list(self, test_client, path):
        """Verify the over-time series endpoints return an empty list with no data."""
        response = test_client.get(path)
        assert response.status_code == 200
        assert response.json() == []

    def test_get_monthly_expenses_empty(self, test_client):
        """Verify monthly-expenses returns empty structure with no data."""
        response = test_client.get("/api/analytics/monthly-expenses")
        assert response.status_code == 200
        data = response.json()
        assert "months" in data
        assert data["months"] == []
