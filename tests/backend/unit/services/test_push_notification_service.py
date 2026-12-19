"""Tests for Web Push subscriptions and sending."""

import base64
import json
import os
from types import SimpleNamespace

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from backend.errors import ValidationException
from backend.services.push_notification_service import (
    VAPID_SUBJECT,
    PushNotificationService,
    _b64url,
    validate_endpoint,
)

FCM = "https://fcm.googleapis.com/fcm/send/abc"
APPLE = "https://web.push.apple.com/QWERTY"


@pytest.fixture
def sent(monkeypatch):
    """Capture every webpush call instead of sending it."""
    calls = []

    def fake_webpush(**kwargs):
        calls.append(kwargs)

    monkeypatch.setattr("pywebpush.webpush", fake_webpush)
    return calls


class TestPushNotificationService:
    """Tests for PushNotificationService."""

    def test_endpoint_allowlist(self):
        """Only https endpoints on known push services are accepted."""
        validate_endpoint(FCM)
        validate_endpoint(APPLE)
        validate_endpoint("https://updates.push.services.mozilla.com/wpush/v2/x")
        for bad in (
            "http://fcm.googleapis.com/x",
            "https://evil.example.com/x",
            "https://fcm.googleapis.com.evil.com/x",
            "https://127.0.0.1/x",
        ):
            with pytest.raises(ValidationException):
                validate_endpoint(bad)

    def test_public_key_is_created_once_and_stable(self, db_session):
        """The VAPID key is generated on first use and reused after."""
        first = PushNotificationService(db_session).get_public_key()
        second = PushNotificationService(db_session).get_public_key()
        assert first == second
        assert len(first) == 87  # 65-byte uncompressed point, unpadded base64

    def test_subscribe_status_unsubscribe(self, db_session):
        """A subscription is stored, reported, refreshed and removed."""
        service = PushNotificationService(db_session)
        service.subscribe(FCM, "p", "a", "he")
        service.subscribe(FCM, "p2", "a2", "xx")
        assert service.is_subscribed(FCM)
        assert len(service.subscriptions_repo.get_all()) == 1
        assert service.subscriptions_repo.get_all()[0].language == "en"
        service.unsubscribe(FCM)
        assert not service.is_subscribed(FCM)

    def test_subscribe_rejects_missing_keys(self, db_session):
        """Empty keys are refused."""
        with pytest.raises(ValidationException):
            PushNotificationService(db_session).subscribe(FCM, "", "a", "en")

    def test_otp_push_is_localized_and_links_to_the_scrape(self, db_session, sent):
        """Each browser gets the code request in its language, linking the scrape."""
        service = PushNotificationService(db_session)
        service.subscribe(FCM, "p", "a", "en")
        service.subscribe(APPLE, "p", "a", "he")
        assert service.notify_otp_needed("banks", "onezero", "My Bank", 42) == 2
        payloads = {c["subscription_info"]["endpoint"]: json.loads(c["data"]) for c in sent}
        assert payloads[FCM]["kind"] == "otp"
        assert "My Bank" in payloads[FCM]["body"]
        assert payloads[FCM]["url"] == "/data-sources?otp=42&account=My%20Bank"
        assert payloads[APPLE]["title"] == "נדרש קוד אימות"
        assert all(c["ttl"] == 300 for c in sent)

    def test_push_is_signed_and_posted_to_the_push_service(
        self, db_session, monkeypatch
    ):
        """A push gets through the real signing and encryption, not a stub of them.

        Only the HTTP call is replaced. The subject claim once failed
        py_vapid's check inside ``webpush``, so every push was dropped before
        it was sent while the tests, which stubbed ``webpush`` whole, passed.
        """
        posted = []

        def fake_post(url, **kwargs):
            posted.append((url, kwargs))
            return SimpleNamespace(
                status_code=201, reason="Created", text="", headers={}
            )

        monkeypatch.setattr("requests.post", fake_post)
        browser_key = ec.generate_private_key(ec.SECP256R1()).public_key()
        p256dh = _b64url(
            browser_key.public_bytes(
                serialization.Encoding.X962,
                serialization.PublicFormat.UncompressedPoint,
            )
        )
        service = PushNotificationService(db_session)
        service.subscribe(FCM, p256dh, _b64url(os.urandom(16)), "en")

        assert service.notify_otp_needed("banks", "onezero", "My Bank", 42) == 1

        url, kwargs = posted[0]
        assert url == FCM
        scheme, params = kwargs["headers"]["Authorization"].split(" ", 1)
        assert scheme == "vapid"
        fields = dict(part.strip().split("=", 1) for part in params.split(","))
        assert fields["k"] == service.get_public_key()
        claims_part = fields["t"].split(".")[1]
        claims = json.loads(
            base64.urlsafe_b64decode(claims_part + "=" * (-len(claims_part) % 4))
        )
        assert claims["sub"] == VAPID_SUBJECT
        assert claims["aud"] == "https://fcm.googleapis.com"

    def test_gone_subscription_is_dropped(self, db_session, monkeypatch):
        """A 410 from the push service deletes that subscription."""
        from pywebpush import WebPushException

        def gone(**kwargs):
            raise WebPushException("gone", response=SimpleNamespace(status_code=410))

        monkeypatch.setattr("pywebpush.webpush", gone)
        service = PushNotificationService(db_session)
        service.subscribe(FCM, "p", "a", "en")
        assert service.send_test() == 0
        assert not service.is_subscribed(FCM)

    def test_no_subscriptions_sends_nothing(self, db_session, sent):
        """With nobody subscribed nothing is sent."""
        assert PushNotificationService(db_session).send_test() == 0
        assert sent == []
