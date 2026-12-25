"""Accounts fed by CSV or XLSX files the user uploads.

An imported account's rows live in the ordinary transaction tables, so every
page, budget and chart reads them like scraped ones. A file may overlap the
one before it: each row's id is worked out from its content, and a row whose id
is already stored for the account is skipped. Two identical rows in one file
are two charges, so the id counts them.
"""

import hashlib
import logging
from collections import Counter
from datetime import date
from typing import Any

import pandas as pd
from sqlalchemy.orm import Session

from backend.constants.providers import Services
from backend.errors import EntityAlreadyExistsException, ValidationException
from backend.models.imported_account import ImportedAccount
from backend.repositories.credentials_repository import CredentialsRepository
from backend.repositories.imported_accounts_repository import (
    ImportedAccountsRepository,
)
from backend.repositories.transactions import TransactionsRepository
from backend.services.bank_balance_service import BankBalanceService
from backend.services.card_bill_linking_service import CardBillLinkingService
from backend.services.cash_balance_service import CashBalanceService
from backend.services.file_import_parser import (
    ColumnMapping,
    parse_table,
    read_table,
)
from backend.services.tagging_rules_service import TaggingRulesService
from backend.services.tagging_service import CategoriesTagsService
from backend.services.transaction_write_effects import TransactionWriteEffects
from backend.services.transactions_service import TransactionsService

logger = logging.getLogger(__name__)

#: Largest file taken, under the cap every request body has.
MAX_FILE_BYTES = 5 * 1024 * 1024
#: Rows the mapping dialog shows.
PREVIEW_ROWS = 5
#: The cash envelope that always exists, whatever its transactions.
DEFAULT_CASH_ACCOUNT = "Wallet"


class ImportedAccountsService:
    """Create, fill and remove the accounts fed by files."""

    def __init__(self, db: Session) -> None:
        """Initialize the service.

        Parameters
        ----------
        db : Session
            SQLAlchemy database session.
        """
        self.db = db
        self.repo = ImportedAccountsRepository(db)
        self.transactions_repo = TransactionsRepository(db)
        self.write_effects = TransactionWriteEffects(db)

    def list_accounts(self) -> list[dict[str, Any]]:
        """Return every imported account with its column mapping."""
        return [self._to_dict(record) for record in self.repo.list_all()]

    def create(
        self, service: str, provider: str, account_name: str, mapping: dict[str, Any]
    ) -> dict[str, Any]:
        """Add an account; its first file is uploaded separately.

        Parameters
        ----------
        service : str
            ``banks``, ``credit_cards`` or ``cash``.
        provider, account_name : str
            What the account is called.
        mapping : dict[str, Any]
            The column mapping.

        Returns
        -------
        dict[str, Any]
            The stored account.

        Raises
        ------
        ValidationException
            If a name is blank or the mapping lacks a required column.
        EntityAlreadyExistsException
            If a connected or imported account already has these names: the
            two would share one set of transactions.
        """
        provider, account_name = provider.strip(), account_name.strip()
        if not provider or not account_name:
            raise ValidationException("An account needs a provider and a name")
        self._require_complete(mapping)
        if self.repo.exists(service, provider, account_name) or self._is_connected(
            service, provider, account_name
        ):
            raise EntityAlreadyExistsException(
                f"An account named '{account_name}' already exists at {provider}"
            )
        return self._to_dict(self.repo.create(service, provider, account_name, mapping))

    def update_mapping(
        self, account_id: int, mapping: dict[str, Any]
    ) -> dict[str, Any]:
        """Replace an account's column mapping, for its next file.

        Raises
        ------
        EntityNotFoundException
            If there is no such account.
        ValidationException
            If the mapping lacks a required column.
        """
        self._require_complete(mapping)
        record = self.repo.get(account_id)
        return self._to_dict(self.repo.update(record, mapping_json=mapping))

    def delete(self, account_id: int) -> dict[str, Any]:
        """Remove an account, its transactions and everything that points at them.

        Parameters
        ----------
        account_id : int
            The imported account.

        Returns
        -------
        dict[str, Any]
            ``{"transactions_deleted": int}``.

        Raises
        ------
        EntityNotFoundException
            If there is no such account.
        """
        record = self.repo.get(account_id)
        service, provider, name = record.service, record.provider, record.account_name
        with self.write_effects.track(service) as touched:
            touched.include(account_name=name)
            result = TransactionsService(self.db).delete_account_data(
                service, provider, name
            )
        if service == Services.BANK.value:
            BankBalanceService(self.db).delete_for_account(provider, name)
        elif service == Services.CASH.value:
            self._drop_empty_envelope(name)
        self.repo.delete(record)
        return result

    def import_file(self, account_id: int, raw: bytes, filename: str) -> dict[str, int]:
        """Add a file's new transactions to an account.

        New rows are tagged by the file's own category and tag when the app
        has them, then by the tagging rules, as a scrape's are.

        Parameters
        ----------
        account_id : int
            The imported account.
        raw : bytes
            The file's content.
        filename : str
            Its name.

        Returns
        -------
        dict[str, int]
            ``inserted``, ``skipped_duplicates`` and ``dropped_invalid``.

        Raises
        ------
        EntityNotFoundException
            If there is no such account.
        ValidationException
            If the file is too large, unreadable, or lacks a mapped column.
        """
        record = self.repo.get(account_id)
        self._require_size(raw)
        mapping = ColumnMapping.from_dict(record.mapping_json)
        parsed = parse_table(read_table(raw, filename, mapping.skip_rows), mapping)

        rows = self._with_ids(account_id, parsed.rows)
        table = self.transactions_repo.repo_for(record.service)
        stored = table.get_ids_for_account(record.provider, record.account_name)
        new_rows = [row for row in rows if row["id"] not in stored]
        if new_rows:
            self._keep_known_tags(new_rows)
            frame = pd.DataFrame(new_rows).assign(
                provider=record.provider, account_name=record.account_name
            )
            with self.write_effects.track(table.table) as touched:
                touched.include(account_name=record.account_name)
                self.transactions_repo.add_scraped_transactions(
                    frame, table.table, reconcile_pending=False
                )
        self.repo.update(record, last_import_date=date.today().isoformat())
        if new_rows:
            self._after_import(record)
        return {
            "inserted": len(new_rows),
            "skipped_duplicates": len(rows) - len(new_rows),
            "dropped_invalid": parsed.dropped_invalid,
        }

    def preview(
        self, raw: bytes, filename: str, mapping: dict[str, Any]
    ) -> dict[str, Any]:
        """Read a file through a mapping still being filled in; stores nothing.

        Parameters
        ----------
        raw : bytes
            The file's content.
        filename : str
            Its name.
        mapping : dict[str, Any]
            The mapping so far.

        Returns
        -------
        dict[str, Any]
            ``raw_headers`` (the file's columns, to pick from), ``rows`` (the
            first few as they would be imported) and ``dropped_invalid``. No
            rows while the mapping is unfinished or names a column this file
            does not have.

        Raises
        ------
        ValidationException
            If the file is too large or unreadable.
        """
        self._require_size(raw)
        columns = ColumnMapping.from_dict(mapping)
        table = read_table(raw, filename, columns.skip_rows)
        preview: dict[str, Any] = {
            "rows": [],
            "dropped_invalid": 0,
            "raw_headers": list(table.columns),
        }
        try:
            parsed = parse_table(table, columns)
        except ValidationException:
            return preview
        return {
            **preview,
            "rows": parsed.rows[:PREVIEW_ROWS],
            "dropped_invalid": parsed.dropped_invalid,
        }

    def _after_import(self, record: ImportedAccount) -> None:
        """Tag the new rows and bring a bank account's balance up to date."""
        try:
            CategoriesTagsService(self.db).add_new_credit_card_tags()
            rules = TaggingRulesService(self.db)
            rules.apply_rules(overwrite=False)
            rules.auto_tag_credit_cards_bills()
        except Exception:
            # The rows are stored; the rules can be applied again by hand.
            self.db.rollback()
            logger.exception("Tagging after a file import failed")
        try:
            CardBillLinkingService(self.db).link_new()
        except Exception:
            self.db.rollback()
            logger.exception("Linking card bills after a file import failed")
        if record.service == Services.BANK.value:
            BankBalanceService(self.db).recalculate_for_account(
                record.provider, record.account_name
            )

    def _drop_empty_envelope(self, account_name: str) -> None:
        """Drop a cash envelope the import alone had filled."""
        if account_name == DEFAULT_CASH_ACCOUNT:
            return
        balances = CashBalanceService(self.db)
        envelope = balances.get_by_account_name(account_name)
        if (
            envelope is not None
            and not envelope["prior_wealth_amount"]
            and not balances.cash_repo.has_account(account_name)
        ):
            balances.delete_for_account(account_name)

    def _keep_known_tags(self, rows: list[dict[str, Any]]) -> None:
        """Keep a row's category and tag only as a pair the app already has.

        A category the app does not know has no budget and no page to edit it
        on. The match ignores case and takes the app's spelling; anything else
        is left untagged for the rules and the user.
        """
        categories = CategoriesTagsService(self.db).get_categories_and_tags()
        known = {
            (category.casefold(), tag.casefold()): (category, tag)
            for category, tags in categories.items()
            for tag in tags
        }
        for row in rows:
            pair = (
                (row["category"] or "").casefold(),
                (row["tag"] or "").casefold(),
            )
            row["category"], row["tag"] = known.get(pair, (None, None))

    def _is_connected(self, service: str, provider: str, account_name: str) -> bool:
        """Whether a connected (scraped) account goes by these names."""
        names = (service, provider.lower(), account_name.lower())
        return any(
            names
            == (
                account["service"],
                account["provider"].lower(),
                account["account_name"].lower(),
            )
            for account in CredentialsRepository(self.db).list_accounts()
        )

    @staticmethod
    def _with_ids(account_id: int, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Give each row an id that the same row in another file gets too."""
        seen: Counter[str] = Counter()
        identified = []
        for row in rows:
            content = f"{row['date']}|{row['description']}|{row['amount']:.4f}"
            digest = hashlib.sha256(content.encode()).hexdigest()[:24]
            seen[digest] += 1
            identified.append(
                {**row, "id": f"import-{account_id}-{digest}-{seen[digest]}"}
            )
        return identified

    @staticmethod
    def _require_complete(mapping: dict[str, Any]) -> None:
        """Refuse a mapping that lacks a required column."""
        if not ColumnMapping.from_dict(mapping).is_complete:
            raise ValidationException(
                "Pick the date, description and amount columns before saving"
            )

    @staticmethod
    def _require_size(raw: bytes) -> None:
        """Refuse a file over :data:`MAX_FILE_BYTES`."""
        if len(raw) > MAX_FILE_BYTES:
            raise ValidationException("The file is larger than 5 MB")

    @staticmethod
    def _to_dict(record: ImportedAccount) -> dict[str, Any]:
        """Return an account as the API sends it."""
        return {
            "id": record.id,
            "service": record.service,
            "provider": record.provider,
            "account_name": record.account_name,
            "mapping": record.mapping_json,
            "last_import_date": record.last_import_date,
        }
