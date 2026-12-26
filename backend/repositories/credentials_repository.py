"""Credentials repository for secure credential storage.

This repository handles DB-based storage for credentials
and OS keyring for sensitive fields (passwords, OTP tokens).
Non-sensitive fields are Fernet-encrypted at rest (see
``backend.utils.crypto``) — the key lives in the OS Keyring, so the
SQLite file and its backups never contain readable credential data.
All keyring access goes through ``backend.utils.keyring_store``.
"""

import logging
import os
from typing import Any

import yaml
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.constants.providers import CredentialStorage
from backend.errors import EntityNotFoundException, ValidationException
from backend.models.credential import Credential
from backend.utils import keyring_store
from backend.utils.crypto import decrypt_fields, encrypt_fields, is_encrypted

logger = logging.getLogger(__name__)

_SENSITIVE_FIELDS = ("password", "idToken")

# Keyring entries earlier versions wrote. Never saved or read again, only
# deleted.
_RETIRED_SECRETS = ("otpLongTermToken",)


def _may_store(field: str, storage_mode: str) -> bool:
    """Return whether an account's storage mode lets a field be saved."""
    if storage_mode == CredentialStorage.NOTHING.value:
        return False
    return not (
        storage_mode == CredentialStorage.NO_PASSWORD.value and field == "password"
    )


class CredentialsRepository:
    """Repository for credential storage backed by SQLite + OS Keyring."""

    def __init__(self, db: Session) -> None:
        """Initialize the repository.

        Parameters
        ----------
        db : Session
            SQLAlchemy database session used for all ORM operations.
        """
        self.db = db

    def _find_credential(
        self, service: str, provider: str, account_name: str
    ) -> Credential:
        """Fetch a credential row or raise EntityNotFoundException.

        Parameters
        ----------
        service : str
            Financial service name (e.g. "credit_cards", "banks").
        provider : str
            Provider name within the service (e.g. "isracard", "hapoalim").
        account_name : str
            Identifier of the account.

        Returns
        -------
        Credential
            The ORM model instance matching the given service, provider, and
            account_name.

        Raises
        ------
        EntityNotFoundException
            If no credential row matching the given combination is found in the
            database.
        """
        cred = self.db.execute(
            select(Credential).where(
                Credential.service == service,
                Credential.provider == provider,
                Credential.account_name == account_name,
            )
        ).scalar_one_or_none()
        if cred is None:
            raise EntityNotFoundException(
                f"Credentials for {service} {provider} {account_name} not found"
            )
        return cred

    @staticmethod
    def _mode_of(row: Credential) -> str:
        """Return a row's storage mode, reading an unset one as "all"."""
        return row.storage_mode or CredentialStorage.ALL.value

    def get_storage_mode(self, service: str, provider: str, account_name: str) -> str:
        """Get which of an account's login details may be saved.

        Parameters
        ----------
        service : str
            Financial service name (e.g. "credit_cards", "banks").
        provider : str
            Provider name within the service (e.g. "isracard", "hapoalim").
        account_name : str
            Identifier of the account.

        Returns
        -------
        str
            A ``CredentialStorage`` value.

        Raises
        ------
        EntityNotFoundException
            If no credential row for the given account is found in the database.
        """
        return self._mode_of(self._find_credential(service, provider, account_name))

    @staticmethod
    def _try_decrypt(row: Credential) -> dict[str, Any] | None:
        """Decrypt a row's fields, or return None when they cannot be read.

        A row becomes unreadable when the field-encryption key in the OS
        keyring is not the one it was written with — typically a data
        directory copied from another machine, whose keyring held the
        original key. One such row must not make every other account (or
        the account list itself) unreachable. An account that saves nothing
        has nothing to decrypt.
        """
        if CredentialsRepository._mode_of(row) == CredentialStorage.NOTHING.value:
            return {}
        try:
            return decrypt_fields(row.fields)
        except ValidationException:
            logger.warning(
                "Credential fields for %s/%s/%s cannot be decrypted with the "
                "current keyring key; the account needs its details re-entered",
                row.service,
                row.provider,
                row.account_name,
            )
            return None

    def _get_secret(
        self, service: str, provider: str, account_name: str, field: str
    ) -> str:
        """Read one of an account's keyring fields ("" when absent)."""
        return (
            keyring_store.get_secret(
                keyring_store.active_credentials_service(),
                keyring_store.credential_secret_name(
                    service, provider, account_name, field
                ),
            )
            or ""
        )

    def _get_password(self, service: str, provider: str, account_name: str) -> str:
        """Read an account's password from the OS keyring ("" when absent)."""
        return self._get_secret(service, provider, account_name, "password")

    def get_credentials(
        self, service: str, provider: str, account_name: str
    ) -> dict[str, Any]:
        """Get credentials for an account, merging in keyring password.

        Parameters
        ----------
        service : str
            Financial service name (e.g. "credit_cards", "banks").
        provider : str
            Provider name within the service (e.g. "isracard", "hapoalim").
        account_name : str
            Identifier of the account.

        Returns
        -------
        dict[str, Any]
            Credential fields dict for the account with its keyring password
            merged in. The "password" key is always present (an empty string
            when none is stored); "idToken" only when a login saved one.

        Raises
        ------
        EntityNotFoundException
            If no credential row for the given account is found in the database.
        """
        cred = self._find_credential(service, provider, account_name)
        result = (
            {}
            if self._mode_of(cred) == CredentialStorage.NOTHING.value
            else decrypt_fields(cred.fields)
        )
        result["password"] = self._get_password(service, provider, account_name)
        id_token = self._get_secret(service, provider, account_name, "idToken")
        if id_token:
            result["idToken"] = id_token
        return result

    def save_id_token(
        self,
        service: str,
        provider: str,
        account_name: str,
        token: str,
        email: str | None,
    ) -> bool:
        """Save the token that lets an account's next login skip the SMS code.

        Parameters
        ----------
        service : str
            Financial service name (e.g. "banks").
        provider : str
            Provider name within the service (e.g. "onezero").
        account_name : str
            Identifier of the account.
        token : str
            The token the login obtained.
        email : str or None
            The login the token was issued to.

        Returns
        -------
        bool
            False when the account saves no login details, or now uses another
            login than the token's.

        Raises
        ------
        EntityNotFoundException
            If no credential row for the given account is found in the database.
        """
        cred = self._find_credential(service, provider, account_name)
        if not _may_store("idToken", self._mode_of(cred)):
            return False
        if decrypt_fields(cred.fields).get("email") != email:
            return False
        keyring_store.set_secret(
            keyring_store.active_credentials_service(),
            keyring_store.credential_secret_name(
                service, provider, account_name, "idToken"
            ),
            token,
        )
        self._delete_secrets(service, provider, account_name, _RETIRED_SECRETS)
        return True

    def save_credentials(
        self,
        service: str,
        provider: str,
        account_name: str,
        credentials: dict[str, Any],
        storage_mode: str | None = None,
    ) -> None:
        """Persist credentials for an account, routing sensitive fields to the OS Keyring.

        Parameters
        ----------
        service : str
            Financial service name (e.g. "credit_cards", "banks").
        provider : str
            Provider name within the service (e.g. "isracard", "hapoalim").
        account_name : str
            Identifier of the account.
        credentials : dict[str, Any]
            All credential fields for the account, including the password.
        storage_mode : str, optional
            A ``CredentialStorage`` value to switch the account to. ``None``
            keeps the account's current mode ("all" for a new account).

        Notes
        -----
        A field the storage mode excludes is never written, whoever the caller
        is, and any value saved for it earlier is deleted.

        Fields matching ``_SENSITIVE_FIELDS`` are stored in the OS Keyring; all
        remaining fields are persisted to the database. A saved ID token is
        deleted when any of those remaining fields changes: it belongs to the
        login it was issued to, and would go on opening that one. ``_RETIRED_SECRETS`` are never saved, and
        one left by an earlier version is deleted. This method upserts: it creates a new credential row if one
        does not exist, or updates the fields on the existing row.
        """
        existing = self.db.execute(
            select(Credential).where(
                Credential.service == service,
                Credential.provider == provider,
                Credential.account_name == account_name,
            )
        ).scalar_one_or_none()
        mode = storage_mode or (
            self._mode_of(existing)
            if existing is not None
            else CredentialStorage.ALL.value
        )
        fields = {
            k: v
            for k, v in credentials.items()
            if k not in _RETIRED_SECRETS and _may_store(k, mode)
        }
        self._delete_secrets(service, provider, account_name, _RETIRED_SECRETS)

        for sensitive_field in _SENSITIVE_FIELDS:
            value = fields.pop(sensitive_field, None)
            if not _may_store(sensitive_field, mode):
                self._delete_secrets(
                    service, provider, account_name, (sensitive_field,)
                )
            elif value is not None:
                keyring_store.set_secret(
                    keyring_store.active_credentials_service(),
                    keyring_store.credential_secret_name(
                        service, provider, account_name, sensitive_field
                    ),
                    value or "",
                )

        if existing is not None and self._try_decrypt(existing) != fields:
            self._delete_secrets(service, provider, account_name, ("idToken",))

        stored_fields = encrypt_fields(fields)
        if existing is not None:
            existing.fields = stored_fields
            existing.storage_mode = mode
        else:
            self.db.add(
                Credential(
                    service=service,
                    provider=provider,
                    account_name=account_name,
                    fields=stored_fields,
                    storage_mode=mode,
                )
            )
        self.db.commit()

    def delete_credentials(
        self, service: str, provider: str, account_name: str
    ) -> None:
        """Delete a credential from DB and clean up keyring entries.

        Parameters
        ----------
        service : str
            Financial service name (e.g. "credit_cards", "banks").
        provider : str
            Provider name within the service (e.g. "isracard", "hapoalim").
        account_name : str
            Identifier of the account.

        Raises
        ------
        EntityNotFoundException
            If no credential row for the given account is found in the database.

        Notes
        -----
        After removing the database row, also deletes every Keyring entry
        this or an earlier version can have written. Entries that do not exist
        are silently ignored.
        """
        cred = self._find_credential(service, provider, account_name)
        self.db.delete(cred)
        self.db.commit()

        self._delete_secrets(
            service, provider, account_name, _SENSITIVE_FIELDS + _RETIRED_SECRETS
        )

    @staticmethod
    def _delete_secrets(
        service: str, provider: str, account_name: str, fields: tuple[str, ...]
    ) -> None:
        """Delete an account's keyring entries for the given fields."""
        for field in fields:
            keyring_store.delete_secret(
                keyring_store.active_credentials_service(),
                keyring_store.credential_secret_name(
                    service, provider, account_name, field
                ),
            )

    def list_accounts(self) -> list[dict[str, str]]:
        """Get a flat list of all configured accounts.

        Returns
        -------
        list[dict[str, str]]
            List of dicts, one per stored credential row, each containing the
            keys: service, provider, account_name and storage_mode (a
            ``CredentialStorage`` value).
        """
        rows = self.db.execute(select(Credential)).scalars().all()
        return [
            {
                "service": row.service,
                "provider": row.provider,
                "account_name": row.account_name,
                "storage_mode": self._mode_of(row),
            }
            for row in rows
        ]

    def list_account_statuses(self) -> list[dict[str, Any]]:
        """List every account with the health of its stored credentials.

        Returns
        -------
        list[dict[str, Any]]
            One dict per credential row with ``service``, ``provider``,
            ``account_name``, ``fields_readable`` (False when the encrypted
            fields cannot be decrypted with the current keyring key),
            ``has_password`` (whether the OS keyring holds a password) and
            ``storage_mode`` (a ``CredentialStorage`` value).
        """
        rows = self.db.execute(select(Credential)).scalars().all()
        return [
            {
                "service": row.service,
                "provider": row.provider,
                "account_name": row.account_name,
                "fields_readable": self._try_decrypt(row) is not None,
                "has_password": bool(
                    self._get_password(row.service, row.provider, row.account_name)
                ),
                "storage_mode": self._mode_of(row),
            }
            for row in rows
        ]

    def get_all_credentials(self) -> dict[str, dict[str, dict[str, dict[str, Any]]]]:
        """Get all credentials as nested dict with keyring passwords filled in.

        Returns
        -------
        dict[str, dict[str, dict[str, dict[str, Any]]]]
            Nested dict in the form
            ``{service: {provider: {account_name: {field: value}}}}``
            for all stored credential rows, with the "password" field for each
            account merged in from the OS Keyring. The "password" key is always
            present; it is an empty string if no password has been stored in the
            keyring. A row whose fields cannot be decrypted contributes only
            that password key, so the rest of the accounts stay usable.
        """
        rows = self.db.execute(select(Credential)).scalars().all()
        result: dict[str, dict[str, dict[str, dict[str, Any]]]] = {}
        for row in rows:
            result.setdefault(row.service, {}).setdefault(row.provider, {})
            fields = self._try_decrypt(row) or {}
            fields["password"] = self._get_password(
                row.service, row.provider, row.account_name
            )
            result[row.service][row.provider][row.account_name] = fields
        return result

    def migrate_from_yaml(self, credentials_path: str) -> None:
        """One-time migration: import existing YAML credentials into DB.

        Skips the import if the credentials table already has data.
        Only imports non-sensitive fields; passwords remain in keyring.

        The legacy YAML file is deleted afterwards in either case — old
        installs may have plaintext secrets sitting in it, and nothing
        reads it once the DB is populated.
        """
        existing = self.db.execute(select(Credential)).first()
        if existing is not None:
            self._remove_legacy_yaml(credentials_path)
            return

        if not os.path.exists(credentials_path):
            return

        with open(credentials_path, encoding="utf-8") as f:
            all_creds = yaml.safe_load(f) or {}

        for service, providers in all_creds.items():
            if not isinstance(providers, dict):
                continue
            for provider, accounts in providers.items():
                if not isinstance(accounts, dict):
                    continue
                for account_name, fields in accounts.items():
                    if not isinstance(fields, dict):
                        continue
                    clean_fields = {
                        k: v for k, v in fields.items() if k not in _SENSITIVE_FIELDS
                    }
                    self.db.add(
                        Credential(
                            service=service,
                            provider=provider,
                            account_name=account_name,
                            fields=encrypt_fields(clean_fields),
                        )
                    )
        self.db.commit()
        self._remove_legacy_yaml(credentials_path)

    @staticmethod
    def _remove_legacy_yaml(credentials_path: str) -> None:
        """Delete the legacy plaintext credentials YAML, best-effort."""
        if not os.path.exists(credentials_path):
            return
        try:
            os.remove(credentials_path)
            logger.info(
                "Removed legacy credentials file %s (data lives in the DB "
                "and OS keyring now)",
                credentials_path,
            )
        except OSError as exc:  # pragma: no cover - permissions edge case
            logger.warning(
                "Could not remove legacy credentials file %s: %s",
                credentials_path,
                exc,
            )

    def encrypt_plaintext_rows(self) -> int:
        """Encrypt any credential rows written before at-rest encryption.

        Idempotent startup migration: rows already carrying the encryption
        envelope are left untouched.

        Returns
        -------
        int
            Number of rows that were rewritten encrypted.
        """
        rows = self.db.execute(select(Credential)).scalars().all()
        migrated = 0
        for row in rows:
            if is_encrypted(row.fields):
                continue
            row.fields = encrypt_fields(dict(row.fields))
            migrated += 1
        if migrated:
            self.db.commit()
            logger.info("Encrypted %d legacy plaintext credential rows", migrated)
        return migrated
