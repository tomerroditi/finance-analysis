"""Browsers subscribed to Web Push notifications."""

from sqlalchemy import Column, Integer, String

from backend.constants.tables import Tables
from backend.models.base import Base, TimestampMixin


class PushSubscription(Base, TimestampMixin):
    """One browser's Web Push subscription.

    Attributes
    ----------
    endpoint : str
        The push service URL the browser handed out. Unique — re-subscribing
        the same browser refreshes its keys instead of adding a row.
    p256dh : str
        The browser's public key the payload is encrypted to.
    auth : str
        The browser's authentication secret.
    language : str
        ``en`` or ``he`` — the language the notification text is written in.
    """

    __tablename__ = Tables.PUSH_SUBSCRIPTIONS.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    endpoint = Column(String, nullable=False, unique=True)
    p256dh = Column(String, nullable=False)
    auth = Column(String, nullable=False)
    language = Column(String, nullable=False, default="en")
