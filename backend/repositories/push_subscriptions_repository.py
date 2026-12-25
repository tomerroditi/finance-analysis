"""Repository for Web Push subscriptions."""

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from backend.models.push_subscription import PushSubscription


class PushSubscriptionsRepository:
    """Read and write the ``push_subscriptions`` table."""

    def __init__(self, db: Session) -> None:
        """Initialize the repository.

        Parameters
        ----------
        db : Session
            SQLAlchemy session for database operations.
        """
        self.db = db

    def get_all(self) -> list[PushSubscription]:
        """Return every stored subscription.

        Returns
        -------
        list[PushSubscription]
            All subscribed browsers.
        """
        return list(self.db.execute(select(PushSubscription)).scalars().all())

    def exists(self, endpoint: str) -> bool:
        """Return whether a subscription with this endpoint is stored.

        Parameters
        ----------
        endpoint : str
            Push service URL.

        Returns
        -------
        bool
            True when stored.
        """
        return (
            self.db.execute(
                select(PushSubscription.id).where(PushSubscription.endpoint == endpoint)
            ).first()
            is not None
        )

    def upsert(self, endpoint: str, p256dh: str, auth: str, language: str) -> None:
        """Insert a subscription, or refresh the keys of an existing one.

        Parameters
        ----------
        endpoint : str
            Push service URL.
        p256dh, auth : str
            The browser's encryption keys.
        language : str
            Language the notification text is written in.
        """
        row = self.db.execute(
            select(PushSubscription).where(PushSubscription.endpoint == endpoint)
        ).scalar_one_or_none()
        if row is None:
            row = PushSubscription(endpoint=endpoint)
            self.db.add(row)
        row.p256dh = p256dh
        row.auth = auth
        row.language = language
        self.db.commit()

    def delete(self, endpoint: str) -> None:
        """Delete the subscription with this endpoint, if any.

        Parameters
        ----------
        endpoint : str
            Push service URL.
        """
        self.db.execute(
            delete(PushSubscription).where(PushSubscription.endpoint == endpoint)
        )
        self.db.commit()
