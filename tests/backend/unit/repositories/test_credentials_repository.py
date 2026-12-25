"""Unit tests for CredentialsRepository DB-backed credential CRUD operations."""

import json

import pytest
import yaml
from unittest.mock import patch

from cryptography.fernet import Fernet

import keyring.errors as _real_keyring_errors
from sqlalchemy import select

from backend.errors import EntityNotFoundException, ValidationException
from backend.models.credential import Credential
from backend.repositories.credentials_repository import CredentialsRepository
from backend.utils import keyring_store
from backend.utils.crypto import ENCRYPTED_MARKER, decrypt_fields, is_encrypted


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture
def mock_keyring():
    """Mock the keyring module (inside keyring_store) to avoid OS keyring access."""
    with patch("backend.utils.keyring_store.keyring") as mk:
        mk.get_password.return_value = "secret123"
        mk.set_password.return_value = None
        mk.delete_password.return_value = None
        # Preserve real errors module so `except keyring.errors.X` works
        mk.errors = _real_keyring_errors
        yield mk


@pytest.fixture
def seeded_repo(db_session, mock_keyring):
    """Create a CredentialsRepository with two seeded credentials."""
    db_session.add(
        Credential(
            service="banks",
            provider="hapoalim",
            account_name="Main Account",
            fields={"userCode": "test_code"},
        )
    )
    db_session.add(
        Credential(
            service="credit_cards",
            provider="isracard",
            account_name="Account 1",
            fields={"id": "000000000", "card6Digits": "123456"},
        )
    )
    db_session.commit()
    return CredentialsRepository(db_session)


@pytest.fixture
def empty_repo(db_session, mock_keyring):
    """Create a CredentialsRepository with no credentials."""
    return CredentialsRepository(db_session)


# ---------------------------------------------------------------------------
# Class 1: Read operations
# ---------------------------------------------------------------------------


class TestCredentialsRepositoryRead:
    """Tests for reading credentials from the database."""

    def test_get_credentials(self, seeded_repo, mock_keyring):
        """Verify get_credentials returns fields merged with keyring password."""
        result = seeded_repo.get_credentials("banks", "hapoalim", "Main Account")
        assert result["userCode"] == "test_code"
        assert result["password"] == "secret123"

    def test_get_credentials_not_found(self, seeded_repo):
        """Verify get_credentials raises EntityNotFoundException for missing account."""
        with pytest.raises(EntityNotFoundException):
            seeded_repo.get_credentials("banks", "hapoalim", "Nonexistent")

    def test_list_accounts(self, seeded_repo):
        """Verify list_accounts returns flat list of all accounts."""
        accounts = seeded_repo.list_accounts()
        assert len(accounts) == 2
        tuples = {(a["service"], a["provider"], a["account_name"]) for a in accounts}
        assert ("banks", "hapoalim", "Main Account") in tuples
        assert ("credit_cards", "isracard", "Account 1") in tuples

    def test_list_accounts_empty(self, empty_repo):
        """Verify list_accounts returns empty list when no credentials."""
        assert empty_repo.list_accounts() == []

    def test_get_all_credentials(self, seeded_repo, mock_keyring):
        """Verify get_all_credentials returns nested dict with passwords."""
        result = seeded_repo.get_all_credentials()
        assert "banks" in result
        assert "hapoalim" in result["banks"]
        assert "Main Account" in result["banks"]["hapoalim"]
        assert result["banks"]["hapoalim"]["Main Account"]["password"] == "secret123"


class TestCredentialsRepositoryKeyring:
    """What an account keeps in the keyring, and what is deleted from it."""

    @pytest.fixture
    def repo(self, db_session):
        """A repository over a keyring that stores what it is given."""
        store: dict[tuple[str, str], str] = {}

        def delete(svc: str, name: str) -> None:
            """Delete an entry, refusing a missing one as real backends do."""
            if store.pop((svc, name), None) is None:
                raise _real_keyring_errors.PasswordDeleteError(name)

        with patch("backend.utils.keyring_store.keyring") as mk:
            mk.get_password.side_effect = lambda svc, name: store.get((svc, name))
            mk.set_password.side_effect = lambda svc, name, v: store.__setitem__(
                (svc, name), v
            )
            mk.delete_password.side_effect = delete
            mk.errors = _real_keyring_errors
            yield CredentialsRepository(db_session)

    def test_a_saved_id_token_is_read_back(self, repo):
        """The next login finds the token beside the rest of the login."""
        account = ("banks", "onezero", "Joint")
        login = {"email": "a@b.c", "password": "pw"}
        repo.save_credentials(*account, login)

        assert repo.save_id_token(*account, "TOKEN", email="a@b.c") is True
        assert repo.get_credentials(*account) == {**login, "idToken": "TOKEN"}

        repo.save_credentials(*account, {"email": "a@b.c", "password": "new"})
        assert repo.get_credentials(*account)["idToken"] == "TOKEN"

    def test_another_login_drops_the_id_token(self, repo):
        """A token must not go on opening the login the account had before."""
        account = ("banks", "onezero", "Joint")
        repo.save_credentials(*account, {"email": "a@b.c", "password": "pw"})
        repo.save_id_token(*account, "TOKEN", email="a@b.c")

        repo.save_credentials(*account, {"email": "other@b.c", "password": "pw"})

        assert "idToken" not in repo.get_credentials(*account)
        assert repo.save_id_token(*account, "LATE", email="a@b.c") is False
        assert "idToken" not in repo.get_credentials(*account)

    def test_the_storage_choice_covers_the_id_token(self, repo):
        """Kept without the password, erased and refused when nothing is saved."""
        account = ("banks", "onezero", "Joint")
        login = {"email": "a@b.c"}
        repo.save_credentials(*account, {**login, "password": "pw"})
        repo.save_id_token(*account, "TOKEN", email="a@b.c")

        repo.save_credentials(*account, login, storage_mode="no_password")
        assert repo.get_credentials(*account)["idToken"] == "TOKEN"

        repo.save_credentials(*account, login, storage_mode="nothing")
        assert repo.save_id_token(*account, "TOKEN", email="a@b.c") is False
        assert repo.get_credentials(*account) == {"password": ""}

    def test_the_old_one_login_token_is_never_saved_or_read(self, repo):
        """One handed in is dropped, and one an earlier version left is deleted."""
        account = ("banks", "onezero", "Joint")
        service = keyring_store.active_credentials_service()
        name = keyring_store.credential_secret_name(*account, "otpLongTermToken")
        keyring_store.set_secret(service, name, "OLD")

        repo.save_credentials(
            *account, {"email": "a@b.c", "password": "pw", "otpLongTermToken": "NEW"}
        )

        assert repo.get_credentials(*account) == {"email": "a@b.c", "password": "pw"}
        assert keyring_store.get_secret(service, name) is None

    def test_disconnecting_deletes_every_token(self, repo):
        """Neither the ID token nor an old one stays in the keyring."""
        account = ("banks", "onezero", "Joint")
        repo.save_credentials(*account, {"email": "a@b.c", "password": "pw"})
        service = keyring_store.active_credentials_service()
        name = keyring_store.credential_secret_name(*account, "otpLongTermToken")
        keyring_store.set_secret(service, name, "OLD")

        id_name = keyring_store.credential_secret_name(*account, "idToken")
        keyring_store.set_secret(service, id_name, "TOKEN")

        repo.delete_credentials(*account)

        assert keyring_store.get_secret(service, name) is None
        assert keyring_store.get_secret(service, id_name) is None

    def test_no_password_mode_deletes_and_never_rewrites_the_password(self, repo):
        """Switching drops the saved password, keeps the rest, and stays so."""
        account = ("banks", "onezero", "Joint")
        login = {"email": "a@b.c", "password": "pw"}
        repo.save_credentials(*account, login)

        repo.save_credentials(*account, {"email": "a@b.c"}, storage_mode="no_password")
        assert repo.get_credentials(*account) == {
            "email": "a@b.c", "password": "",
        }

        repo.save_credentials(*account, login)
        assert repo.get_storage_mode(*account) == "no_password"
        assert repo.get_credentials(*account)["password"] == ""

    def test_nothing_mode_erases_every_detail(self, repo, db_session):
        """No field or password of the account is left anywhere."""
        account = ("banks", "onezero", "Joint")
        login = {"email": "a@b.c", "password": "pw"}
        repo.save_credentials(*account, login)

        repo.save_credentials(*account, login, storage_mode="nothing")

        row = db_session.execute(select(Credential)).scalar_one()
        assert decrypt_fields(row.fields) == {}
        assert repo.get_credentials(*account) == {"password": ""}
        [status] = repo.list_account_statuses()
        assert status["storage_mode"] == "nothing"
        assert status["has_password"] is False


# ---------------------------------------------------------------------------
# Class 2: Write operations
# ---------------------------------------------------------------------------


class TestCredentialsRepositoryWrite:
    """Tests for saving and deleting credentials."""

    def test_save_credentials_new(self, empty_repo, mock_keyring):
        """Verify saving a new credential stores fields in DB and password in keyring."""
        empty_repo.save_credentials(
            "banks", "hapoalim", "Main",
            {"userCode": "abc", "password": "mypass"},
        )

        accounts = empty_repo.list_accounts()
        assert len(accounts) == 1
        mock_keyring.set_password.assert_called_once()

    def test_save_credentials_upsert(self, seeded_repo, mock_keyring):
        """Verify saving to existing account updates fields."""
        seeded_repo.save_credentials(
            "banks", "hapoalim", "Main Account",
            {"userCode": "new_code", "password": "newpass"},
        )

        result = seeded_repo.get_credentials("banks", "hapoalim", "Main Account")
        assert result["userCode"] == "new_code"

    def test_delete_credentials(self, seeded_repo, mock_keyring):
        """Verify deleting a credential removes DB row and keyring entries."""
        seeded_repo.delete_credentials("banks", "hapoalim", "Main Account")

        accounts = seeded_repo.list_accounts()
        assert len(accounts) == 1
        assert mock_keyring.delete_password.called

    def test_delete_credentials_not_found(self, seeded_repo):
        """Verify deleting nonexistent credential raises EntityNotFoundException."""
        with pytest.raises(EntityNotFoundException):
            seeded_repo.delete_credentials("banks", "hapoalim", "Nonexistent")


# ---------------------------------------------------------------------------
# Class 3: Migration from YAML
# ---------------------------------------------------------------------------


class TestCredentialsRepositoryMigration:
    """Tests for one-time YAML migration."""

    def test_migrate_from_yaml(self, empty_repo, tmp_path, mock_keyring):
        """Verify YAML credentials are migrated into DB."""
        creds = {
            "banks": {
                "hapoalim": {
                    "Main Account": {"userCode": "test_code", "password": ""},
                }
            },
            "credit_cards": {},
        }
        creds_path = str(tmp_path / "credentials.yaml")
        with open(creds_path, "w") as f:
            yaml.dump(creds, f)

        empty_repo.migrate_from_yaml(creds_path)

        accounts = empty_repo.list_accounts()
        assert len(accounts) == 1
        assert accounts[0]["provider"] == "hapoalim"

    def test_migrate_skips_when_table_not_empty(self, seeded_repo, tmp_path, mock_keyring):
        """Verify migration is skipped when credentials already exist."""
        creds = {"banks": {"leumi": {"New Account": {"userCode": "new"}}}}
        creds_path = str(tmp_path / "credentials.yaml")
        with open(creds_path, "w") as f:
            yaml.dump(creds, f)

        seeded_repo.migrate_from_yaml(creds_path)

        accounts = seeded_repo.list_accounts()
        assert not any(a["provider"] == "leumi" for a in accounts)


# ---------------------------------------------------------------------------
# Class 4: Migration edge cases
# ---------------------------------------------------------------------------


class TestCredentialsRepositoryMigrationEdgeCases:
    """Tests for YAML migration edge cases."""

    def test_migrate_skips_when_file_not_found(self, empty_repo):
        """Verify migration returns silently when YAML file does not exist."""
        empty_repo.migrate_from_yaml("/nonexistent/path/credentials.yaml")

        accounts = empty_repo.list_accounts()
        assert len(accounts) == 0

    def test_migrate_skips_non_dict_entries(self, empty_repo, tmp_path, mock_keyring):
        """Verify migration skips entries where services, providers, or accounts are not dicts."""
        creds = {
            "banks": {
                "hapoalim": {
                    "Main Account": {"userCode": "abc"},
                    "Bad Account": "not_a_dict",
                },
                "bad_provider": "not_a_dict",
            },
            "bad_service": "not_a_dict",
        }
        creds_path = str(tmp_path / "credentials.yaml")
        with open(creds_path, "w") as f:
            yaml.dump(creds, f)

        empty_repo.migrate_from_yaml(creds_path)

        accounts = empty_repo.list_accounts()
        assert len(accounts) == 1
        assert accounts[0]["account_name"] == "Main Account"


# ---------------------------------------------------------------------------
# Class 5: At-rest field encryption
# ---------------------------------------------------------------------------


class TestCredentialsRepositoryEncryption:
    """Tests for Fernet encryption of the DB fields column."""

    def test_save_stores_encrypted_envelope(self, empty_repo, db_session, mock_keyring):
        """Verify saved fields hit the DB as ciphertext, not plaintext."""
        empty_repo.save_credentials(
            "banks", "hapoalim", "Main",
            {"userCode": "abc", "id": "123456789", "password": "pw"},
        )

        row = db_session.execute(select(Credential)).scalar_one()
        assert set(row.fields.keys()) == {ENCRYPTED_MARKER}
        assert "123456789" not in str(row.fields)

    def test_get_credentials_decrypts_envelope(self, empty_repo, mock_keyring):
        """Verify reads transparently decrypt what save encrypted."""
        empty_repo.save_credentials(
            "banks", "hapoalim", "Main",
            {"userCode": "abc", "password": "pw"},
        )

        result = empty_repo.get_credentials("banks", "hapoalim", "Main")
        assert result["userCode"] == "abc"

    def test_legacy_plaintext_rows_remain_readable(self, seeded_repo):
        """Verify rows written before encryption existed still read fine."""
        result = seeded_repo.get_credentials("banks", "hapoalim", "Main Account")
        assert result["userCode"] == "test_code"

    def test_encrypt_plaintext_rows_migrates_legacy_rows(
        self, seeded_repo, db_session
    ):
        """Verify the startup migration encrypts plaintext rows in place."""
        migrated = seeded_repo.encrypt_plaintext_rows()

        assert migrated == 2
        rows = db_session.execute(select(Credential)).scalars().all()
        assert all(is_encrypted(row.fields) for row in rows)
        # Data survives the rewrite.
        result = seeded_repo.get_credentials("banks", "hapoalim", "Main Account")
        assert result["userCode"] == "test_code"

    def test_encrypt_plaintext_rows_is_idempotent(self, seeded_repo):
        """Verify a second migration pass touches nothing."""
        assert seeded_repo.encrypt_plaintext_rows() == 2
        assert seeded_repo.encrypt_plaintext_rows() == 0

    def test_migrated_yaml_rows_are_encrypted(self, empty_repo, db_session, tmp_path, mock_keyring):
        """Verify YAML-imported rows land encrypted."""
        creds_path = str(tmp_path / "credentials.yaml")
        with open(creds_path, "w") as f:
            yaml.dump({"banks": {"hapoalim": {"Main": {"userCode": "x"}}}}, f)

        empty_repo.migrate_from_yaml(creds_path)

        row = db_session.execute(select(Credential)).scalar_one()
        assert is_encrypted(row.fields)
        assert decrypt_fields(row.fields) == {"userCode": "x"}


# ---------------------------------------------------------------------------
# Class 6: Legacy YAML removal
# ---------------------------------------------------------------------------


class TestCredentialsRepositoryYamlRemoval:
    """Tests for deleting the legacy plaintext credentials YAML."""

    def test_yaml_removed_after_migration(self, empty_repo, tmp_path, mock_keyring):
        """Verify the YAML file is deleted once its data is imported."""
        creds_path = tmp_path / "credentials.yaml"
        with open(creds_path, "w") as f:
            yaml.dump({"banks": {"hapoalim": {"Main": {"userCode": "x"}}}}, f)

        empty_repo.migrate_from_yaml(str(creds_path))

        assert empty_repo.list_accounts()
        assert not creds_path.exists()

    def test_yaml_removed_when_migration_skipped(
        self, seeded_repo, tmp_path, mock_keyring
    ):
        """Verify a lingering YAML is deleted even on already-migrated installs."""
        creds_path = tmp_path / "credentials.yaml"
        with open(creds_path, "w") as f:
            yaml.dump({"banks": {"leumi": {"Old": {"userCode": "y"}}}}, f)

        seeded_repo.migrate_from_yaml(str(creds_path))

        assert not creds_path.exists()

    def test_missing_yaml_is_a_noop(self, empty_repo):
        """Verify migration with no YAML file neither raises nor imports."""
        empty_repo.migrate_from_yaml("/nonexistent/credentials.yaml")
        assert empty_repo.list_accounts() == []


# ---------------------------------------------------------------------------
# Class 7: Keyring edge cases
# ---------------------------------------------------------------------------


class TestCredentialsRepositoryKeyringEdgeCases:
    """Tests for keyring error handling via the keyring store."""

    def test_delete_credentials_handles_keyring_error(self, seeded_repo, mock_keyring):
        """Verify keyring.PasswordDeleteError is silently caught during delete."""
        mock_keyring.delete_password.side_effect = _real_keyring_errors.PasswordDeleteError(
            "No password found"
        )

        seeded_repo.delete_credentials("banks", "hapoalim", "Main Account")

        accounts = seeded_repo.list_accounts()
        assert len(accounts) == 1

    def test_save_uses_demo_namespace_in_demo_mode(
        self, empty_repo, mock_keyring
    ):
        """Verify passwords land in the '-demo' keyring service in demo mode."""
        with patch("backend.utils.keyring_store.AppConfig") as MockConfig:
            MockConfig.return_value.is_demo_mode = True

            empty_repo.save_credentials(
                "banks", "hapoalim", "Main", {"userCode": "x", "password": "pw"}
            )

        service_name, entry_name, _ = mock_keyring.set_password.call_args[0]
        assert service_name == "finance-analysis-app-demo"
        assert entry_name == "banks_hapoalim_Main_password"


# ---------------------------------------------------------------------------
# Rows encrypted under another machine's key
# ---------------------------------------------------------------------------


@pytest.fixture
def foreign_key_repo(seeded_repo, db_session):
    """Add a row encrypted with a field key this machine's keyring lacks."""
    foreign = Fernet(Fernet.generate_key())
    token = foreign.encrypt(json.dumps({"email": "a@b.c"}).encode()).decode()
    db_session.add(
        Credential(
            service="banks",
            provider="onezero",
            account_name="Moved",
            fields={ENCRYPTED_MARKER: token},
        )
    )
    db_session.commit()
    return seeded_repo


class TestCredentialsRepositoryUnreadableRows:
    """A row that cannot be decrypted must not hide the other accounts."""

    def test_get_all_credentials_survives_unreadable_row(self, foreign_key_repo):
        """Verify readable rows keep their fields and the unreadable one only its password."""
        result = foreign_key_repo.get_all_credentials()

        assert result["banks"]["hapoalim"]["Main Account"]["userCode"] == "test_code"
        assert result["banks"]["onezero"]["Moved"] == {"password": "secret123"}

    def test_get_credentials_still_raises_for_unreadable_row(self, foreign_key_repo):
        """Verify a direct read of the unreadable row reports it instead of returning blanks."""
        with pytest.raises(ValidationException):
            foreign_key_repo.get_credentials("banks", "onezero", "Moved")

    def test_list_account_statuses_flags_unreadable_row(self, foreign_key_repo):
        """Verify each account reports whether its fields decrypt."""
        statuses = {
            s["account_name"]: s for s in foreign_key_repo.list_account_statuses()
        }

        assert statuses["Main Account"]["fields_readable"] is True
        assert statuses["Moved"]["fields_readable"] is False

    def test_list_account_statuses_reports_missing_password(
        self, seeded_repo, mock_keyring
    ):
        """Verify has_password is False when the keyring holds no entry."""
        mock_keyring.get_password.return_value = None

        statuses = seeded_repo.list_account_statuses()

        assert statuses and all(s["has_password"] is False for s in statuses)

    def test_resaving_unreadable_row_makes_it_readable(self, foreign_key_repo):
        """Verify re-entering the details re-encrypts them under the current key."""
        foreign_key_repo.save_credentials(
            "banks", "onezero", "Moved",
            {"email": "new@b.c", "phoneNumber": "050", "password": "pw"},
        )

        result = foreign_key_repo.get_credentials("banks", "onezero", "Moved")
        assert result["email"] == "new@b.c"
