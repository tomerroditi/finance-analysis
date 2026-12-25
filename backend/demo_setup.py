"""Demo database preparation and lifecycle helpers.

Both the ``/api/testing/demo/prepare`` / ``/api/testing/demo/reset`` routes
and the Vercel serverless entrypoint (``index.py``) need to copy the frozen
demo SQLite, apply any schema deltas the ORM has accrued since the file was
built, and shift every stored date relative to today so the demo data tracks
the current month.

Keeping this in one module ensures the route path and the cold-start path
stay in lockstep — diverging implementations were how the Vercel preview
ended up with budget rules pinned to ``DEMO_REFERENCE_DATE``.
"""

from __future__ import annotations

import calendar
import contextlib
import json
import os
import re
import shutil
import threading
import time
from collections.abc import Callable
from datetime import date, timedelta
from typing import Any

from sqlalchemy import inspect, text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session

from backend import database
from backend.config import AppConfig
from backend.models import Base

# Reference date used when generating ``backend/resources/demo_data.db``.
# Every date column in that file is anchored to this point; on copy we apply
# ``date.today() - DEMO_REFERENCE_DATE`` to every shiftable column.
DEMO_REFERENCE_DATE = date(2026, 2, 25)


def _source_db_path() -> str:
    """Resolve the path to the frozen demo DB shipped in the repo."""
    return os.path.join(os.path.dirname(__file__), "resources", "demo_data.db")


#: Columns removed from a model that the frozen demo snapshot may still carry.
RETIRED_COLUMNS: dict[str, tuple[str, ...]] = {
    "savings_goals": ("current_amount", "opening_balance", "monthly_cap"),
}


def sync_missing_columns(engine: Engine) -> None:
    """Add ORM-defined columns that are missing from the physical DB.

    SQLite has no full ``ALTER TABLE`` support and ``create_all`` only handles
    new tables, so columns added to existing models drift from the frozen demo
    file. This bridges the gap with explicit ``ADD COLUMN`` statements.
    """
    inspector = inspect(engine)
    for table_name, table in Base.metadata.tables.items():
        if not inspector.has_table(table_name):
            continue
        existing = {col["name"] for col in inspector.get_columns(table_name)}
        for column in table.columns:
            if column.name in existing:
                continue
            col_type = column.type.compile(engine.dialect)
            with engine.connect() as conn:
                conn.execute(
                    text(
                        f"ALTER TABLE {table_name} ADD COLUMN {column.name} {col_type}"
                    )
                )
                conn.commit()


def _drop_retired_columns(engine: Engine) -> None:
    """Remove columns the ORM has dropped but the frozen demo file still has.

    :func:`sync_missing_columns` only ever adds columns, so a column retired
    from a model lingers in the demo snapshot. That is harmless until the
    retired column was ``NOT NULL`` without a default — then every ORM insert
    into that table fails, because SQLAlchemy no longer supplies a value for a
    column it does not know about. ``savings_goals.current_amount`` (replaced
    by the allocation ledger) is exactly that case.

    Mirrors the drop in alembic revision ``a3e5c7b9d1f4``, which only runs
    against the production DB at app startup.
    """
    inspector = inspect(engine)
    for table_name, retired in RETIRED_COLUMNS.items():
        if not inspector.has_table(table_name):
            continue
        existing = {col["name"] for col in inspector.get_columns(table_name)}
        for column in retired:
            if column not in existing:
                continue
            with engine.connect() as conn:
                conn.execute(text(f"ALTER TABLE {table_name} DROP COLUMN {column}"))
                conn.commit()


def _backfill_budget_rule_period_type(engine: Engine) -> None:
    """Classify ``budget_rules`` rows that predate the ``period_type`` column.

    Mirrors the backfill in alembic revision ``a7c9e1b3d5f7`` (add
    period_type to budget_rules), which only runs against the production DB
    via ``alembic upgrade head`` at app startup. The demo DB is copied from
    a frozen snapshot and schema-synced via :func:`sync_missing_columns`
    instead of alembic, so ``sync_missing_columns`` adds the column but
    leaves every pre-existing row's ``period_type`` NULL. Left unfixed, the
    Monthly and Yearly budget views (which filter on ``period_type``) see
    zero rows for a demo dataset that actually has budget rules — this
    backfill closes that gap. Safe to call repeatedly: it only touches rows
    still missing a classification.
    """
    inspector = inspect(engine)
    if not inspector.has_table("budget_rules"):
        return
    columns = {col["name"] for col in inspector.get_columns("budget_rules")}
    if "period_type" not in columns:
        return
    with engine.connect() as conn:
        conn.execute(
            text(
                "UPDATE budget_rules SET period_type = 'monthly' "
                "WHERE month IS NOT NULL AND (period_type IS NULL OR period_type = '')"
            )
        )
        conn.execute(
            text(
                "UPDATE budget_rules SET period_type = 'project' "
                "WHERE month IS NULL AND year IS NULL "
                "AND (period_type IS NULL OR period_type = '')"
            )
        )
        conn.execute(
            text(
                "UPDATE budget_rules SET period_type = 'yearly' "
                "WHERE month IS NULL AND year IS NOT NULL "
                "AND (period_type IS NULL OR period_type = '')"
            )
        )
        conn.commit()


def _backfill_liability_loan_type(engine: Engine) -> None:
    """Classify ``liabilities`` rows that predate the loan-type columns.

    Mirrors the backfill in alembic revision ``c9d1e3f5a7b9`` (add loan type
    fields to liabilities): every pre-existing liability was a fixed-rate
    Shpitzer loan — the only behavior that existed before the feature. Safe
    to call repeatedly: it only touches rows still missing a classification.
    """
    inspector = inspect(engine)
    if not inspector.has_table("liabilities"):
        return
    columns = {col["name"] for col in inspector.get_columns("liabilities")}
    if "loan_type" not in columns:
        return
    with engine.connect() as conn:
        conn.execute(
            text(
                "UPDATE liabilities SET loan_type = 'fixed_unlinked' "
                "WHERE loan_type IS NULL OR loan_type = ''"
            )
        )
        conn.execute(
            text(
                "UPDATE liabilities SET amortization_method = 'shpitzer' "
                "WHERE amortization_method IS NULL OR amortization_method = ''"
            )
        )
        conn.commit()


def _bring_schema_up_to_date(engine: Engine) -> None:
    """Give a demo database of any age the current schema, keeping its rows.

    Alembic never runs on the demo database, so this stands in for it: adds
    what is missing, drops retired columns, and classifies rows older than the
    column that classifies them. Safe to call repeatedly.
    """
    Base.metadata.create_all(bind=engine)
    sync_missing_columns(engine)
    _drop_retired_columns(engine)
    _backfill_budget_rule_period_type(engine)
    _backfill_liability_loan_type(engine)


def _backfill_reported_loan_balances(engine: Engine) -> None:
    """Give the snapshot's pension loan the balance stored with its policy.

    Mirrors the ``apply_reported_loan_balances`` data fix, which never runs on
    the demo database. Must run before the dates are shifted: a loan is matched
    by a key that holds its original start date.
    """
    from backend.services.liabilities_service import LiabilitiesService

    with Session(engine) as db:
        LiabilitiesService(db).apply_stored_loan_balances()


# Transaction tables an override's source_id can point into.
_TXN_TABLES = {
    "bank_transactions",
    "credit_card_transactions",
    "cash_transactions",
    "manual_investment_transactions",
}


def _resolve_override_txn_date(
    conn: Connection, source_type: str, source_id: int, source_table: str
) -> str | None:
    """Return the original ISO date of the transaction an override points at.

    Returns ``None`` if it cannot be resolved (unknown table, missing row).
    Must be called before transaction dates are shifted so the returned date
    is the pre-shift value.
    """
    if source_type == "transaction" and source_table in _TXN_TABLES:
        row = conn.execute(
            text(f"SELECT date FROM {source_table} WHERE unique_id = :uid"),
            {"uid": source_id},
        ).fetchone()
        return row[0] if row else None

    if source_type == "split":
        split = conn.execute(
            text(
                "SELECT source, transaction_id FROM split_transactions WHERE id = :sid"
            ),
            {"sid": source_id},
        ).fetchone()
        if split and split[0] in _TXN_TABLES:
            parent = conn.execute(
                text(f"SELECT date FROM {split[0]} WHERE unique_id = :uid"),
                {"uid": split[1]},
            ).fetchone()
            return parent[0] if parent else None
    return None


def _shift_budget_month_overrides(conn: Connection, offset_days: int) -> None:
    """Re-anchor each budget month override to its (shifted) transaction's month.

    Call this *before* the transaction date columns are shifted — it relies on
    reading the original transaction dates to recover each override's +/-1
    direction.
    """
    try:
        overrides = conn.execute(
            text(
                "SELECT id, source_type, source_id, source_table, "
                "override_year, override_month FROM budget_month_overrides"
            )
        ).fetchall()
    except Exception:
        # Table may be absent in an older frozen DB; nothing to shift.
        return

    for ov_id, source_type, source_id, source_table, oy, om in overrides:
        txn_date = _resolve_override_txn_date(
            conn, source_type, source_id, source_table
        )
        if not txn_date:
            continue
        orig_txn = date.fromisoformat(txn_date[:10])
        direction = (oy * 12 + (om - 1)) - (orig_txn.year * 12 + (orig_txn.month - 1))
        new_txn = orig_txn + timedelta(days=offset_days)
        new_index = (new_txn.year * 12 + (new_txn.month - 1)) + direction
        new_year, new_month0 = divmod(new_index, 12)
        conn.execute(
            text(
                "UPDATE budget_month_overrides "
                "SET override_year = :y, override_month = :m WHERE id = :id"
            ),
            {"y": new_year, "m": new_month0 + 1, "id": ov_id},
        )


def _shift_month(year: int, month: int, month_offset: int) -> tuple[int, int]:
    """Return ``(year, month)`` moved by ``month_offset`` calendar months."""
    new_year, new_month0 = divmod(year * 12 + (month - 1) + month_offset, 12)
    return new_year, new_month0 + 1


def _shift_month_end(value: str, month_offset: int) -> date:
    """Move a ``YYYY-MM-DD`` date by whole months and land on that month's end."""
    year, month = _shift_month(int(value[:4]), int(value[5:7]), month_offset)
    return date(year, month, calendar.monthrange(year, month)[1])


_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _shift_json_dates(value: Any, offset_days: int) -> Any:
    """Shift every ``YYYY-MM-DD`` string inside a decoded JSON value.

    Parameters
    ----------
    value : Any
        Decoded JSON (dict, list or scalar).
    offset_days : int
        Days to move each date by.

    Returns
    -------
    Any
        The same structure with its dates moved.
    """
    if isinstance(value, dict):
        return {k: _shift_json_dates(v, offset_days) for k, v in value.items()}
    if isinstance(value, list):
        return [_shift_json_dates(v, offset_days) for v in value]
    if isinstance(value, str) and _ISO_DATE_RE.match(value):
        try:
            return (date.fromisoformat(value) + timedelta(days=offset_days)).isoformat()
        except ValueError:
            return value
    return value


def _shift_clearing_house_data(
    conn: Connection, offset_days: int, month_offset: int
) -> None:
    """Move the clearing-house reports and the dates inside policy details.

    A report's ``calc_date`` is a month end ("as of 31/01"), so it moves by
    whole months and stays a month end — a day offset would land it
    mid-month. A policy's ``details.source_date`` is that same report date
    and moves the same way. The subscription expiry and every other date
    inside ``details`` are moments in time and move by days.
    Reports are rewritten newest-first (or oldest-first when moving back) so
    no row lands on a month another row still holds, which the
    ``(provider, account_name, calc_date)`` constraint would reject.

    Parameters
    ----------
    conn : Connection
        Open connection on the demo database.
    offset_days : int
        The day offset every real date moves by.
    month_offset : int
        The whole-month distance calendar periods move by.
    """
    tables = set(inspect(conn).get_table_names())
    if "clearing_house_reports" in tables:
        order = "DESC" if month_offset > 0 else "ASC"
        reports = conn.execute(
            text(
                "SELECT id, calc_date, subscription_expires FROM clearing_house_reports "
                f"ORDER BY calc_date {order}"
            )
        ).fetchall()
        for report_id, calc_date, expires in reports:
            month_end = _shift_month_end(calc_date, month_offset)
            conn.execute(
                text(
                    "UPDATE clearing_house_reports SET calc_date = :calc_date, "
                    "subscription_expires = :expires WHERE id = :id"
                ),
                {
                    "calc_date": month_end.isoformat(),
                    "expires": _shift_json_dates(expires, offset_days),
                    "id": report_id,
                },
            )
    if "details" in {
        c["name"] for c in inspect(conn).get_columns("insurance_accounts")
    }:
        rows = conn.execute(
            text("SELECT id, details FROM insurance_accounts WHERE details IS NOT NULL")
        ).fetchall()
        for account_id, details in rows:
            try:
                decoded = json.loads(details)
            except ValueError:
                continue
            shifted = _shift_json_dates(decoded, offset_days)
            if isinstance(decoded, dict) and decoded.get("source_date"):
                shifted["source_date"] = _shift_month_end(
                    decoded["source_date"], month_offset
                ).isoformat()
            conn.execute(
                text("UPDATE insurance_accounts SET details = :details WHERE id = :id"),
                {"details": json.dumps(shifted, ensure_ascii=False), "id": account_id},
            )


def _shift_dates(engine: Engine, offset_days: int) -> None:
    """Shift every shiftable date column by ``offset_days`` days.

    Date columns move by the raw day offset. Period columns stored as a
    calendar month (``budget_rules.year``/``month``, savings-goal
    ``start_month``/``closed_month``) move by the whole-month distance
    between ``DEMO_REFERENCE_DATE``'s month and the shifted reference's
    month, so the snapshot's reference month always lands on today's month.
    Anchoring those to day 1 and adding the day offset instead put them a
    month behind whenever today's day-of-month was earlier than the
    reference day — leaving the current month without a Total Budget rule.
    """
    if offset_days == 0:
        return

    offset_str = f"+{offset_days} days" if offset_days > 0 else f"{offset_days} days"
    shifted_reference = DEMO_REFERENCE_DATE + timedelta(days=offset_days)
    year_offset = shifted_reference.year - DEMO_REFERENCE_DATE.year
    month_offset = year_offset * 12 + (
        shifted_reference.month - DEMO_REFERENCE_DATE.month
    )

    with engine.connect() as conn:
        # Budget month overrides must move in lockstep with the transactions
        # they point at. Each override sits exactly one calendar month before
        # or after its transaction's month, and transactions move by raw days,
        # so a whole-month shift like budget_rules get can drift an override a
        # month relative to its transaction. Instead, anchor each override to
        # its transaction's *new* month plus the original +/-1 direction. This
        # runs before the transaction dates below are shifted, so the lookups
        # still see the original (pre-shift) transaction dates.
        _shift_budget_month_overrides(conn, offset_days)

        for table in [
            "bank_transactions",
            "credit_card_transactions",
            "cash_transactions",
            "manual_investment_transactions",
            "insurance_transactions",
        ]:
            conn.execute(
                text(f"UPDATE {table} SET date = date(date, :offset)"),
                {"offset": offset_str},
            )

        # Order avoids UNIQUE collisions on (investment_id, date) snapshots.
        order = "DESC" if offset_days > 0 else "ASC"
        snapshot_ids = conn.execute(
            text(f"SELECT id FROM investment_balance_snapshots ORDER BY date {order}")
        ).fetchall()
        for (sid,) in snapshot_ids:
            conn.execute(
                text(
                    "UPDATE investment_balance_snapshots SET date = date(date, :offset) WHERE id = :id"
                ),
                {"offset": offset_str, "id": sid},
            )

        for col in [
            "created_date",
            "closed_date",
            "liquidity_date",
            "maturity_date",
        ]:
            conn.execute(
                text(
                    f"UPDATE investments SET {col} = date({col}, :offset) WHERE {col} IS NOT NULL"
                ),
                {"offset": offset_str},
            )

        conn.execute(
            text("UPDATE scraping_history SET date = date(date, :offset)"),
            {"offset": offset_str},
        )

        for col in [
            "start_date",
            "paid_off_date",
            "created_date",
            "reported_balance_date",
        ]:
            conn.execute(
                text(
                    f"UPDATE liabilities SET {col} = date({col}, :offset) WHERE {col} IS NOT NULL"
                ),
                {"offset": offset_str},
            )

        conn.execute(
            text(
                "UPDATE liability_transactions SET date = date(date, :offset) WHERE date IS NOT NULL"
            ),
            {"offset": offset_str},
        )

        for col in ["balance_date", "liquidity_date"]:
            conn.execute(
                text(
                    f"UPDATE insurance_accounts SET {col} = date({col}, :offset) WHERE {col} IS NOT NULL"
                ),
                {"offset": offset_str},
            )

        _shift_clearing_house_data(conn, offset_days, month_offset)

        # categories.created_at is a full DateTime (not a YYYY-MM-DD date
        # string), so it needs SQLite's datetime() rather than date() —
        # date() would truncate the time-of-day component. Categories carry
        # no other shiftable dates, but get_category_usage() compares
        # created_at against a today-relative cutoff to grant new categories
        # a creation grace; leaving it frozen at the snapshot's build date
        # would let demo categories silently drift into the unused section
        # once wall-clock time passes six months past that date.
        conn.execute(
            text("UPDATE categories SET created_at = datetime(created_at, :offset)"),
            {"offset": offset_str},
        )

        conn.execute(
            text(
                "UPDATE savings_goals SET target_date = date(target_date, :offset) "
                "WHERE target_date IS NOT NULL"
            ),
            {"offset": offset_str},
        )

        # Money put into a goal moved on a real date, like a transaction.
        if inspect(conn).has_table("savings_goal_entries"):
            conn.execute(
                text("UPDATE savings_goal_entries SET date = date(date, :offset)"),
                {"offset": offset_str},
            )

        # Savings-goal months are "YYYY-MM" strings and move by whole calendar
        # months, like budget_rules below.
        for column in ("start_month", "closed_month"):
            months = conn.execute(
                text(
                    f"SELECT id, {column} FROM savings_goals WHERE {column} IS NOT NULL"
                )
            ).fetchall()
            for goal_id, value in months:
                try:
                    year, month = _shift_month(
                        int(value[:4]), int(value[5:7]), month_offset
                    )
                except (TypeError, ValueError):
                    continue
                conn.execute(
                    text(f"UPDATE savings_goals SET {column} = :value WHERE id = :id"),
                    {"value": f"{year:04d}-{month:02d}", "id": goal_id},
                )

        # Monthly rules move by whole calendar months, yearly rules (month
        # NULL) by whole years; project rules carry no period.
        rules = conn.execute(
            text("SELECT id, year, month FROM budget_rules WHERE year IS NOT NULL")
        ).fetchall()
        for rule_id, year, month in rules:
            if month is None:
                new_year, new_month = year + year_offset, None
            else:
                new_year, new_month = _shift_month(year, month, month_offset)
            conn.execute(
                text(
                    "UPDATE budget_rules SET year = :year, month = :month WHERE id = :id"
                ),
                {"year": new_year, "month": new_month, "id": rule_id},
            )

        conn.commit()


def sqlite_sidecar_paths(db_path: str) -> list[str]:
    """Return the SQLite journal files that must be removed with ``db_path``."""
    return [f"{db_path}-journal", f"{db_path}-wal", f"{db_path}-shm"]


#: How long a reset waits for requests still reading the demo database.
_SWAP_TIMEOUT_SECONDS = 10.0
_SWAP_RETRY_SECONDS = 0.05

#: Held by whatever rebuilds or alters the demo database. Two at once would
#: share a staging file, or add the same column twice.
_rebuild_lock = threading.Lock()


def _install_snapshot(
    source: str,
    destination: str,
    timeout: float = _SWAP_TIMEOUT_SECONDS,
    finish: Callable[[str], None] | None = None,
) -> None:
    """Put the frozen snapshot in place without tearing it under live readers.

    ``shutil.copy2`` straight onto ``destination`` truncates and rewrites the
    file *in place*, so every request still holding it open keeps reading the
    same inode while its contents change underneath — SQLite then reports
    "database disk image is malformed", and one landing inside the rebuild's
    own ``create_all`` fails the rebuild outright and leaves a half-built
    database that 500s everything until the next one.

    Copying to a sibling and ``os.replace``-ing is atomic: readers that
    already have the old file open keep a consistent (if stale) inode until
    they close, and every open after the swap sees the finished copy. They
    were about to be torn down anyway — the demo database is being reset.

    Any stale rollback journal is removed *before* the swap. Left behind, it
    describes the previous file and SQLite would try to replay it over the
    new one on the next open.

    Windows refuses to replace or remove a file another handle holds open, so
    there the swap waits for the requests reading the old one to finish.

    Parameters
    ----------
    source : str
        The frozen snapshot.
    destination : str
        The demo database to replace.
    timeout : float, optional
        Seconds to keep trying while the destination is open elsewhere.
    finish : Callable[[str], None], optional
        Called with the copy's path before it is put in place, to make every
        change the snapshot still needs while no request can see it.

    Raises
    ------
    PermissionError
        If the destination is still held when ``timeout`` runs out. The old
        database is left in place.
    """
    staging = f"{destination}.incoming"
    for leftover in sqlite_sidecar_paths(staging):
        with contextlib.suppress(FileNotFoundError):
            os.remove(leftover)
    shutil.copy2(source, staging)
    if finish is not None:
        finish(staging)
    deadline = time.monotonic() + timeout
    while True:
        try:
            for sidecar in sqlite_sidecar_paths(destination):
                with contextlib.suppress(FileNotFoundError):
                    os.remove(sidecar)
            os.replace(staging, destination)
            return
        except PermissionError:
            if time.monotonic() >= deadline:
                os.remove(staging)
                raise
            time.sleep(_SWAP_RETRY_SECONDS)


def _finish_demo_database(db_path: str) -> None:
    """Bring a fresh copy of the snapshot to today's schema and today's dates."""
    engine = database.create_db_engine(db_path)
    try:
        _bring_schema_up_to_date(engine)
        _backfill_reported_loan_balances(engine)
        _shift_dates(engine, (date.today() - DEMO_REFERENCE_DATE).days)
    finally:
        engine.dispose()


def prepare_demo_database() -> None:
    """Copy the frozen demo DB into the demo-mode location and shift dates.

    Copies ``backend/resources/demo_data.db`` beside the configured demo DB
    path, applies any missing schema deltas there, shifts every date column so
    the dataset is anchored to today, and only then puts the finished file in
    place. Requests running meanwhile see the old database or the new one,
    never a half-built one, whose missing columns answered 500.

    Safe to call repeatedly — each call yields a fresh copy with dates
    re-anchored to ``date.today()``.
    """
    config = AppConfig()
    # Force demo context for this function's entire duration, regardless of
    # the caller's own mode. This function's whole job is to overwrite the
    # demo DB file with the frozen snapshot — if it ever resolved
    # get_db_path()/get_engine() while the ambient context was real mode, it
    # would copy demo data straight over the user's real data.db, a total
    # loss with no undo. Demo mode is context-local, so this must not rely
    # on the caller having pinned it first; the callers that already do
    # (build_demo_database below, index.py) are defense in depth.
    token = config.set_demo_mode(True)
    try:
        demo_db_path = config.get_db_path()
        source = _source_db_path()

        os.makedirs(os.path.dirname(demo_db_path), exist_ok=True)
        with _rebuild_lock:
            if os.path.exists(source):
                _install_snapshot(source, demo_db_path, finish=_finish_demo_database)
            else:
                _finish_demo_database(demo_db_path)
            database.reset_engines()
    finally:
        config.reset_demo_mode(token)


def demo_database_exists() -> bool:
    """Return ``True`` when the demo database file is already on disk.

    Returns
    -------
    bool
        Whether the demo-mode database path exists.
    """
    config = AppConfig()
    token = config.set_demo_mode(True)
    try:
        return os.path.exists(config.get_db_path())
    finally:
        config.reset_demo_mode(token)


def sync_demo_schema() -> None:
    """Bring an existing demo database up to the current schema.

    Startup migrations only ever run against the database the process opened
    — the real one — and ``/demo/prepare`` deliberately does not rebuild a
    demo DB that is already on disk. Without this, a demo database built by an
    older version keeps that version's schema forever, and every read of a
    table or column added since answers 500, every insert into a table with a
    retired ``NOT NULL`` column fails, and budget rules with no
    ``period_type`` show nowhere. The demo rows themselves are kept.
    """
    config = AppConfig()
    token = config.set_demo_mode(True)
    try:
        with _rebuild_lock:
            _bring_schema_up_to_date(database.get_engine())
    finally:
        config.reset_demo_mode(token)


def build_demo_database() -> None:
    """Copy the frozen snapshot into place and seed demo credentials.

    Forces demo context for its own duration rather than trusting the
    caller's header, so the snapshot can never be copied over the real
    database.
    """
    # Imported here, not at module level: credentials_service pulls in
    # keyring, which the Vercel runtime does not ship, and this module is
    # imported by index.py and backend.demo_sessions on every cold start.
    from backend.services.credentials_service import CredentialsService

    config = AppConfig()
    token = config.set_demo_mode(True)
    try:
        database.reset_engines()

        prepare_demo_database()

        with database.get_db_context() as demo_db:
            CredentialsService(demo_db).seed_demo_credentials()
    finally:
        config.reset_demo_mode(token)
