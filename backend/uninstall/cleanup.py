"""Single source of truth for "removing Finance Analysis state from this machine".

The same routine is invoked from three call sites:

1. The Windows NSIS uninstaller (via ``python -m backend.uninstall``).
2. The macOS ``Uninstall Finance Analysis.command`` script.
3. The in-app ``POST /api/uninstall`` route (macOS only).

Centralising the logic in one place keeps the three flows consistent: they
all know about the same Keychain service names, the same user-data
directory layout, and the same demo-mode counterpart. The CLI emits a
JSON report so the calling installer/script can show a useful summary
even though it can't import Python state.
"""

from __future__ import annotations

import contextlib
import json
import logging
import shutil
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)


KEYRING_SERVICE_NAMES = (
    "finance-analysis-app",
    "finance-analysis-app-demo",
)

CREDENTIAL_FIELDS = ("password", "secret", "otp_key", "otpLongTermToken", "idToken")

# Machine-wide keyring entries that exist once per service (not per
# credential). ``field-encryption-key`` is the Fernet key that encrypts the
# credentials table's non-sensitive fields at rest — it must be wiped so an
# uninstalled machine holds no leftover key material.
SERVICE_LEVEL_KEYS = ("field-encryption-key",)

# A long secret is stored as numbered part entries behind a manifest (see
# ``_CHUNK_CHARS`` in ``backend/utils/keyring_store.py``). Duplicated here
# for the same reason as the service names; the drift-guard test stores a
# long value through the store and checks this module leaves none of it.
CHUNK_MARKER = "fad-keyring-chunked:v1:"
CHUNK_NAME_INFIX = "::chunk"


@dataclass
class CleanupReport:
    """Structured summary of what cleanup did or skipped."""

    wipe_data: bool
    user_dir: str
    user_dir_existed: bool
    user_dir_removed: bool
    keyring_entries_deleted: int
    keyring_entries_attempted: int
    errors: list[str] = field(default_factory=list)
    dry_run: bool = False

    def as_dict(self) -> dict[str, Any]:
        """Return a plain-dict view suitable for ``json.dumps``."""
        return asdict(self)


def _resolve_user_dir() -> Path:
    """Return the canonical Finance Analysis user-data directory.

    Reuses :class:`backend.config.AppConfig` when available so this module
    respects ``FAD_USER_DIR`` overrides (used by tests and by the demo-mode
    plumbing). Falls back to ``~/.finance-analysis`` on import failure so
    the standalone CLI still works when run from outside a fully-configured
    environment.
    """
    try:
        from backend.config import AppConfig

        config = AppConfig()
        # Always the *base* user dir, never the demo subdir, so a wipe
        # removes both production and demo state.
        return Path(config._base_user_dir)
    except Exception:
        return Path.home() / ".finance-analysis"


def _enumerate_credential_keys_from_db(
    user_dir: Path,
) -> list[tuple[str, str, str]]:
    """List ``(service, provider, account_name)`` triples from the credentials DBs.

    Used to delete the Keychain entries we know about. Demo Mode keeps its
    accounts in databases of its own, so those are read too. Best-effort: a
    DB that doesn't exist, isn't readable, or hasn't been initialised yet
    contributes nothing, and the caller falls back to the
    ``finance-analysis-app`` service-level wipe.
    """
    demo_dir = user_dir / "demo_env"
    db_paths = [
        user_dir / "data.db",
        demo_dir / "demo_data.db",
        *sorted(demo_dir.glob("sessions/*/demo_data.db")),
    ]
    triples = [triple for path in db_paths for triple in _read_credential_keys(path)]
    return list(dict.fromkeys(triples))


def _read_credential_keys(db_path: Path) -> list[tuple[str, str, str]]:
    """List one database's credential triples; empty when it can't be read."""
    if not db_path.is_file():
        return []
    try:
        import sqlite3

        with sqlite3.connect(str(db_path)) as conn:
            rows = conn.execute(
                "SELECT service, provider, account_name FROM credentials",
            ).fetchall()
        return [tuple(r) for r in rows]  # type: ignore[misc]
    except Exception as exc:
        logger.debug("Couldn't enumerate credentials from %s: %s", db_path, exc)
        return []


def _chunk_keys(keyring_module: Any, service: str, key: str) -> list[str]:
    """Names of the part entries behind ``key``; empty for a plain value."""
    stored = keyring_module.get_password(service, key)
    if not isinstance(stored, str) or not stored.startswith(CHUNK_MARKER):
        return []
    count = stored[len(CHUNK_MARKER) :]
    if not (count.isascii() and count.isdigit()):
        return []
    return [f"{key}{CHUNK_NAME_INFIX}{index}" for index in range(int(count))]


def _delete_keyring_entries(
    triples: list[tuple[str, str, str]],
    *,
    dry_run: bool,
) -> tuple[int, int, list[str]]:
    """Delete every keyring entry the credentials repository would create.

    Returns ``(deleted, attempted, errors)``. Treats both
    ``finance-analysis-app`` and the ``-demo`` namespace, and tries every
    sensitive field name that ``CredentialsRepository`` writes
    (``password``, ``secret``, ``otp_key``, ``otpLongTermToken``,
    ``idToken``).

    A non-existent entry is not an error — keyring's
    ``PasswordDeleteError`` is silently swallowed, matching the credential
    repository's behaviour.
    """
    attempted = 0
    deleted = 0
    errors: list[str] = []

    try:
        import keyring
        import keyring.errors
    except Exception as exc:
        errors.append(f"keyring unavailable: {exc}")
        return 0, 0, errors

    keys = [
        f"{svc}_{provider}_{account}_{field_name}"
        for svc, provider, account in triples
        for field_name in CREDENTIAL_FIELDS
    ]
    keys.extend(SERVICE_LEVEL_KEYS)

    for service in KEYRING_SERVICE_NAMES:
        for key in keys:
            attempted += 1
            if dry_run:
                continue
            try:
                for chunk_key in _chunk_keys(keyring, service, key):
                    with contextlib.suppress(keyring.errors.PasswordDeleteError):
                        keyring.delete_password(service, chunk_key)
                keyring.delete_password(service, key)
                deleted += 1
            except keyring.errors.PasswordDeleteError:
                pass
            except Exception as exc:
                errors.append(f"{service}/{key}: {exc}")
    return deleted, attempted, errors


def run(
    *,
    wipe_data: bool,
    dry_run: bool = False,
    user_dir: Path | None = None,
) -> CleanupReport:
    """Remove Keychain entries and (optionally) the user-data directory.

    Parameters
    ----------
    wipe_data
        When ``True`` the Finance Analysis user-data directory
        (``~/.finance-analysis`` by default) is removed in addition to the
        Keychain entries. When ``False`` only Keychain entries are removed
        — the database, credentials YAML, and categories YAML are left in
        place so a re-install picks up where the user left off.
    dry_run
        When ``True`` no destructive operations are performed but the
        report still describes what *would* have been removed. Used by the
        unit tests and available via ``--dry-run`` on the CLI.
    user_dir
        Override for the user-data directory. Used by tests; production
        callers should leave this ``None`` so :class:`AppConfig` is
        consulted.

    Returns
    -------
    CleanupReport
        Structured summary of what happened, including any non-fatal
        errors. Errors are appended to the report rather than raised so
        the calling installer can finish the rest of its work even if
        Keychain access fails on the user's machine.
    """
    base = (user_dir or _resolve_user_dir()).expanduser()

    triples = _enumerate_credential_keys_from_db(base)
    deleted, attempted, kr_errors = _delete_keyring_entries(triples, dry_run=dry_run)

    user_dir_existed = base.is_dir()
    user_dir_removed = False
    errors = list(kr_errors)

    if wipe_data and user_dir_existed:
        if dry_run:
            user_dir_removed = True
        else:
            try:
                shutil.rmtree(base)
                user_dir_removed = True
            except Exception as exc:
                errors.append(f"removing {base}: {exc}")

    return CleanupReport(
        wipe_data=wipe_data,
        user_dir=str(base),
        user_dir_existed=user_dir_existed,
        user_dir_removed=user_dir_removed,
        keyring_entries_deleted=deleted,
        keyring_entries_attempted=attempted,
        errors=errors,
        dry_run=dry_run,
    )


def cli(argv: list[str] | None = None) -> int:
    """Run the ``python -m backend.uninstall`` command line.

    Returns 0 on success, 1 if any non-fatal errors were collected.
    Always prints a JSON report to stdout so the calling installer can
    surface what happened.
    """
    import argparse

    parser = argparse.ArgumentParser(
        prog="backend.uninstall",
        description="Remove Finance Analysis state from this machine.",
    )
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument(
        "--wipe",
        action="store_true",
        help="Delete Keychain entries AND the user-data directory.",
    )
    group.add_argument(
        "--keep-data",
        action="store_true",
        help="Delete Keychain entries only; preserve user data.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Report what would be removed without doing it.",
    )
    args = parser.parse_args(argv)

    report = run(wipe_data=args.wipe, dry_run=args.dry_run)
    # The CLI's contract with the installer scripts is a JSON report on stdout.
    print(json.dumps(report.as_dict(), indent=2))  # noqa: T201
    return 1 if report.errors else 0
