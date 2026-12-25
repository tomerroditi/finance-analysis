"""Tests for the /api/credentials API endpoints."""

import pytest
from unittest.mock import MagicMock

from backend.services.credentials_service import CredentialsService


@pytest.fixture(autouse=True)
def mock_credentials_deps(monkeypatch):
    """Mock credential dependencies to avoid filesystem/keyring access."""
    mock_service = MagicMock()
    mock_service.get_safe_credentials.return_value = {
        "credit_cards": {"isracard": ["Main Card"]},
        "banks": {"hapoalim": ["Checking"]},
    }
    mock_service.get_accounts_list.return_value = [
        {
            "service": "credit_cards",
            "provider": "isracard",
            "account_name": "Main Card",
            "needs_reentry": False,
        },
        {
            "service": "banks",
            "provider": "hapoalim",
            "account_name": "Checking",
            "needs_reentry": True,
        },
    ]
    mock_service.get_masked_credentials.return_value = {
        "username": "test_user",
        "password": "__unchanged__",
    }
    mock_service.save_credentials.return_value = None
    mock_service.delete_credential.return_value = {"transactions_deleted": 0}

    # Only the instance is faked: the provider list is static and has no
    # credential access to avoid.
    mock_cls = MagicMock(return_value=mock_service)
    mock_cls.get_available_providers = CredentialsService.get_available_providers

    monkeypatch.setattr(
        "backend.routes.credentials.CredentialsService",
        mock_cls,
    )
    return mock_service


class TestCredentialsRoutes:
    """Tests for credential management endpoints."""

    def test_get_credentials(self, test_client):
        """GET /api/credentials/ returns safe credentials without passwords."""
        response = test_client.get("/api/credentials/")
        assert response.status_code == 200
        data = response.json()
        assert "credit_cards" in data
        assert "isracard" in data["credit_cards"]

    def test_get_accounts(self, test_client):
        """GET /api/credentials/accounts returns accounts list."""
        response = test_client.get("/api/credentials/accounts")
        assert response.status_code == 200
        data = response.json()
        assert isinstance(data, list)
        assert len(data) >= 1
        assert data[0]["service"] == "credit_cards"
        assert [a["needs_reentry"] for a in data] == [False, True]

    def test_get_providers(self, test_client):
        """GET /api/credentials/providers returns available providers dict."""
        response = test_client.get("/api/credentials/providers")
        assert response.status_code == 200
        data = response.json()
        assert set(data) == {"banks", "credit_cards", "insurances"}
        assert "isracard" in data["credit_cards"]
        assert "hapoalim" in data["banks"]
        assert not [p for providers in data.values() for p in providers if "test_" in p]

    def test_get_provider_fields(self, test_client):
        """GET /api/credentials/fields/{provider} returns required login fields."""
        response = test_client.get("/api/credentials/fields/hapoalim")
        assert response.status_code == 200
        data = response.json()
        assert "fields" in data
        assert "userCode" in data["fields"]
        assert "password" in data["fields"]

    def test_get_credential_details(self, test_client):
        """GET /api/credentials/{service}/{provider}/{account_name} returns masked details."""
        response = test_client.get("/api/credentials/banks/hapoalim/Checking")
        assert response.status_code == 200
        data = response.json()
        assert data["username"] == "test_user"
        assert data["password"] == "__unchanged__"

    def test_get_credential_details_not_found(self, test_client, monkeypatch):
        """GET returns 404 for non-existent credentials."""
        mock_service = MagicMock()
        mock_service.get_masked_credentials.return_value = {}
        mock_cls = MagicMock()
        mock_cls.return_value = mock_service
        monkeypatch.setattr(
            "backend.routes.credentials.CredentialsService",
            mock_cls,
        )
        response = test_client.get("/api/credentials/banks/unknown/NoAccount")
        assert response.status_code == 404

    def test_create_credential(self, test_client, mock_credentials_deps):
        """POST /api/credentials/ hands the service the nested credential it stores."""
        payload = {
            "service": "banks",
            "provider": "hapoalim",
            "account_name": "New Account",
            "credentials": {"userCode": "mycode", "password": "secret"},
        }
        response = test_client.post("/api/credentials/", json=payload)
        assert response.status_code == 200
        assert response.json()["status"] == "success"
        mock_credentials_deps.save_credentials.assert_called_once_with(
            {
                "banks": {
                    "hapoalim": {
                        "New Account": {"userCode": "mycode", "password": "secret"}
                    }
                }
            },
            storage_mode=None,
        )

    def test_create_forwards_what_to_save(self, test_client, monkeypatch):
        """The chosen storage mode reaches the service; an unknown one is refused."""
        service = MagicMock()
        monkeypatch.setattr(
            "backend.routes.credentials.CredentialsService", lambda *a, **k: service
        )
        payload = {
            "service": "banks",
            "provider": "hapoalim",
            "account_name": "New Account",
            "credentials": {"userCode": "mycode"},
            "storage_mode": "no_password",
        }
        assert test_client.post("/api/credentials/", json=payload).status_code == 200
        assert "no_password" in str(service.save_credentials.call_args)

        payload["storage_mode"] = "some"
        assert test_client.post("/api/credentials/", json=payload).status_code == 422
        service.save_credentials.assert_called_once()


class TestDeleteAccountDataChoice:
    """The delete endpoint distinguishes disconnecting from erasing."""

    def test_defaults_to_keeping_data(self, test_client, mock_credentials_deps):
        """No query param means delete_data=False — the safe default."""
        response = test_client.delete(
            "/api/credentials/banks/hapoalim/Main"
        )
        assert response.status_code == 200
        assert response.json()["status"] == "success"
        assert response.json()["transactions_deleted"] == 0
        _, kwargs = mock_credentials_deps.delete_credential.call_args
        assert kwargs["delete_data"] is False

    def test_delete_data_true_is_forwarded(
        self, test_client, mock_credentials_deps
    ):
        """delete_data=true reaches the service and the count is returned."""
        mock_credentials_deps.delete_credential.return_value = {
            "transactions_deleted": 7
        }
        response = test_client.delete(
            "/api/credentials/banks/hapoalim/Main?delete_data=true"
        )
        assert response.status_code == 200
        assert response.json()["transactions_deleted"] == 7
        _, kwargs = mock_credentials_deps.delete_credential.call_args
        assert kwargs["delete_data"] is True
