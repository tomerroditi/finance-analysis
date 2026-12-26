"""Tests for the /api/sync-schedules and /api/notifications endpoints."""

import pytest

from backend.services.credentials_service import CredentialsService

FCM = "https://fcm.googleapis.com/fcm/send/abc"


@pytest.fixture
def one_account(monkeypatch):
    """Stub a single connected account."""
    monkeypatch.setattr(
        CredentialsService,
        "get_accounts_list",
        lambda self: [
            {"service": "banks", "provider": "onezero", "account_name": "Main", "needs_reentry": False}
        ],
    )


class TestSyncScheduleRoutes:
    """Tests for the sync-schedule routes."""

    def test_list_and_update(self, test_client, one_account):
        """GET lists the default; PUT stores a change; bad values are 422."""
        listed = test_client.get("/api/sync-schedules/").json()
        assert listed[0]["interval_days"] == 7 and listed[0]["is_default"]
        body = {"service": "banks", "provider": "onezero", "account_name": "Main"}
        res = test_client.put("/api/sync-schedules/", json={**body, "interval_days": 1, "hour": 7})
        assert res.status_code == 200 and res.json()["interval_days"] == 1
        bad = test_client.put("/api/sync-schedules/", json={**body, "interval_days": 7, "hour": 30})
        assert bad.status_code == 422

    def test_default_and_override_reset(self, test_client, one_account):
        """The default is read and changed; DELETE puts an account back on it."""
        url = "/api/sync-schedules/"
        assert test_client.get(f"{url}default").json() == {"interval_days": 7, "hour": 9}
        account = {"service": "banks", "provider": "onezero", "account_name": "Main"}
        test_client.put(url, json={**account, "interval_days": 1, "hour": 7})
        res = test_client.put(f"{url}default", json={"interval_days": 14, "hour": 13})
        assert res.json() == {"interval_days": 14, "hour": 13}
        assert test_client.get(url).json()[0]["interval_days"] == 1

        reset = test_client.delete(url, params=account).json()
        assert reset["is_default"] is True and reset["interval_days"] == 14

        test_client.put(url, json={**account, "interval_days": 1, "hour": 7})
        test_client.put(
            f"{url}default", json={"interval_days": 3, "hour": 8, "clear_overrides": True}
        )
        assert test_client.get(url).json()[0]["interval_days"] == 3
        bad = test_client.put(f"{url}default", json={"interval_days": 7, "hour": 24})
        assert bad.status_code == 422
        missing = test_client.delete(url, params={**account, "account_name": "x"})
        assert missing.status_code == 404

    def test_unknown_account_is_404(self, test_client, one_account):
        """Updating an account that is not connected answers 404."""
        res = test_client.put(
            "/api/sync-schedules/",
            json={"service": "banks", "provider": "x", "account_name": "y", "interval_days": 7, "hour": 9},
        )
        assert res.status_code == 404


class TestNotificationRoutes:
    """Tests for the push-notification routes."""

    def test_subscription_lifecycle(self, test_client, monkeypatch):
        """Key, subscribe, status, test send and unsubscribe all work."""
        monkeypatch.setattr("pywebpush.webpush", lambda **kwargs: None)
        key = test_client.get("/api/notifications/vapid-public-key").json()["public_key"]
        assert key
        sub = {"endpoint": FCM, "keys": {"p256dh": "p", "auth": "a"}, "language": "he"}
        assert test_client.post("/api/notifications/subscriptions", json=sub).status_code == 200
        status = test_client.post("/api/notifications/subscriptions/status", json={"endpoint": FCM})
        assert status.json() == {"subscribed": True}
        assert test_client.post("/api/notifications/test", json={}).json() == {"delivered": 1}
        test_client.post("/api/notifications/subscriptions/remove", json={"endpoint": FCM})
        status = test_client.post("/api/notifications/subscriptions/status", json={"endpoint": FCM})
        assert status.json() == {"subscribed": False}

    def test_foreign_endpoint_is_rejected(self, test_client):
        """An endpoint outside the known push services is a 400."""
        sub = {"endpoint": "https://evil.example.com/x", "keys": {"p256dh": "p", "auth": "a"}}
        assert test_client.post("/api/notifications/subscriptions", json=sub).status_code == 400
