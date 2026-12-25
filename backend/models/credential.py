"""Credential model for storing provider account credentials."""

from sqlalchemy import JSON, Column, Integer, String, UniqueConstraint

from backend.constants.providers import CredentialStorage
from backend.constants.tables import Tables
from backend.models.base import Base, TimestampMixin


class Credential(Base, TimestampMixin):
    """Model for provider credentials with non-sensitive fields as JSON.

    ``storage_mode`` is a ``CredentialStorage`` value: which of the account's
    login details may be saved. ``NULL`` (a demo database an older version
    built) reads as ``all``.
    """

    __tablename__ = Tables.CREDENTIALS.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    service = Column(String, nullable=False)
    provider = Column(String, nullable=False)
    account_name = Column(String, nullable=False)
    fields = Column(JSON, nullable=False, default=dict)
    storage_mode = Column(
        String,
        nullable=True,
        default=CredentialStorage.ALL.value,
        server_default=CredentialStorage.ALL.value,
    )

    __table_args__ = (
        UniqueConstraint("service", "provider", "account_name", name="uq_credential"),
    )
