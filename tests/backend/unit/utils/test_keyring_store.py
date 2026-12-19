"""Unit tests for the OS-keyring access layer (backend/utils/keyring_store.py)."""

import pytest
from unittest.mock import patch

import keyring.errors as _real_keyring_errors

from backend.errors import ValidationException
from backend.uninstall import cleanup
from backend.utils import keyring_store


@pytest.fixture
def mock_keyring():
    """Mock the keyring module inside the store."""
    with patch("backend.utils.keyring_store.keyring") as mk:
        mk.errors = _real_keyring_errors
        yield mk


class TestServiceNaming:
    """Tests for service names and entry-name formatting."""

    def test_active_service_demo_mode(self):
        """Verify the '-demo' namespace is used in demo mode."""
        with patch("backend.utils.keyring_store.AppConfig") as MockConfig:
            MockConfig.return_value.is_demo_mode = True
            assert (
                keyring_store.active_credentials_service()
                == "finance-analysis-app-demo"
            )

    def test_active_service_normal_mode(self):
        """Verify the plain namespace is used outside demo mode."""
        with patch("backend.utils.keyring_store.AppConfig") as MockConfig:
            MockConfig.return_value.is_demo_mode = False
            assert (
                keyring_store.active_credentials_service() == "finance-analysis-app"
            )

    def test_credential_secret_name_format(self):
        """Verify the canonical underscore-delimited entry name."""
        assert (
            keyring_store.credential_secret_name(
                "banks", "hapoalim", "Main Account", "password"
            )
            == "banks_hapoalim_Main Account_password"
        )


class TestSecretOperations:
    """Tests for get/set/delete pass-through behavior."""

    def test_get_secret_reads_keyring(self, mock_keyring):
        """Verify get_secret proxies to keyring.get_password."""
        mock_keyring.get_password.return_value = "s3cret"
        assert keyring_store.get_secret("svc", "name") == "s3cret"
        mock_keyring.get_password.assert_called_once_with("svc", "name")

    def test_set_secret_writes_keyring(self, mock_keyring):
        """Verify set_secret proxies to keyring.set_password."""
        keyring_store.set_secret("svc", "name", "value")
        mock_keyring.set_password.assert_called_once_with("svc", "name", "value")

    def test_set_secret_validates_backend_first(self, mock_keyring, monkeypatch):
        """Verify an insecure backend blocks the write."""
        monkeypatch.delenv("FAD_ALLOW_INSECURE_KEYRING", raising=False)
        monkeypatch.delenv("PYTHON_KEYRING_BACKEND", raising=False)
        mock_keyring.get_keyring.return_value = _FakeInsecureBackend()

        with pytest.raises(ValidationException):
            keyring_store.set_secret("svc", "name", "value")
        mock_keyring.set_password.assert_not_called()

    def test_delete_secret_returns_true_on_success(self, mock_keyring):
        """Verify delete_secret reports a successful deletion."""
        assert keyring_store.delete_secret("svc", "name") is True
        mock_keyring.delete_password.assert_called_once_with("svc", "name")

    def test_delete_secret_swallows_missing_entry(self, mock_keyring):
        """Verify a nonexistent entry is not an error."""
        mock_keyring.delete_password.side_effect = (
            _real_keyring_errors.PasswordDeleteError("not found")
        )
        assert keyring_store.delete_secret("svc", "name") is False


WINDOWS_CREDENTIAL_BYTES = 2560
LONG_VALUE = "".join(chr(ord("a") + i % 26) for i in range(3000))


def _utf16_bytes(value: str) -> int:
    """Size of a value as Windows Credential Manager stores it."""
    return len(value.encode("utf-16-le"))


class TestLongSecrets:
    """Tests for values longer than one Windows credential can hold.

    These run against the in-memory keyring (``memory_keyring``), so they
    exercise the real set/get/delete calls rather than a mock's.
    """

    def test_long_value_round_trips(self, memory_keyring):
        """Verify a 3000-character value reads back exactly as written."""
        keyring_store.set_secret("svc", "name", LONG_VALUE)

        assert keyring_store.get_secret("svc", "name") == LONG_VALUE

    def test_long_value_is_stored_in_entries_windows_accepts(self, memory_keyring):
        """Verify no single entry exceeds Credential Manager's 2560 bytes."""
        keyring_store.set_secret("svc", "name", LONG_VALUE)

        assert len(memory_keyring.store) > 1
        assert all(
            _utf16_bytes(stored) <= WINDOWS_CREDENTIAL_BYTES
            for stored in memory_keyring.store.values()
        )

    def test_long_non_bmp_value_round_trips_within_the_limit(self, memory_keyring):
        """Verify characters taking four UTF-16 bytes still fit every entry."""
        value = "\U0001f600" * 1500

        keyring_store.set_secret("svc", "name", value)

        assert keyring_store.get_secret("svc", "name") == value
        assert all(
            _utf16_bytes(stored) <= WINDOWS_CREDENTIAL_BYTES
            for stored in memory_keyring.store.values()
        )

    def test_short_value_stays_one_plain_entry(self, memory_keyring):
        """Verify a short secret is stored exactly as it always was."""
        keyring_store.set_secret("svc", "name", "s3cret")

        assert memory_keyring.store == {("svc", "name"): "s3cret"}

    def test_value_at_the_threshold_stays_one_plain_entry(self, memory_keyring):
        """Verify the longest unsplit value is still a single entry."""
        value = "x" * keyring_store._CHUNK_CHARS

        keyring_store.set_secret("svc", "name", value)

        assert memory_keyring.store == {("svc", "name"): value}

    def test_reading_a_short_value_writes_nothing(self, memory_keyring):
        """Verify a read leaves an existing short secret untouched."""
        memory_keyring.store[("svc", "name")] = "s3cret"

        assert keyring_store.get_secret("svc", "name") == "s3cret"
        assert memory_keyring.store == {("svc", "name"): "s3cret"}

    def test_long_value_stored_before_chunking_still_reads(self, memory_keyring):
        """Verify a long value written as one entry (macOS) reads unchanged."""
        memory_keyring.store[("svc", "name")] = LONG_VALUE

        assert keyring_store.get_secret("svc", "name") == LONG_VALUE
        assert memory_keyring.store == {("svc", "name"): LONG_VALUE}

    def test_delete_removes_every_part(self, memory_keyring):
        """Verify deleting a long value leaves no entry behind."""
        keyring_store.set_secret("svc", "name", LONG_VALUE)

        assert keyring_store.delete_secret("svc", "name") is True
        assert memory_keyring.store == {}
        assert keyring_store.get_secret("svc", "name") is None

    def test_delete_leaves_other_secrets_alone(self, memory_keyring):
        """Verify deleting a long value touches only its own entries."""
        keyring_store.set_secret("svc", "other", "keep")
        keyring_store.set_secret("svc", "name", LONG_VALUE)

        keyring_store.delete_secret("svc", "name")

        assert memory_keyring.store == {("svc", "other"): "keep"}

    def test_short_value_over_long_one_leaves_no_orphans(self, memory_keyring):
        """Verify overwriting a long value with a short one drops its parts."""
        keyring_store.set_secret("svc", "name", LONG_VALUE)

        keyring_store.set_secret("svc", "name", "short")

        assert memory_keyring.store == {("svc", "name"): "short"}

    def test_shorter_long_value_drops_the_surplus_parts(self, memory_keyring):
        """Verify a long value replaced by a less long one keeps only its parts."""
        keyring_store.set_secret("svc", "name", LONG_VALUE)
        shorter = LONG_VALUE[:1000]

        keyring_store.set_secret("svc", "name", shorter)

        assert keyring_store.get_secret("svc", "name") == shorter
        assert len(memory_keyring.store) == 1 + 2
        keyring_store.delete_secret("svc", "name")
        assert memory_keyring.store == {}

    def test_long_value_over_short_one_round_trips(self, memory_keyring):
        """Verify a short secret can grow into a long one."""
        keyring_store.set_secret("svc", "name", "short")

        keyring_store.set_secret("svc", "name", LONG_VALUE)

        assert keyring_store.get_secret("svc", "name") == LONG_VALUE

    def test_missing_part_reads_as_not_stored(self, memory_keyring):
        """Verify a value that lost a part is reported absent, not truncated."""
        keyring_store.set_secret("svc", "name", LONG_VALUE)
        del memory_keyring.store[("svc", keyring_store._chunk_name("name", 1))]

        assert keyring_store.get_secret("svc", "name") is None

    def test_value_that_looks_like_a_manifest_round_trips(self, memory_keyring):
        """Verify a secret equal to a manifest is not mistaken for one."""
        value = f"{keyring_store._CHUNK_MARKER}3"

        keyring_store.set_secret("svc", "name", value)

        assert keyring_store.get_secret("svc", "name") == value
        keyring_store.delete_secret("svc", "name")
        assert memory_keyring.store == {}


class _FakeInsecureBackend:
    """Stand-in whose module path matches a known-insecure backend."""


_FakeInsecureBackend.__module__ = "keyrings.alt.file"


class _FakeSecureBackend:
    """Stand-in whose module path matches a real OS backend."""


_FakeSecureBackend.__module__ = "keyring.backends.macOS"


class TestEnsureSecureBackend:
    """Tests for the insecure-backend guard."""

    @pytest.fixture(autouse=True)
    def _clear_overrides(self, monkeypatch):
        """Remove the opt-in env vars the global test fixture sets."""
        monkeypatch.delenv("FAD_ALLOW_INSECURE_KEYRING", raising=False)
        monkeypatch.delenv("PYTHON_KEYRING_BACKEND", raising=False)

    def test_insecure_backend_raises(self, mock_keyring):
        """Verify a plaintext/fail backend is rejected with a clear error."""
        mock_keyring.get_keyring.return_value = _FakeInsecureBackend()
        with pytest.raises(ValidationException):
            keyring_store.ensure_secure_backend()

    def test_secure_backend_passes(self, mock_keyring):
        """Verify a real OS backend passes the check."""
        mock_keyring.get_keyring.return_value = _FakeSecureBackend()
        keyring_store.ensure_secure_backend()

    def test_explicit_backend_env_is_respected(self, mock_keyring, monkeypatch):
        """Verify PYTHON_KEYRING_BACKEND counts as deliberate opt-in."""
        monkeypatch.setenv(
            "PYTHON_KEYRING_BACKEND", "keyrings.alt.file.PlaintextKeyring"
        )
        mock_keyring.get_keyring.return_value = _FakeInsecureBackend()
        keyring_store.ensure_secure_backend()

    def test_allow_insecure_env_is_respected(self, mock_keyring, monkeypatch):
        """Verify FAD_ALLOW_INSECURE_KEYRING=1 bypasses the check."""
        monkeypatch.setenv("FAD_ALLOW_INSECURE_KEYRING", "1")
        mock_keyring.get_keyring.return_value = _FakeInsecureBackend()
        keyring_store.ensure_secure_backend()


class TestUninstallCleanupDriftGuard:
    """Pins cleanup.py's deliberately-duplicated constants to the store.

    ``backend/uninstall/cleanup.py`` keeps its own lazy keyring import (and
    literal service names) so the standalone uninstall CLI works even when
    the keyring package is broken. These assertions ensure the duplicates
    can never drift from the canonical values here.
    """

    def test_service_names_match(self):
        """Verify cleanup wipes exactly the store's service namespaces."""
        assert tuple(cleanup.KEYRING_SERVICE_NAMES) == keyring_store.SERVICE_NAMES

    def test_service_level_keys_match(self):
        """Verify cleanup wipes the field-encryption key by its real name."""
        assert tuple(cleanup.SERVICE_LEVEL_KEYS) == (
            keyring_store.FIELD_ENCRYPTION_KEY_NAME,
        )

    def test_entry_name_format_matches(self):
        """Verify cleanup's f-string key format equals credential_secret_name."""
        expected = keyring_store.credential_secret_name(
            "banks", "hapoalim", "Main", "password"
        )
        svc, provider, account, field_name = "banks", "hapoalim", "Main", "password"
        assert f"{svc}_{provider}_{account}_{field_name}" == expected

    def test_cleanup_removes_every_part_of_a_long_secret(self, memory_keyring):
        """Verify uninstall leaves no part of a secret the store split up."""
        for service in keyring_store.SERVICE_NAMES:
            keyring_store.set_secret(
                service,
                keyring_store.credential_secret_name(
                    "banks", "onezero", "Main", "otpLongTermToken"
                ),
                LONG_VALUE,
            )
        assert len(memory_keyring.store) > len(keyring_store.SERVICE_NAMES)

        _, _, errors = cleanup._delete_keyring_entries(
            [("banks", "onezero", "Main")], dry_run=False
        )

        assert errors == []
        assert memory_keyring.store == {}
