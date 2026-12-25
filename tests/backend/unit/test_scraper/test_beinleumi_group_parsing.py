"""Tests for the Beinleumi group base provider's parsing and page reads."""

import asyncio
import logging
from datetime import date

import pytest
from playwright.async_api import TimeoutError as PlaywrightTimeoutError

from scraper.exceptions import ErrorType, ScraperError, TimeoutError
from scraper.models.result import LoginResult
from scraper.models.transaction import TransactionStatus, TransactionType
from scraper.providers.banks.beinleumi_group import (
    CURRENT_BALANCE,
    NO_TRANSACTION_IN_DATE_RANGE_TEXT,
    _convert_transactions,
    _create_login_fields,
    _extract_transaction_details,
    _fetch_accounts,
    _get_account_transactions,
    _get_current_balance,
    _get_possible_login_results,
)

COMPLETED_COLS = {
    "date first": 0,
    "reference wrap_normal": 1,
    "details": 2,
    "debit": 3,
    "credit": 4,
}
PENDING_COLS = {
    "first date": 0,
    "details wrap_normal": 1,
    "details": 2,
    "debit": 3,
    "credit": 4,
}


def _row(**overrides) -> dict:
    """Build a scraped Beinleumi transaction row dict."""
    row = {
        "date": "15/03/2024",
        "description": "העברה",
        "reference": "00123",
        "debit": "₪1,000.00",
        "credit": "",
        "status": TransactionStatus.COMPLETED,
    }
    row.update(overrides)
    return row


class TestBeinleumiConvertTransactions:
    """Tests for the scraped-row to Transaction converter."""

    def test_debit_with_shekel_symbol_and_commas(self):
        """Shekel symbol and thousands separators parse into a negative amount."""
        result = _convert_transactions([_row()])
        txn = result[0]
        assert txn.original_amount == -1000.0
        assert txn.charged_amount == -1000.0
        assert txn.original_currency == "ILS"

    def test_credit_yields_positive_amount(self):
        """A credit column value yields a positive amount."""
        result = _convert_transactions(
            [_row(debit="", credit="₪250.50")]
        )
        assert result[0].original_amount == 250.5

    def test_date_parsed_to_iso(self):
        """The DD/MM/YYYY date column becomes an ISO timestamp."""
        result = _convert_transactions([_row()])
        assert result[0].date == "2024-03-15T00:00:00"
        assert result[0].processed_date == "2024-03-15T00:00:00"

    def test_rows_without_date_are_skipped(self):
        """Rows with an empty date column are dropped entirely."""
        result = _convert_transactions([_row(date="")])
        assert result == []

    def test_identifier_normalized_through_int(self):
        """Numeric references drop their leading zeros."""
        result = _convert_transactions([_row(reference="00123")])
        assert result[0].identifier == "123"

    def test_identifier_whitespace_stripped(self):
        """Padded references are stripped before normalization."""
        result = _convert_transactions([_row(reference="  456  ")])
        assert result[0].identifier == "456"

    def test_non_numeric_identifier_passes_through(self):
        """Non-numeric references are kept as-is."""
        result = _convert_transactions([_row(reference="ref-9")])
        assert result[0].identifier == "ref-9"

    def test_empty_reference_gives_none_identifier(self):
        """An empty reference yields identifier None."""
        result = _convert_transactions([_row(reference="")])
        assert result[0].identifier is None

    def test_status_defaults_to_completed(self):
        """A row without a status key defaults to COMPLETED."""
        row = _row()
        del row["status"]
        result = _convert_transactions([row])
        assert result[0].status == TransactionStatus.COMPLETED

    def test_pending_status_preserved(self):
        """A PENDING row status is carried onto the transaction."""
        result = _convert_transactions(
            [_row(status=TransactionStatus.PENDING)]
        )
        assert result[0].status == TransactionStatus.PENDING

    def test_type_is_normal(self):
        """Bank rows always convert to NORMAL transactions."""
        result = _convert_transactions([_row()])
        assert result[0].type == TransactionType.NORMAL


class TestExtractTransactionDetails:
    """Tests for mapping a table row's cells into a raw transaction dict."""

    def test_completed_row_uses_completed_columns(self):
        """Completed rows read the completed date/description classes."""
        inner_tds = ["15/03/2024 ", " תיאור ", " 123 ", " 50 ", ""]
        details = _extract_transaction_details(
            inner_tds, TransactionStatus.COMPLETED, COMPLETED_COLS
        )
        assert details == {
            "status": TransactionStatus.COMPLETED,
            "date": "15/03/2024",
            "description": "תיאור",
            "reference": "123",
            "debit": "50",
            "credit": "",
        }

    def test_pending_row_uses_pending_columns(self):
        """Pending rows read the pending date/description classes."""
        inner_tds = ["16/03/2024", "ממתין", "9", "", "75"]
        details = _extract_transaction_details(
            inner_tds, TransactionStatus.PENDING, PENDING_COLS
        )
        assert details["date"] == "16/03/2024"
        assert details["description"] == "ממתין"
        assert details["credit"] == "75"

    def test_missing_columns_give_empty_strings(self):
        """Columns absent from the mapping produce empty string fields."""
        details = _extract_transaction_details(
            ["01/01/2024"], TransactionStatus.COMPLETED, {"date first": 0}
        )
        assert details["description"] == ""
        assert details["reference"] == ""
        assert details["debit"] == ""
        assert details["credit"] == ""


class TestBeinleumiLoginConfig:
    """Tests for the Beinleumi group login detection rules."""

    def test_success_pattern_matches_online_menu_url(self):
        """The FibiMenu/Online regex flags a logged-in URL."""
        results = _get_possible_login_results()
        url = (
            "https://online.fibi.co.il/wps/myportal/FibiMenu/Online"
            "/OnAccountMngment"
        )
        assert any(p.search(url) for p in results[LoginResult.SUCCESS])

    def test_invalid_password_pattern_matches_marketing_home(self):
        """The marketing home regex flags a bounced login."""
        results = _get_possible_login_results()
        url = "https://online.fibi.co.il/FibiMenu/Marketing/Private/Home"
        assert any(
            p.search(url) for p in results[LoginResult.INVALID_PASSWORD]
        )

    def test_login_fields_map_credentials(self):
        """Username and password map to their form selectors."""
        fields = _create_login_fields({"username": "u", "password": "p"})
        assert {"selector": "#username", "value": "u"} in fields
        assert {"selector": "#password", "value": "p"} in fields


COMPLETED_ROWS = [["15/03/2024", "העברה", "00123", "1,000.00", ""]]


class _ResultsPage:
    """Page stand-in holding a results page's elements, keyed by selector."""

    def __init__(
        self,
        texts: dict[str, str] | None = None,
        containers: tuple[str, ...] = (),
        rows: list[list[str]] | None = None,
    ) -> None:
        self._texts = texts or {}
        self._present = {*self._texts, *containers}
        self._rows = rows
        if rows is not None:
            self._present |= {"div[id*='divTable']", "table#dataTable077"}

    def _has(self, selector: str) -> bool:
        return any(part in self._present for part in selector.split(", "))

    async def wait_for_selector(self, selector: str, **_kwargs: object) -> None:
        """Time out when the page holds nothing the selector names."""
        if not self._has(selector):
            raise PlaywrightTimeoutError("no such element")

    async def query_selector(self, selector: str) -> object | None:
        """Return something for a selector the page holds."""
        return object() if self._has(selector) else None

    async def eval_on_selector(self, selector: str, _script: str) -> str:
        """Return an element's text, failing like Playwright when absent."""
        if selector not in self._texts:
            raise RuntimeError(f"failed to find element matching {selector}")
        return self._texts[selector]

    async def eval_on_selector_all(self, selector: str, script: str) -> list:
        """Return the completed table's columns or rows; other tables are empty."""
        if self._rows is None or not selector.startswith("table#dataTable077"):
            return []
        if "colClass" in script:
            return [{"colClass": c, "index": i} for c, i in COMPLETED_COLS.items()]
        return [{"innerTds": row} for row in self._rows]


class TestAccountTransactionsPage:
    """Tests for telling a page that did not load from an empty account."""

    def test_page_that_never_renders_fails(self):
        """Neither a table nor a message means nothing was read."""
        with pytest.raises(TimeoutError, match="neither a transactions table") as exc:
            asyncio.run(_get_account_transactions(_ResultsPage()))
        assert exc.value.error_type is ErrorType.TIMEOUT

    def test_no_data_message_is_an_empty_account(self):
        """The bank's own message succeeds with nothing to report."""
        page = _ResultsPage({".NO_DATA": f" {NO_TRANSACTION_IN_DATE_RANGE_TEXT} "})
        assert asyncio.run(_get_account_transactions(page)) == []

    def test_table_rows_are_read(self):
        """A rendered table is read as before."""
        txns = asyncio.run(
            _get_account_transactions(_ResultsPage(rows=COMPLETED_ROWS))
        )
        assert [(t.date, t.charged_amount) for t in txns] == [
            ("2024-03-15T00:00:00", -1000.0)
        ]

    @pytest.mark.parametrize(
        "page",
        [
            _ResultsPage({".NO_DATA": "הודעה אחרת"}),
            _ResultsPage(containers=("div[id*='divTable']",)),
        ],
        ids=["other message", "container without a table"],
    )
    def test_unrecognised_empty_page_is_logged(self, page, caplog):
        """A page that may or may not be an empty account leaves a trace."""
        with caplog.at_level(logging.WARNING):
            assert asyncio.run(_get_account_transactions(page)) == []
        assert "no known table" in caplog.text


class TestCurrentBalance:
    """Tests for never reporting an unread balance as zero."""

    @pytest.mark.parametrize(
        ("text", "expected"),
        [("₪1,520.30", 1520.3), ("₪0.00", 0.0), ("", None), ("--", None)],
        ids=["amount", "zero", "blank", "dashes"],
    )
    def test_only_an_amount_is_a_balance(self, text, expected):
        """A real zero is kept; text that is no amount is unknown."""
        page = _ResultsPage({CURRENT_BALANCE: text})
        assert asyncio.run(_get_current_balance(page)) == expected

    def test_failed_read_raises(self):
        """A balance element lost mid-read fails instead of answering zero."""
        page = _ResultsPage(containers=(CURRENT_BALANCE,))
        with pytest.raises(RuntimeError):
            asyncio.run(_get_current_balance(page))


class TestFetchAccounts:
    """Tests for reading each account from its own page."""

    def _fetch(self, monkeypatch, picker: list[str], shown: dict[str, dict]) -> list:
        """Run ``_fetch_accounts`` with ``shown`` as the page per picked account."""
        module = "scraper.providers.banks.beinleumi_group"
        picked: list[str] = []

        async def account_ids(_page) -> list[str]:
            return picker

        async def select(_page, account_id: str) -> None:
            picked.append(account_id)

        async def read(_page, _start_date) -> dict:
            return shown[picked[-1]]

        monkeypatch.setattr(f"{module}._get_account_ids_both_uis", account_ids)
        monkeypatch.setattr(f"{module}._select_account_both_uis", select)
        monkeypatch.setattr(f"{module}._fetch_account_data_both_uis", read)
        return asyncio.run(_fetch_accounts(None, date(2024, 1, 1)))

    def _page(self, number: str, balance: float, rows: list[dict]) -> dict:
        """Build what the scraper reads off one account's page."""
        return {
            "accountNumber": number,
            "balance": balance,
            "txns": _convert_transactions(rows),
        }

    def test_page_that_did_not_change_fails(self, monkeypatch):
        """The previous account read again is not saved as the chosen one."""
        shown = {
            "first": self._page("285-1111", 10.0, [_row()]),
            "second": self._page("285-1111", 10.0, [_row()]),
        }
        with pytest.raises(ScraperError, match="1111 was read twice"):
            self._fetch(monkeypatch, ["first", "second"], shown)

    def test_different_accounts_are_kept(self, monkeypatch):
        """Accounts with their own numbers all come back, alike or not."""
        shown = {
            "first": self._page("285-1111", 10.0, [_row()]),
            "second": self._page("285-2222", 10.0, [_row()]),
        }
        accounts = self._fetch(monkeypatch, ["first", "second"], shown)
        assert [a.account_number for a in accounts] == ["285-1111", "285-2222"]

    def test_quiet_accounts_never_fail(self, monkeypatch):
        """Two empty pages prove nothing about which account is shown."""
        shown = {
            "first": self._page("285-1111", 0.0, []),
            "second": self._page("285-1111", 0.0, []),
        }
        assert len(self._fetch(monkeypatch, ["first", "second"], shown)) == 2

    def test_account_listed_twice_is_read_once(self, monkeypatch):
        """A repeated picker entry does not double the balance."""
        shown = {"first": self._page("285-1111", 10.0, [_row()])}
        assert len(self._fetch(monkeypatch, ["first", "first"], shown)) == 1
