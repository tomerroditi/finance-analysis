"""Web Push notification API routes.

A browser that installed the PWA subscribes here; the backend then pushes to
it when an automatic sync needs a one-time code.
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from backend.dependencies import get_database
from backend.services.push_notification_service import PushNotificationService

router = APIRouter()


class SubscriptionKeys(BaseModel):
    """The encryption keys of a ``PushSubscription``."""

    p256dh: str = Field(min_length=1, max_length=200)
    auth: str = Field(min_length=1, max_length=100)


class SubscribeRequest(BaseModel):
    """A browser's ``PushSubscription.toJSON()`` plus its UI language."""

    endpoint: str = Field(min_length=1, max_length=2000)
    keys: SubscriptionKeys
    language: str = "en"


class EndpointRequest(BaseModel):
    """Identifies one subscription by its endpoint."""

    endpoint: str = Field(min_length=1, max_length=2000)


class TestRequest(BaseModel):
    """Which subscription to send the test to; every one when omitted."""

    endpoint: str | None = Field(default=None, max_length=2000)


@router.get("/vapid-public-key")
def get_vapid_public_key(db: Session = Depends(get_database)) -> dict[str, str]:
    """Return the server key a browser subscribes with.

    Returns
    -------
    dict
        ``{"public_key": <URL-safe base64 P-256 point>}``.
    """
    return {"public_key": PushNotificationService(db).get_public_key()}


@router.post("/subscriptions")
def subscribe(
    data: SubscribeRequest, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Store a browser's push subscription.

    Parameters
    ----------
    data : SubscribeRequest
        The subscription and the language to notify in.

    Returns
    -------
    dict
        ``{"status": "subscribed"}``.
    """
    PushNotificationService(db).subscribe(
        data.endpoint, data.keys.p256dh, data.keys.auth, data.language
    )
    return {"status": "subscribed"}


@router.post("/subscriptions/remove")
def unsubscribe(
    data: EndpointRequest, db: Session = Depends(get_database)
) -> dict[str, str]:
    """Forget a browser's push subscription.

    Parameters
    ----------
    data : EndpointRequest
        The subscription's endpoint.

    Returns
    -------
    dict
        ``{"status": "unsubscribed"}``.
    """
    PushNotificationService(db).unsubscribe(data.endpoint)
    return {"status": "unsubscribed"}


@router.post("/subscriptions/status")
def subscription_status(
    data: EndpointRequest, db: Session = Depends(get_database)
) -> dict[str, bool]:
    """Report whether the backend holds this browser's subscription.

    A POST so the endpoint URL — a bearer capability for pushing to the
    device — stays out of URLs and access logs.

    Parameters
    ----------
    data : EndpointRequest
        The subscription's endpoint.

    Returns
    -------
    dict
        ``{"subscribed": bool}``.
    """
    return {"subscribed": PushNotificationService(db).is_subscribed(data.endpoint)}


@router.post("/test")
def send_test_notification(
    data: TestRequest, db: Session = Depends(get_database)
) -> dict[str, int]:
    """Send a test notification.

    Parameters
    ----------
    data : TestRequest
        Optionally the one subscription to notify.

    Returns
    -------
    dict
        ``{"delivered": <number of browsers notified>}``.
    """
    return {"delivered": PushNotificationService(db).send_test(data.endpoint)}
