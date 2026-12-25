"""Tests for accounts fed by uploaded files."""

from datetime import date
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

import backend.services.tagging_service as tagging_service
from backend.errors import (
    EntityAlreadyExistsException,
    EntityNotFoundException,
    ValidationException,
)
from backend.models.cash_balance import CashBalance
from backend.models.transaction import BankTransaction, CashTransaction
from backend.services import imported_accounts_service
from backend.services.bank_balance_service import BankBalanceService
from backend.services.credentials_service import CredentialsService
from backend.services.imported_accounts_service import ImportedAccountsService

MAPPING: dict[str, Any] = {
    "skip_rows": 0,
    "date": {"column": "date", "format": "auto"},
    "description": {"column": "description"},
    "amount": {
        "mode": "single",
        "column": "amount",
        "sign_convention": "positive_is_income",
    },
    "category": {"column": None},
    "tag": {"column": None},
    "account_number": {"column": None},
}
MARCH = b"date,description,amount\n2026-03-01,Coffee,-10\n2026-03-03,Salary,8500\n"


@pytest.fixture(autouse=True)
def _empty_categories_cache(monkeypatch: pytest.MonkeyPatch) -> None:
    """Read each test's own categories."""
    monkeypatch.setattr(tagging_service, "_categories_cache", {})


@pytest.fixture
def service(db_session: Session, seed_categories: list) -> ImportedAccountsService:
    """The service over a database holding the sample categories."""
    return ImportedAccountsService(db_session)


def _add(
    service: ImportedAccountsService, kind: str = "banks", name: str = "Main"
) -> int:
    """Add an account and return its id."""
    return service.create(kind, "Revolut", name, MAPPING)["id"]


def _bank_rows(db: Session) -> list[BankTransaction]:
    """Every bank row, oldest first."""
    db.expire_all()
    return list(db.scalars(select(BankTransaction).order_by(BankTransaction.date)))


def _connect(db: Session, provider: str, name: str) -> None:
    """Save a connected account."""
    CredentialsService(db).save_credentials(
        {"banks": {provider: {name: {"username": "u", "password": "p"}}}}
    )


class TestAccounts:
    """Adding, changing and refusing accounts."""

    def test_create_lists_and_updates(self, service: ImportedAccountsService) -> None:
        """A new account is listed with its mapping, which can be replaced."""
        account_id = service.create("banks", " Revolut ", " Main ", MAPPING)["id"]
        listed = service.list_accounts()
        assert [(a["provider"], a["account_name"]) for a in listed] == [
            ("Revolut", "Main")
        ]
        assert listed[0]["last_import_date"] is None

        service.update_mapping(account_id, {**MAPPING, "skip_rows": 2})
        assert service.list_accounts()[0]["mapping"]["skip_rows"] == 2

    def test_blank_name_and_unfinished_mapping_are_refused(
        self, service: ImportedAccountsService
    ) -> None:
        """An account needs names and the required columns."""
        with pytest.raises(ValidationException):
            service.create("banks", "Revolut", "  ", MAPPING)
        unfinished = {**MAPPING, "date": {"column": "", "format": "auto"}}
        with pytest.raises(ValidationException):
            service.create("banks", "Revolut", "Main", unfinished)

    def test_a_name_is_used_once(self, service: ImportedAccountsService) -> None:
        """The same names in another case are the same account."""
        _add(service)
        with pytest.raises(EntityAlreadyExistsException):
            service.create("banks", "revolut", "main", MAPPING)

    def test_cannot_share_names_with_a_connected_account(
        self, service: ImportedAccountsService, db_session: Session
    ) -> None:
        """Neither kind may take the other's names: they would share rows."""
        _connect(db_session, "hapoalim", "Joint")
        with pytest.raises(EntityAlreadyExistsException):
            service.create("banks", "hapoalim", "Joint", MAPPING)

        service.create("banks", "hapoalim", "Files", MAPPING)
        with pytest.raises(EntityAlreadyExistsException):
            _connect(db_session, "hapoalim", "Files")

    def test_unknown_account(self, service: ImportedAccountsService) -> None:
        """An id that is not there is a 404 on every write."""
        with pytest.raises(EntityNotFoundException):
            service.import_file(7, MARCH, "f.csv")
        with pytest.raises(EntityNotFoundException):
            service.delete(7)


class TestImport:
    """What a file adds."""

    def test_rows_are_stored_under_the_account(
        self, service: ImportedAccountsService, db_session: Session
    ) -> None:
        """The rows land in the bank table and the import is dated."""
        result = service.import_file(_add(service), MARCH, "f.csv")
        assert result == {"inserted": 2, "skipped_duplicates": 0, "dropped_invalid": 0}
        rows = _bank_rows(db_session)
        assert [(r.provider, r.account_name, r.amount) for r in rows] == [
            ("Revolut", "Main", -10.0),
            ("Revolut", "Main", 8500.0),
        ]
        assert {r.source for r in rows} == {"bank_transactions"}
        today = date.today().isoformat()
        assert service.list_accounts()[0]["last_import_date"] == today

    def test_an_overlapping_file_adds_only_what_is_new(
        self, service: ImportedAccountsService, db_session: Session
    ) -> None:
        """Rows the last file held are skipped."""
        account_id = _add(service)
        service.import_file(account_id, MARCH, "march.csv")
        result = service.import_file(
            account_id, MARCH + b"2026-04-01,Rent,-3000\n", "april.csv"
        )
        assert result["inserted"] == 1
        assert result["skipped_duplicates"] == 2
        assert len(_bank_rows(db_session)) == 3

    def test_identical_rows_are_two_charges(
        self, service: ImportedAccountsService, db_session: Session
    ) -> None:
        """Two coffees on one day both count, and only once each."""
        account_id = _add(service)
        twice = b"date,description,amount\n" + b"2026-03-01,Coffee,-10\n" * 2
        assert service.import_file(account_id, twice, "f.csv")["inserted"] == 2
        assert service.import_file(account_id, twice, "f.csv")["inserted"] == 0
        assert len(_bank_rows(db_session)) == 2

    def test_same_file_in_two_accounts(
        self, service: ImportedAccountsService, db_session: Session
    ) -> None:
        """One account's rows are not the other's duplicates."""
        service.import_file(_add(service, name="One"), MARCH, "f.csv")
        result = service.import_file(_add(service, name="Two"), MARCH, "f.csv")
        assert result["inserted"] == 2
        assert len(_bank_rows(db_session)) == 4

    def test_only_known_tags_are_kept(
        self, service: ImportedAccountsService, db_session: Session
    ) -> None:
        """A pair the app has is kept in its spelling; any other is dropped."""
        mapping = {**MAPPING, "category": {"column": "cat"}, "tag": {"column": "tag"}}
        account_id = service.create("banks", "Revolut", "Main", mapping)["id"]
        raw = (
            b"date,description,amount,cat,tag\n"
            b"2026-03-01,a,-1,food,groceries\n"
            b"2026-03-02,b,-1,Unknown,Thing\n"
        )
        service.import_file(account_id, raw, "f.csv")
        assert [(r.category, r.tag) for r in _bank_rows(db_session)] == [
            ("Food", "Groceries"),
            (None, None),
        ]

    def test_large_file_is_refused(
        self, service: ImportedAccountsService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """A file over the cap is a 400, for an import and for a preview."""
        monkeypatch.setattr(imported_accounts_service, "MAX_FILE_BYTES", 10)
        with pytest.raises(ValidationException):
            service.import_file(_add(service), MARCH, "f.csv")
        with pytest.raises(ValidationException):
            service.preview(MARCH, "f.csv", MAPPING)


class TestPreview:
    """What the mapping dialog reads."""

    def test_unfinished_mapping_still_lists_columns(
        self, service: ImportedAccountsService, db_session: Session
    ) -> None:
        """The columns to pick from come before anything is picked."""
        unfinished = {**MAPPING, "description": {"column": ""}}
        assert service.preview(MARCH, "f.csv", unfinished) == {
            "rows": [],
            "dropped_invalid": 0,
            "raw_headers": ["date", "description", "amount"],
        }
        preview = service.preview(MARCH, "f.csv", MAPPING)
        assert [r["amount"] for r in preview["rows"]] == [-10.0, 8500.0]
        assert _bank_rows(db_session) == []


class TestBalances:
    """The stored balances follow the imported rows."""

    def test_bank_balance_needs_no_sync_and_follows_imports(
        self, service: ImportedAccountsService, db_session: Session
    ) -> None:
        """A balance can be set at once, and the next file moves it."""
        account_id = _add(service)
        service.import_file(account_id, MARCH, "f.csv")
        balances = BankBalanceService(db_session)
        balances.set_balance("Revolut", "Main", 10_000.0)
        service.import_file(
            account_id, b"date,description,amount\n2026-04-01,Rent,-3000\n", "f.csv"
        )
        assert balances.get_all_balances()[0]["balance"] == pytest.approx(7_000.0)

        service.delete(account_id)
        assert balances.get_all_balances() == []

    def test_cash_envelope_comes_and_goes_with_its_import(
        self, service: ImportedAccountsService, db_session: Session
    ) -> None:
        """An envelope the import filled is dropped with it."""
        account_id = _add(service, "cash", "Trip")
        service.import_file(account_id, MARCH, "f.csv")
        trip = select(CashBalance).where(CashBalance.account_name == "Trip")
        assert db_session.scalars(trip).one().balance == pytest.approx(8_490.0)

        assert service.delete(account_id) == {"transactions_deleted": 2}
        db_session.expire_all()
        assert db_session.scalars(trip).first() is None
        assert db_session.scalars(select(CashTransaction)).all() == []

    def test_an_envelope_with_money_of_its_own_stays(
        self, service: ImportedAccountsService, db_session: Session
    ) -> None:
        """Deleting the import leaves what the envelope held before it."""
        db_session.add(
            CashBalance(account_name="Trip", balance=500.0, prior_wealth_amount=500.0)
        )
        db_session.commit()
        account_id = _add(service, "cash", "Trip")
        service.import_file(account_id, MARCH, "f.csv")
        service.delete(account_id)
        db_session.expire_all()
        trip = db_session.scalars(
            select(CashBalance).where(CashBalance.account_name == "Trip")
        ).one()
        assert trip.balance == pytest.approx(500.0)
