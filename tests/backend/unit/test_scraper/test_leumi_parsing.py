"""Tests for the Bank Leumi provider's parsing and account selection."""

import asyncio
import json
import logging
from datetime import date

import pytest
from playwright.async_api import TimeoutError as PlaywrightTimeoutError

from scraper.exceptions import ScraperError
from scraper.models.account import AccountResult
from scraper.models.transaction import TransactionStatus, TransactionType
from scraper.providers.banks.leumi import (
    _extract_transactions_from_page,
    _fetch_transactions,
    _parse_transactions_reply,
    _remove_special_characters,
)


def _raw_txn(**overrides) -> dict:
    """Build a realistic raw Leumi transaction dict."""
    raw = {
        "DateUTC": "2024-03-15T10:00:00Z",
        "Amount": -320.4,
        "Description": "שופרסל",
        "ReferenceNumberLong": "12345678901",
        "AdditionalData": "הערה",
    }
    raw.update(overrides)
    return raw


class TestLeumiExtractTransactions:
    """Tests for the Leumi raw-response to Transaction converter."""

    def test_none_input_returns_empty_list(self):
        """A missing transaction block converts to an empty list."""
        assert _extract_transactions_from_page(
            None, TransactionStatus.COMPLETED
        ) == []

    def test_empty_input_returns_empty_list(self):
        """An empty transaction list converts to an empty list."""
        assert _extract_transactions_from_page(
            [], TransactionStatus.PENDING
        ) == []

    def test_fields_are_mapped(self):
        """Amount, description, identifier, and memo map from the raw dict."""
        result = _extract_transactions_from_page(
            [_raw_txn()], TransactionStatus.COMPLETED
        )
        txn = result[0]
        assert txn.type == TransactionType.NORMAL
        assert txn.original_amount == -320.4
        assert txn.charged_amount == -320.4
        assert txn.original_currency == "ILS"
        assert txn.description == "שופרסל"
        assert txn.identifier == "12345678901"
        assert txn.memo == "הערה"

    def test_status_is_taken_from_argument(self):
        """The caller-provided status is stamped onto every transaction."""
        result = _extract_transactions_from_page(
            [_raw_txn()], TransactionStatus.PENDING
        )
        assert result[0].status == TransactionStatus.PENDING

    def test_utc_date_converted_to_israel_local_date(self):
        """The UTC timestamp becomes an Israel-local YYYY-MM-DD string."""
        result = _extract_transactions_from_page(
            [_raw_txn(DateUTC="2024-03-15T10:00:00Z")],
            TransactionStatus.COMPLETED,
        )
        assert result[0].date == "2024-03-15"
        assert result[0].processed_date == "2024-03-15"

    def test_late_night_utc_rolls_to_next_israel_day(self):
        """A UTC time near midnight lands on the next day in Israel time."""
        result = _extract_transactions_from_page(
            [_raw_txn(DateUTC="2024-03-15T22:30:00Z")],
            TransactionStatus.COMPLETED,
        )
        assert result[0].date == "2024-03-16"

    def test_empty_additional_data_becomes_none_memo(self):
        """An empty AdditionalData string is normalized to None."""
        result = _extract_transactions_from_page(
            [_raw_txn(AdditionalData="")], TransactionStatus.COMPLETED
        )
        assert result[0].memo is None

    def test_string_amount_becomes_a_number(self):
        """An amount sent as text is parsed, not passed on as text."""
        result = _extract_transactions_from_page(
            [_raw_txn(Amount="-1,320.40")], TransactionStatus.COMPLETED
        )
        assert result[0].original_amount == -1320.4
        assert result[0].charged_amount == -1320.4

    def test_missing_amount_defaults_to_zero(self):
        """A transaction without an Amount field defaults to 0."""
        raw = _raw_txn()
        del raw["Amount"]
        result = _extract_transactions_from_page(
            [raw], TransactionStatus.COMPLETED
        )
        assert result[0].original_amount == 0

    @pytest.mark.parametrize(
        "bad_date",
        ["15/03/2024", "", None, 20240315, "0001-01-01T00:00:00Z"],
    )
    @pytest.mark.parametrize(
        "status", [TransactionStatus.COMPLETED, TransactionStatus.PENDING]
    )
    def test_row_without_a_readable_date_is_dropped(self, bad_date, status, caplog):
        """The row is logged and dropped, never stored as raw text or as today."""
        with caplog.at_level(logging.WARNING):
            result = _extract_transactions_from_page(
                [_raw_txn(DateUTC=bad_date), _raw_txn()], status
            )
        assert [txn.date for txn in result] == ["2024-03-15"]
        assert "unparseable DateUTC" in caplog.text

    def test_no_readable_completed_date_fails(self):
        """A changed date format must not pass for a quiet account."""
        with pytest.raises(ScraperError, match="none with a readable date"):
            _extract_transactions_from_page(
                [_raw_txn(DateUTC="15/03/2024")], TransactionStatus.COMPLETED
            )

    def test_no_readable_pending_date_is_only_logged(self):
        """Pending rows come back as completed ones, so they fail nothing."""
        assert (
            _extract_transactions_from_page(
                [_raw_txn(DateUTC=None)], TransactionStatus.PENDING
            )
            == []
        )


class TestTransactionsReply:
    """Tests for telling a failed reply from an account with no activity."""

    @pytest.mark.parametrize(
        "reply",
        [
            {"error": "session expired"},
            {"jsonResp": None},
            {"jsonResp": ""},
            {"jsonResp": "<html>"},
            {"jsonResp": "null"},
            {"jsonResp": "{}"},
            {"jsonResp": json.dumps({"ErrorCode": 7})},
            None,
            [],
        ],
    )
    def test_reply_without_transactions_data_fails(self, reply):
        """An error body is a failed read, not an empty account."""
        with pytest.raises(ScraperError, match="Leumi's transactions reply"):
            _parse_transactions_reply(reply)

    def test_error_names_the_fields_but_not_their_values(self):
        """The recorded message carries nothing out of the reply's values."""
        with pytest.raises(ScraperError) as excinfo:
            _parse_transactions_reply({"error": "private text"})
        assert "error" in str(excinfo.value)
        assert "private text" not in str(excinfo.value)

    @pytest.mark.parametrize("nothing", [None, []])
    def test_account_with_no_activity_is_accepted(self, nothing):
        """Null or empty lists beside a balance are a genuinely quiet account."""
        payload = {
            "TodayTransactionsItems": nothing,
            "HistoryTransactionsItems": nothing,
            "BalanceDisplay": "1520.30",
        }
        assert _parse_transactions_reply({"jsonResp": json.dumps(payload)}) == payload


class _Element:
    """A picker element that reports its own click to the page."""

    def __init__(self, page: "_PickerPage", text: str) -> None:
        self._page = page
        self._text = text

    async def text_content(self) -> str:
        """Return the element's text."""
        return self._text

    async def click(self) -> None:
        """Make this element's account the one on screen."""
        self._page.on_screen = self._text


class _PickerPage:
    """Page stand-in: an account picker and the account it shows."""

    def __init__(self, account_ids: list[str], offered: list[str]) -> None:
        self.on_screen = account_ids[0]
        self._account_ids = account_ids
        self._offered = offered

    def _matching(self, selector: str) -> list[_Element]:
        if "combo-inner" in selector:
            return []
        wanted = selector.split('"')[1]
        return [_Element(self, text) for text in self._offered if wanted in text]

    async def evaluate(self, _script: str) -> list[str]:
        """Return the account texts the scraper lists first."""
        return self._account_ids

    async def query_selector_all(self, selector: str) -> list[_Element]:
        """Return the picker elements matching the selector."""
        return self._matching(selector)

    async def wait_for_selector(self, selector: str, **_kwargs: object) -> None:
        """Time out when nothing in the picker matches."""
        if not self._matching(selector):
            raise PlaywrightTimeoutError("no such element")


class TestAccountSelection:
    """Tests for reading each account from its own page."""

    @pytest.fixture(autouse=True)
    def _stub_account_page(self, monkeypatch):
        """Skip the waits and report which account was on screen when read."""

        async def no_sleep(_seconds: float) -> None:
            return None

        async def read_page(page, _start_date, account_id) -> AccountResult:
            return AccountResult(
                account_number=account_id, metadata={"on_screen": page.on_screen}
            )

        monkeypatch.setattr("scraper.providers.banks.leumi.sleep", no_sleep)
        monkeypatch.setattr(
            "scraper.providers.banks.leumi._fetch_transactions_for_account", read_page
        )

    def test_missing_account_fails_instead_of_reading_the_previous_one(self):
        """An account absent from the picker is not filed with another's data."""
        page = _PickerPage(["100-1111", "100-2222"], offered=["100-1111"])
        with pytest.raises(ScraperError, match="ending 2222"):
            asyncio.run(_fetch_transactions(page, date(2024, 1, 1)))

    def test_each_account_is_selected_before_it_is_read(self):
        """Every result comes from the page of its own account."""
        ids = ["100-1111", "100-2222"]
        accounts = asyncio.run(
            _fetch_transactions(_PickerPage(ids, offered=ids), date(2024, 1, 1))
        )
        assert [a.metadata["on_screen"] for a in accounts] == ids

    def test_exact_text_wins_over_a_longer_number_containing_it(self):
        """An account whose number contains this one's is not clicked."""
        ids = ["100-22223", "100-2222"]
        accounts = asyncio.run(
            _fetch_transactions(_PickerPage(ids, offered=ids), date(2024, 1, 1))
        )
        assert [a.metadata["on_screen"] for a in accounts] == ids

    def test_a_single_account_needs_no_picker(self):
        """One account is read as it is, whatever the picker offers."""
        page = _PickerPage(["100-1111"], offered=[])
        accounts = asyncio.run(_fetch_transactions(page, date(2024, 1, 1)))
        assert [a.account_number for a in accounts] == ["100-1111"]


class TestRemoveSpecialCharacters:
    """Tests for the account-number sanitizer."""

    def test_keeps_digits_dash_and_slash(self):
        """Digits, dashes, and slashes survive; everything else is removed."""
        assert _remove_special_characters("12-345/67 ab•") == "12-345/67"

    def test_empty_string_stays_empty(self):
        """An empty input stays empty."""
        assert _remove_special_characters("") == ""
