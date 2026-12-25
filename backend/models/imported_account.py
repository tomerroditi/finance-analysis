"""Accounts whose transactions come from files the user uploads."""

from sqlalchemy import JSON, Column, Integer, String, UniqueConstraint

from backend.constants.tables import Tables
from backend.models.base import Base, TimestampMixin


class ImportedAccount(Base, TimestampMixin):
    """An account fed by CSV or XLSX files instead of a scraper.

    Its transactions sit in the ordinary tables under the same
    ``(provider, account_name)``; this row adds what a connected account keeps
    in ``credentials``: that it exists, and how to read its files.
    """

    __tablename__ = Tables.IMPORTED_ACCOUNTS.value

    id = Column(Integer, primary_key=True, autoincrement=True)
    #: ``banks``, ``credit_cards`` or ``cash``.
    service = Column(String, nullable=False)
    provider = Column(String, nullable=False)
    account_name = Column(String, nullable=False)
    #: The column mapping, as the API takes it.
    mapping_json = Column(JSON, nullable=False)
    #: Day of the last upload (``YYYY-MM-DD``); ``None`` before the first.
    last_import_date = Column(String, nullable=True)

    __table_args__ = (
        UniqueConstraint(
            "service", "provider", "account_name", name="uq_imported_account"
        ),
    )
