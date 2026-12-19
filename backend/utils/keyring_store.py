"""Single owner of all OS-keyring access.

Every backend module that needs the OS keyring goes through here: the
per-credential secrets (passwords, OTP tokens), the machine-wide
field-encryption key, demo-mode namespacing, and the insecure-backend
validation. No other backend module may import ``keyring`` directly.

The one deliberate exception is ``backend/uninstall/cleanup.py``, which
keeps its own lazy ``import keyring`` so the standalone uninstall CLI can
still run (and report "keyring unavailable") on machines where the keyring
package or backend is broken. A drift-guard unit test pins its service
names and key format to the constants defined here.

Where the ``keyring`` package itself is absent (serverless), reads answer
"nothing stored" and writes raise ``ValidationException``. See the import
block below.
"""

import logging
import os

try:
    import keyring
    import keyring.errors

    KEYRING_AVAILABLE = True
except ImportError:  # pragma: no cover - exercised only without keyring
    # Serverless deployments (Vercel) deliberately omit the OS-keyring stack:
    # there is no keystore in the sandbox, and the hosted demo never scrapes,
    # so it never needs a password. This module sits on the import path of
    # every credentials route (routes -> service -> repository -> here), so a
    # hard import made the WHOLE /api/credentials group vanish through
    # the optional-router import guard (now in backend/router_registry.py) —
    # the Data Sources page 404'd its
    # account list and rendered empty.
    #
    # Reads degrade to "nothing stored"; writes raise rather than silently
    # dropping a real user's password on a machine where keyring is simply
    # broken.
    keyring = None  # type: ignore[assignment]
    KEYRING_AVAILABLE = False

from backend.config import AppConfig
from backend.errors import ValidationException

_UNAVAILABLE_MESSAGE = (
    "The OS keyring is unavailable in this environment (the keyring package "
    "is not installed), so credentials cannot be stored. This is expected on "
    "the hosted demo, which never scrapes."
)

logger = logging.getLogger(__name__)

PROD_SERVICE = "finance-analysis-app"
DEMO_SERVICE = f"{PROD_SERVICE}-demo"
SERVICE_NAMES = (PROD_SERVICE, DEMO_SERVICE)

# Machine-wide Fernet key that encrypts the credentials table's fields
# column (see backend/utils/crypto.py). Always stored under PROD_SERVICE —
# it is per-machine, not per-mode.
FIELD_ENCRYPTION_KEY_NAME = "field-encryption-key"

# Windows Credential Manager refuses a credential over 2560 bytes, and
# keyring writes UTF-16: 1280 characters, 640 outside the Basic Multilingual
# Plane. CredWrite then fails with error 1783 ("The stub received bad data"),
# which is what OneZero's long-term token hit after every scrape, so it was
# never stored. A value over _CHUNK_CHARS is therefore stored as numbered
# part entries, and the entry under its own name holds only a manifest:
# _CHUNK_MARKER + the number of parts. 512 characters fit whatever they are
# (2048 bytes at most). The same layout is used on every backend, so reads
# and deletes need no platform switch. A value that itself starts with the
# marker is always stored in parts, so a manifest is never mistaken for one.
_CHUNK_CHARS = 512
_CHUNK_MARKER = "fad-keyring-chunked:v1:"
_CHUNK_NAME_INFIX = "::chunk"

# Backends that either silently drop secrets or write them to plaintext
# files. Storing a password (or the encryption key) there defeats the
# whole point of keyring-backed storage.
_INSECURE_BACKEND_MODULE_PREFIXES = (
    "keyring.backends.fail",
    "keyring.backends.null",
    "keyrings.alt",
)


def ensure_secure_backend() -> None:
    """Fail loudly when the active keyring backend cannot hold secrets safely.

    Without this check, ``keyring`` silently degrades on machines with no
    keystore daemon: secrets appear saved but land in a null backend (lost)
    or a plaintext file (leaked). An explicit ``PYTHON_KEYRING_BACKEND``
    env var counts as a deliberate operator choice (CI uses a plaintext
    backend on purpose), as does ``FAD_ALLOW_INSECURE_KEYRING=1``.

    Raises
    ------
    ValidationException
        If the resolved backend is a known-insecure one and no explicit
        override is set.
    """
    if not KEYRING_AVAILABLE:
        raise ValidationException(_UNAVAILABLE_MESSAGE)
    if os.environ.get("FAD_ALLOW_INSECURE_KEYRING") == "1":
        return
    if os.environ.get("PYTHON_KEYRING_BACKEND"):
        return

    backend = keyring.get_keyring()
    module = type(backend).__module__
    if module.startswith(_INSECURE_BACKEND_MODULE_PREFIXES):
        raise ValidationException(
            "No secure OS keyring backend is available "
            f"(active backend: {module}.{type(backend).__qualname__}). "
            "Secrets cannot be stored safely on this machine. Install/unlock "
            "your OS keyring (Windows Credential Manager, macOS Keychain, "
            "or a Secret Service daemon on Linux), or explicitly opt in to "
            "an insecure backend with FAD_ALLOW_INSECURE_KEYRING=1."
        )


def active_credentials_service() -> str:
    """Keyring service name for credential secrets, demo-aware.

    Returns
    -------
    str
        ``finance-analysis-app``, or the ``-demo`` variant when the app is
        in demo mode so dummy demo secrets never pollute real entries.
    """
    return DEMO_SERVICE if AppConfig().is_demo_mode else PROD_SERVICE


def credential_secret_name(
    service: str, provider: str, account_name: str, field: str
) -> str:
    """Build the canonical keyring entry name for a credential field.

    Parameters
    ----------
    service : str
        Financial service name (e.g. ``"banks"``, ``"credit_cards"``).
    provider : str
        Provider name within the service (e.g. ``"hapoalim"``).
    account_name : str
        Identifier of the account.
    field : str
        Credential field name (e.g. ``"password"``, ``"otpLongTermToken"``).

    Returns
    -------
    str
        Underscore-delimited entry name used as the keyring "username".
    """
    return f"{service}_{provider}_{account_name}_{field}"


def _chunk_name(secret_name: str, index: int) -> str:
    """Entry name of one part of a value stored in parts."""
    return f"{secret_name}{_CHUNK_NAME_INFIX}{index}"


def _chunk_count(stored: object) -> int:
    """Count the parts an entry's value points at; 0 for a plain value."""
    if not isinstance(stored, str) or not stored.startswith(_CHUNK_MARKER):
        return 0
    count = stored[len(_CHUNK_MARKER) :]
    return int(count) if count.isascii() and count.isdigit() else 0


def _delete_entry(service_name: str, entry_name: str) -> bool:
    """Delete one keyring entry; False when it did not exist."""
    try:
        keyring.delete_password(service_name, entry_name)
        return True
    except keyring.errors.PasswordDeleteError:
        return False


def get_secret(service_name: str, secret_name: str) -> str | None:
    """Read a secret from the OS keyring.

    Returns
    -------
    str or None
        The stored value, or None when no entry exists — including when
        this environment has no keyring at all, and when a value stored in
        parts has lost one of them.
    """
    if not KEYRING_AVAILABLE:
        return None
    stored = keyring.get_password(service_name, secret_name)
    count = _chunk_count(stored)
    if not count:
        return stored
    parts = [
        keyring.get_password(service_name, _chunk_name(secret_name, index))
        for index in range(count)
    ]
    if any(part is None for part in parts):
        logger.warning(
            "A keyring value stored in %d parts is missing one; "
            "treating it as not stored",
            count,
        )
        return None
    return "".join(parts)


def set_secret(service_name: str, secret_name: str, value: str) -> None:
    """Store a secret in the OS keyring.

    Validates the active backend first — writing to a null/plaintext
    backend raises instead of silently losing or leaking the secret.

    A value longer than ``_CHUNK_CHARS`` is written as numbered part
    entries with a manifest under ``secret_name`` (see ``_CHUNK_CHARS``);
    a shorter one is a single entry, exactly as before. Parts are written
    before the manifest that points at them, and parts a previous longer
    value left over are deleted last.
    """
    ensure_secure_backend()
    previous_count = _chunk_count(keyring.get_password(service_name, secret_name))
    if len(value) <= _CHUNK_CHARS and not value.startswith(_CHUNK_MARKER):
        count = 0
        keyring.set_password(service_name, secret_name, value)
    else:
        chunks = [
            value[start : start + _CHUNK_CHARS]
            for start in range(0, len(value), _CHUNK_CHARS)
        ]
        count = len(chunks)
        for index, chunk in enumerate(chunks):
            keyring.set_password(service_name, _chunk_name(secret_name, index), chunk)
        keyring.set_password(service_name, secret_name, f"{_CHUNK_MARKER}{count}")
    for index in range(count, previous_count):
        _delete_entry(service_name, _chunk_name(secret_name, index))


def delete_secret(service_name: str, secret_name: str) -> bool:
    """Delete a secret from the OS keyring, with every part of a long one.

    Returns
    -------
    bool
        True when an entry was deleted, False when none existed (a
        missing entry is not an error). Always False where no keyring is
        installed — there is nothing stored to delete.
    """
    if not KEYRING_AVAILABLE:
        return False
    count = _chunk_count(keyring.get_password(service_name, secret_name))
    for index in range(count):
        _delete_entry(service_name, _chunk_name(secret_name, index))
    return _delete_entry(service_name, secret_name)
