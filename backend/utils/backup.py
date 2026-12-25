"""
Database backup utility.

Creates and restores backups of the SQLite database using Python's sqlite3.backup()
API, which is safe to run while the database is in use.
"""

import logging
import os
import re
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any

from backend.config import AppConfig
from backend.errors import BadRequestException, EntityNotFoundException
from backend.migrations_runner import upgrade_to_head
from backend.utils.log_sanitize import scrub

logger = logging.getLogger(__name__)

MAX_BACKUPS = 5

# Backup filenames always follow ``data_YYYYMMDD_HHMMSS.db``, with a ``_N``
# suffix when several land in the same second. Restrict restore input to this
# shape so a malicious filename cannot traverse out of the backup directory
# (e.g. ``../../etc/passwd``) or point at arbitrary files.
_BACKUP_FILENAME_RE = re.compile(r"^data_\d{8}_\d{6}(?:_\d{1,3})?\.db$")


def get_backup_dir() -> Path:
    """Get the backup directory path."""
    return Path(AppConfig().get_user_dir()) / "backups"


def backup_db(max_backups: int = MAX_BACKUPS) -> Path | None:
    """Create a backup of the SQLite database.

    Uses SQLite's online backup API which is safe during concurrent access.
    The copy is written beside the backups and takes a backup's name only once
    it is complete, so a failed one is never listed, restored, or counted when
    the oldest backups are pruned.

    Parameters
    ----------
    max_backups : int
        Maximum number of backups to keep. When exceeded, the oldest is deleted.
        Set to 0 to disable pruning.

    Returns
    -------
    Path or None
        Path to the created backup file, or None if backup failed.
    """
    config = AppConfig()
    src = Path(config.get_db_path())
    if not src.exists():
        logger.warning("Database file not found at %s, skipping backup", src)
        return None

    backup_dir = get_backup_dir()
    backup_dir.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    dest = _claim_backup_path(backup_dir, timestamp)
    if dest is None:
        logger.error("No free backup filename for %s", timestamp)
        return None
    partial = _partial_path(dest)

    try:
        src_conn = sqlite3.connect(str(src))
        try:
            dst_conn = sqlite3.connect(str(partial))
            try:
                src_conn.backup(dst_conn)
            finally:
                dst_conn.close()
        finally:
            src_conn.close()
        try:
            os.chmod(partial, 0o600)
        except OSError:
            logger.debug("Unable to chmod backup %s", partial)
        os.replace(partial, dest)
        logger.info("Database backed up to %s", dest)
    except Exception:
        logger.exception("Database backup failed")
        try:
            partial.unlink(missing_ok=True)
        except OSError:
            logger.warning("Unable to delete the failed backup %s", partial)
        return None

    if max_backups > 0:
        backups = sorted(backup_dir.glob("data_*.db"), key=lambda f: f.stat().st_mtime)
        while len(backups) > max_backups:
            old = backups.pop(0)
            old.unlink()
            logger.info("Pruned old backup %s", old.name)

    return dest


def _partial_path(dest: Path) -> Path:
    """Return where the backup ``dest`` is written until it is complete."""
    return dest.with_name(f"{dest.name}.partial")


def _claim_backup_path(backup_dir: Path, timestamp: str) -> Path | None:
    """Reserve and return a backup name no other backup is using.

    Two backups in the same second used to share a name, so the second
    overwrote the first — and a restore right after a backup replaced the
    very file it was about to restore with its own safety backup. The name's
    partial file is created exclusively, and the name itself is checked only
    while holding it, so concurrent callers cannot claim the same one.

    Parameters
    ----------
    backup_dir : Path
        The backup directory.
    timestamp : str
        ``YYYYMMDD_HHMMSS`` for the backup.

    Returns
    -------
    Path or None
        The claimed name, whose partial file now exists, or None if every
        suffix is taken.
    """
    for n in range(1000):
        dest = backup_dir / (
            f"data_{timestamp}.db" if n == 0 else f"data_{timestamp}_{n}.db"
        )
        partial = _partial_path(dest)
        try:
            partial.touch(exist_ok=False)
        except FileExistsError:
            continue
        if not dest.exists():
            return dest
        partial.unlink()
    return None


def describe_backup(path: Path) -> dict[str, Any]:
    """Describe one backup file for the API.

    Parameters
    ----------
    path : Path
        The backup file.

    Returns
    -------
    dict
        ``filename``, ``created_at`` (ISO string of the file's mtime) and
        ``size_bytes``.
    """
    stat = path.stat()
    return {
        "filename": path.name,
        "created_at": datetime.fromtimestamp(stat.st_mtime).isoformat(),
        "size_bytes": stat.st_size,
    }


def list_backups() -> list[dict[str, Any]]:
    """List available backup files.

    Returns
    -------
    list of dict
        Each dict has ``filename``, ``created_at`` (ISO string), and ``size_bytes``.
        Sorted by creation time, newest first.
    """
    backup_dir = get_backup_dir()
    if not backup_dir.exists():
        return []

    backups = [describe_backup(f) for f in backup_dir.glob("data_*.db")]
    backups.sort(key=lambda b: b["created_at"], reverse=True)
    return backups


def restore_backup(filename: str) -> None:
    """Restore the database from a backup file.

    Backs up the current database before restoring, then replaces
    the active database with the selected backup; when that safety backup
    cannot be made, nothing is restored. The DB engine is disposed before
    overwriting so no stale connections interfere.

    Parameters
    ----------
    filename : str
        Name of the backup file to restore (e.g. ``data_20260330_120000.db``).

    Raises
    ------
    EntityNotFoundException
        If the backup file does not exist (404).
    BadRequestException
        If the filename is not a valid backup name, escapes the backup
        directory, the file is not a readable SQLite database or holds no
        tables, or the current database could not be backed up first (400).
    """
    # Reject anything that isn't a plain backup filename — no slashes, no
    # traversal, no symlinks pointing elsewhere.
    if not _BACKUP_FILENAME_RE.fullmatch(filename):
        raise BadRequestException(f"Invalid backup filename: {filename}")

    backup_dir = get_backup_dir().resolve()

    # Resolve the target by matching `filename` against the real directory
    # listing rather than joining the raw string onto backup_dir. The regex
    # check above already makes traversal impossible, and the relative_to()
    # containment check below is kept as defence in depth — but neither is a
    # sanitiser a static analyzer can see through, so a path built from the
    # (still tainted, in its view) raw filename keeps reading as attacker
    # controlled. Picking the path out of a trusted enumeration instead gives
    # the value a provenance the analyzer does recognise as sanitised.
    backup_path: Path | None = None
    if backup_dir.is_dir():
        for entry in backup_dir.iterdir():
            if entry.name == filename:
                backup_path = entry.resolve()
                break
    if backup_path is None:
        raise EntityNotFoundException(f"Backup file not found: {filename}")

    try:
        backup_path.relative_to(backup_dir)
    except ValueError as exc:
        raise BadRequestException(
            f"Backup path escapes backup directory: {filename}"
        ) from exc

    if not backup_path.is_file():
        raise EntityNotFoundException(f"Backup file not found: {filename}")

    # Validate the file is actually a readable SQLite database before we
    # overwrite the live DB — prevents restoring a corrupt or hostile file.
    # An empty file opens as a database without tables, and restoring it would
    # wipe the live one.
    try:
        test_conn = sqlite3.connect(f"{backup_path.as_uri()}?mode=ro", uri=True)
        try:
            has_tables = test_conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1"
            ).fetchone()
        finally:
            test_conn.close()
    except sqlite3.DatabaseError as exc:
        raise BadRequestException(
            f"Backup file is not a valid SQLite database: {filename}"
        ) from exc
    if not has_tables:
        raise BadRequestException(f"Backup file is empty: {filename}")

    config = AppConfig()
    db_path = Path(config.get_db_path())

    # Safety: backup current DB before restoring (no pruning, to avoid
    # deleting the backup we're about to restore)
    if db_path.exists() and backup_db(max_backups=0) is None:
        raise BadRequestException(
            "The current database could not be backed up first, so nothing was restored"
        )

    # Dispose every SQLAlchemy engine so no connections hold the DB file open,
    # and forget every cache read through them
    from backend.database import reset_engines

    reset_engines()

    src_conn = sqlite3.connect(str(backup_path))
    try:
        dst_conn = sqlite3.connect(str(db_path))
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
    finally:
        src_conn.close()

    try:
        os.chmod(db_path, 0o600)
    except OSError:
        logger.debug("Unable to chmod restored DB %s", db_path)

    # Bring a pre-migration backup up to the current schema — Alembic
    # otherwise only runs at startup, so restoring an old backup produced
    # "no such column" errors until the app was restarted.
    _upgrade_restored_db()

    # Again, now that the restored file is in place: a request served while
    # the copy ran may have re-read the old file into a path-keyed cache.
    reset_engines()

    logger.info("Database restored from %s", scrub(filename))


def _upgrade_restored_db() -> None:
    """Run Alembic upgrade head against the freshly restored database.

    Uses the same runner as startup. Failures are logged, not raised — the
    restore itself succeeded, and the migrations will run again on next
    startup.
    """
    try:
        upgrade_to_head()
    except Exception:
        logger.exception("Failed to migrate restored database")
