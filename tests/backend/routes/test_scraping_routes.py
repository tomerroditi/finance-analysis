"""Tests for the /api/scraping API endpoints."""

import pytest
from unittest.mock import MagicMock


@pytest.fixture(autouse=True)
def mock_scraping(monkeypatch):
    """Mock ScrapingService to avoid real scraping subprocesses."""
    mock_service = MagicMock()
    mock_service.start_scraping_single.return_value = 42
    mock_service.get_scraping_status.return_value = {
        "status": "running",
        "process_id": 42,
    }
    mock_service.submit_2fa_code.return_value = None
    mock_service.abort_scraping_process.return_value = None

    monkeypatch.setattr(
        "backend.routes.scraping.ScrapingService",
        lambda db: mock_service,
    )
    return mock_service


class TestScrapingRoutes:
    """Tests for scraping API endpoints."""

    def test_get_scraping_status(self, test_client):
        """GET /api/scraping/status returns scraping status for a process."""
        response = test_client.get("/api/scraping/status?scraping_process_id=42")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "running"
        assert data["process_id"] == 42

    def test_submit_2fa(self, test_client, mock_scraping):
        """POST /api/scraping/2fa submits a 2FA code."""
        payload = {
            "service": "credit_cards",
            "provider": "isracard",
            "account": "Main Card",
            "code": "123456",
        }
        response = test_client.post("/api/scraping/2fa", json=payload)
        assert response.status_code == 200
        assert response.json()["status"] == "success"
        mock_scraping.submit_2fa_code.assert_called_once_with(
            "credit_cards", "isracard", "Main Card", "123456"
        )

    def test_abort_scraping(self, test_client, mock_scraping):
        """POST /api/scraping/abort aborts a running scraping process."""
        payload = {"process_id": 42}
        response = test_client.post("/api/scraping/abort", json=payload)
        assert response.status_code == 200
        assert response.json()["status"] == "aborted"
        mock_scraping.abort_scraping_process.assert_called_once_with(42)

    def test_start_scraping(self, test_client, mock_scraping):
        """POST /api/scraping/start hands the account and force_2fa to the service."""
        response = test_client.post(
            "/api/scraping/start",
            json={
                "service": "banks",
                "provider": "onezero",
                "account": "Acc",
                "force_2fa": True,
            },
        )
        assert response.status_code == 200
        assert response.json() == 42
        mock_scraping.start_scraping_single.assert_called_once_with(
            service="banks",
            provider="onezero",
            account="Acc",
            scraping_period_days=None,
            force_2fa=True,
            credentials=None,
        )
