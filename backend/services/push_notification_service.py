"""Web Push notifications: subscribing browsers and telling them about events.

The app ships as a PWA, so a browser that installed it can be woken by a push
even with the app closed. The backend signs each push with a VAPID key of its
own (created on first use, kept in the user directory) and sends it to the
browser's push service (FCM, Mozilla, Apple, WNS), which delivers it to the
device.

The event that matters is a sync that needs a one-time code: an automatic
sync started while nobody is looking parks on the provider's OTP prompt, and
the notification takes the user straight to the code box.
"""

import base64
import contextvars
import json
import logging
import threading
from collections.abc import Callable
from typing import TYPE_CHECKING, Any
from urllib.parse import quote, urlparse

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from sqlalchemy.orm import Session

from backend.config import AppConfig
from backend.database import get_db_context
from backend.errors import ValidationException
from backend.repositories.push_subscriptions_repository import (
    PushSubscriptionsRepository,
)
from backend.repositories.vapid_key_repository import VapidKeyRepository

if TYPE_CHECKING:
    from py_vapid import Vapid

logger = logging.getLogger(__name__)

#: Hosts a subscription endpoint may point at. The endpoint is supplied by the
#: client and the backend POSTs to it, so an arbitrary URL would turn the
#: server into a request relay; real browsers only ever hand out these.
PUSH_SERVICE_HOST_SUFFIXES = (
    "fcm.googleapis.com",
    "android.googleapis.com",
    "push.services.mozilla.com",
    "push.apple.com",
    "notify.windows.com",
)

#: The ``sub`` claim every VAPID token carries: a contact for the push
#: service's operators. Deliberately the project, never the user.
VAPID_SUBJECT = "https://github.com/tomerroditi/finance-analysis"

#: A code request is answerable for the scrape's 5-minute timeout, so a push
#: delivered later than that is useless.
OTP_PUSH_TTL_SECONDS = 300

LANGUAGES = ("en", "he")

_MESSAGES: dict[str, dict[str, str]] = {
    "en": {
        "otp_title": "Verification code needed",
        "otp_body": "{account} is syncing and needs the code you just got by SMS. "
        "Tap to enter it.",
        "test_title": "Notifications are on",
        "test_body": "You'll be asked here when a sync needs a verification code.",
    },
    "he": {
        "otp_title": "נדרש קוד אימות",
        "otp_body": "{account} מסתנכרן וצריך את הקוד שקיבלת עכשיו ב-SMS. "
        "הקישו כדי להזין אותו.",
        "test_title": "ההתראות פעילות",
        "test_body": "כאן תתבקשו להזין קוד אימות כשסנכרון יצטרך אחד.",
    },
}


def _b64url(data: bytes) -> str:
    """Encode bytes as unpadded URL-safe base64."""
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _generate_private_pem() -> bytes:
    """Return a new P-256 private key as PEM."""
    key = ec.generate_private_key(ec.SECP256R1())
    return key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )


def validate_endpoint(endpoint: str) -> None:
    """Refuse an endpoint that is not a known browser push service.

    Parameters
    ----------
    endpoint : str
        The subscription's endpoint URL.

    Raises
    ------
    ValidationException
        If it is not ``https`` or its host is not a known push service.
    """
    parsed = urlparse(endpoint)
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or not any(
        host == suffix or host.endswith("." + suffix)
        for suffix in PUSH_SERVICE_HOST_SUFFIXES
    ):
        raise ValidationException("Not a recognised push service endpoint")


class PushNotificationService:
    """Manage push subscriptions and send notifications to them.

    Parameters
    ----------
    db : Session
        SQLAlchemy session for database operations.
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.subscriptions_repo = PushSubscriptionsRepository(db)
        self.key_repo = VapidKeyRepository(AppConfig().get_vapid_key_path())

    def _private_pem(self) -> bytes:
        """Return the VAPID private key, creating it on first use."""
        return self.key_repo.load_or_create(_generate_private_pem)

    def _signer(self) -> "Vapid":
        """Return the signer for this server's key.

        Built with py_vapid's own subject check off. That check takes an
        ``https`` subject only as a bare host, so it refused ``VAPID_SUBJECT``
        (a URL with a path, which RFC 8292 allows) and no push was ever sent.

        Returns
        -------
        Vapid
            Signs each push's VAPID token.
        """
        from py_vapid import Vapid

        key = serialization.load_pem_private_key(self._private_pem(), password=None)
        return Vapid(private_key=key, conf={"no-strict": True})

    def get_public_key(self) -> str:
        """Return the server key browsers subscribe with.

        Returns
        -------
        str
            The uncompressed P-256 public key, URL-safe base64 — the
            ``applicationServerKey`` form ``PushManager.subscribe`` expects.
        """
        key = serialization.load_pem_private_key(self._private_pem(), password=None)
        raw = key.public_key().public_bytes(
            serialization.Encoding.X962,
            serialization.PublicFormat.UncompressedPoint,
        )
        return _b64url(raw)

    def subscribe(self, endpoint: str, p256dh: str, auth: str, language: str) -> None:
        """Store (or refresh) a browser's subscription.

        Parameters
        ----------
        endpoint : str
            Push service URL from ``PushSubscription.endpoint``.
        p256dh, auth : str
            The subscription's keys.
        language : str
            ``en`` or ``he``; anything else falls back to English.

        Raises
        ------
        ValidationException
            If the endpoint is not a known push service or a key is missing.
        """
        validate_endpoint(endpoint)
        if not p256dh or not auth:
            raise ValidationException("Subscription keys are missing")
        self.subscriptions_repo.upsert(
            endpoint, p256dh, auth, language if language in LANGUAGES else "en"
        )

    def unsubscribe(self, endpoint: str) -> None:
        """Forget a browser's subscription.

        Parameters
        ----------
        endpoint : str
            Push service URL of the subscription.
        """
        self.subscriptions_repo.delete(endpoint)

    def is_subscribed(self, endpoint: str) -> bool:
        """Return whether this browser's subscription is stored.

        Parameters
        ----------
        endpoint : str
            Push service URL of the subscription.

        Returns
        -------
        bool
            True when the backend will notify it.
        """
        return self.subscriptions_repo.exists(endpoint)

    def send(
        self,
        build: Callable[[dict[str, str]], dict[str, Any]],
        ttl: int = OTP_PUSH_TTL_SECONDS,
        only_endpoint: str | None = None,
    ) -> int:
        """Send one notification to every subscribed browser.

        Parameters
        ----------
        build : Callable[[dict[str, str]], dict[str, Any]]
            Builds the payload from the subscription's message table, so each
            browser is notified in its own language.
        ttl : int, optional
            Seconds the push service may hold the message for an offline
            device.
        only_endpoint : str, optional
            Notify only this subscription.

        Returns
        -------
        int
            Number of browsers the push service accepted the message for.
        """
        from py_vapid import VapidException
        from pywebpush import WebPushException, webpush

        subscriptions = self.subscriptions_repo.get_all()
        if only_endpoint is not None:
            subscriptions = [s for s in subscriptions if s.endpoint == only_endpoint]
        if not subscriptions:
            return 0
        vapid = self._signer()
        delivered = 0
        for sub in subscriptions:
            payload = build(_MESSAGES.get(sub.language, _MESSAGES["en"]))
            try:
                webpush(
                    subscription_info={
                        "endpoint": sub.endpoint,
                        "keys": {"p256dh": sub.p256dh, "auth": sub.auth},
                    },
                    data=json.dumps(payload),
                    vapid_private_key=vapid,
                    vapid_claims={"sub": VAPID_SUBJECT},
                    ttl=ttl,
                    headers={"Urgency": "high"},
                    timeout=10,
                )
                delivered += 1
            except WebPushException as exc:
                status = getattr(exc.response, "status_code", None)
                if status in (404, 410):
                    # The browser unsubscribed or the subscription expired.
                    self.subscriptions_repo.delete(sub.endpoint)
                else:
                    logger.warning(
                        "Push to %s failed: %s", urlparse(sub.endpoint).hostname, status
                    )
            except VapidException as exc:
                # Not a delivery failure: the token itself could not be made,
                # so no browser can be reached until this is fixed.
                logger.error("Push could not be signed: %s", exc)
            except Exception as exc:  # network errors must not break a scrape
                logger.warning(
                    "Push to %s failed: %s",
                    urlparse(sub.endpoint).hostname,
                    type(exc).__name__,
                )
        return delivered

    def send_test(self, endpoint: str | None = None) -> int:
        """Send the "notifications are on" message.

        Parameters
        ----------
        endpoint : str, optional
            Notify only this browser.

        Returns
        -------
        int
            Number of browsers notified.
        """
        return self.send(
            lambda m: {
                "kind": "test",
                "title": m["test_title"],
                "body": m["test_body"],
                "tag": "fad-test",
                "url": "/settings",
            },
            ttl=60,
            only_endpoint=endpoint,
        )

    def notify_otp_needed(
        self, service: str, provider: str, account: str, process_id: int
    ) -> int:
        """Ask every subscribed browser for a waiting sync's one-time code.

        Parameters
        ----------
        service, provider, account : str
            The account whose sync is waiting.
        process_id : int
            The waiting scrape, which the notification's link opens.

        Returns
        -------
        int
            Number of browsers notified.
        """
        return self.send(
            lambda m: {
                "kind": "otp",
                "title": m["otp_title"],
                "body": m["otp_body"].format(account=account),
                "tag": f"fad-otp-{service}-{provider}-{account}",
                "url": f"/data-sources?otp={process_id}&account={quote(account)}",
                "process_id": process_id,
            }
        )


def notify_otp_needed_in_background(
    service: str, provider: str, account: str, process_id: int
) -> None:
    """Send the code-request push on a thread of its own.

    Called from the scraper's OTP callback, which runs on the scraper event
    loop: the push is a blocking HTTPS round trip per browser and must not
    stall the other scrapes on that loop. The caller's context is copied so
    the thread reads the same (demo or real) database.

    Parameters
    ----------
    service, provider, account : str
        The account whose sync is waiting.
    process_id : int
        The waiting scrape.
    """
    context = contextvars.copy_context()

    def run() -> None:
        """Open a session and send the push."""
        try:
            with get_db_context() as db:
                PushNotificationService(db).notify_otp_needed(
                    service, provider, account, process_id
                )
        except Exception as exc:
            logger.warning(
                "Could not send the code-request push: %s", type(exc).__name__
            )

    threading.Thread(
        target=lambda: context.run(run), name="push-otp", daemon=True
    ).start()
