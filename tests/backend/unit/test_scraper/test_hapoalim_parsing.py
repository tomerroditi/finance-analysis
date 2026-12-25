"""Tests for the Bank Hapoalim provider's parsing and transaction requests."""

import asyncio
import json
import re
from types import SimpleNamespace

import pytest

from scraper.base.base_scraper import ScraperOptions
from scraper.exceptions import ScraperError
from scraper.models.result import LoginResult
from scraper.models.transaction import TransactionStatus, TransactionType
from scraper.providers.banks.hapoalim import (
    HapoalimScraper,
    _account_log_id,
    _convert_transactions,
    _get_account_transactions,
    _get_possible_login_results,
)


def _raw_txn(**overrides) -> dict:
    """Build a realistic raw Hapoalim API transaction dict."""
    raw = {
        "eventActivityTypeCode": 2,
        "eventAmount": 250.5,
        "eventDate": 20240315,
        "valueDate": 20240316,
        "serialNumber": 7,
        "referenceNumber": 123456,
        "activityDescription": "העברה לאחר",
        "beneficiaryDetailsData": None,
    }
    raw.update(overrides)
    return raw


class TestHapoalimConvertTransactions:
    """Tests for the raw-dict to Transaction converter."""

    def test_outbound_amount_is_negated(self):
        """eventActivityTypeCode 2 (outbound) flips the amount negative."""
        result = _convert_transactions([_raw_txn()])
        assert result[0].original_amount == -250.5
        assert result[0].charged_amount == -250.5

    def test_inbound_amount_stays_positive(self):
        """A non-outbound activity code keeps the amount positive."""
        result = _convert_transactions(
            [_raw_txn(eventActivityTypeCode=1)]
        )
        assert result[0].original_amount == 250.5

    def test_string_amount_becomes_a_number(self):
        """An amount sent as text is parsed instead of failing on the minus."""
        result = _convert_transactions([_raw_txn(eventAmount="1,250.50")])
        assert result[0].original_amount == -1250.5
        assert result[0].charged_amount == -1250.5

    def test_dates_parsed_from_yyyymmdd(self):
        """eventDate/valueDate in YYYYMMDD form become ISO timestamps."""
        result = _convert_transactions([_raw_txn()])
        assert result[0].date == "2024-03-15T00:00:00"
        assert result[0].processed_date == "2024-03-16T00:00:00"

    def test_unparseable_date_row_is_dropped(self):
        """A malformed eventDate drops the row instead of passing raw text.

        The raw string landed in the DB date column, breaking date filters
        and sorts, and was later re-parsed month-first.
        """
        result = _convert_transactions([_raw_txn(eventDate="15/03/2024")])
        assert result == []

    def test_missing_value_date_falls_back_to_the_event_date(self):
        """An absent valueDate reuses the event date, not an empty string."""
        result = _convert_transactions([_raw_txn(valueDate="")])
        assert result[0].processed_date == result[0].date

    def test_serial_number_zero_marks_pending(self):
        """serialNumber 0 means the transaction is still pending."""
        result = _convert_transactions([_raw_txn(serialNumber=0)])
        assert result[0].status == TransactionStatus.PENDING

    def test_nonzero_serial_number_marks_completed(self):
        """Any non-zero serial number means the transaction completed."""
        result = _convert_transactions([_raw_txn(serialNumber=42)])
        assert result[0].status == TransactionStatus.COMPLETED

    def test_identifier_is_stringified_reference_number(self):
        """The referenceNumber is stringified into the identifier."""
        result = _convert_transactions([_raw_txn(referenceNumber=99887766)])
        assert result[0].identifier == "99887766"

    def test_missing_reference_number_gives_none_identifier(self):
        """A missing referenceNumber leaves the identifier as None."""
        result = _convert_transactions([_raw_txn(referenceNumber=None)])
        assert result[0].identifier is None

    def test_type_is_always_normal(self):
        """Bank account transactions are always NORMAL (no installments)."""
        result = _convert_transactions([_raw_txn()])
        assert result[0].type == TransactionType.NORMAL

    def test_currency_is_ils(self):
        """Hapoalim current-account transactions are shekel-denominated."""
        result = _convert_transactions([_raw_txn()])
        assert result[0].original_currency == "ILS"

    def test_memo_assembled_from_beneficiary_details(self):
        """Beneficiary details are joined into the memo in order."""
        beneficiary = {
            "partyHeadline": "מוטב",
            "partyName": "ישראל ישראלי",
            "messageHeadline": "הודעה",
            "messageDetail": "פרטים",
        }
        result = _convert_transactions(
            [_raw_txn(beneficiaryDetailsData=beneficiary)]
        )
        assert result[0].memo == "מוטב ישראל ישראלי. הודעה פרטים."

    def test_partial_beneficiary_details_skips_missing_parts(self):
        """Only present beneficiary fields end up in the memo."""
        beneficiary = {"partyName": "ישראל ישראלי"}
        result = _convert_transactions(
            [_raw_txn(beneficiaryDetailsData=beneficiary)]
        )
        assert result[0].memo == "ישראל ישראלי."

    def test_no_beneficiary_details_gives_none_memo(self):
        """Without beneficiary data the memo is None."""
        result = _convert_transactions([_raw_txn()])
        assert result[0].memo is None

    def test_empty_input_gives_empty_output(self):
        """No raw transactions yields an empty list."""
        assert _convert_transactions([]) == []


class _BankPage:
    """Page stand-in whose in-page requests all get one canned reply."""

    def __init__(self, status: int, body: object):
        self._reply = {
            "__data": None if body is None else json.dumps(body),
            "__status": status,
        }

        async def cookies():
            """Return a session without cookies."""
            return []

        self.context = SimpleNamespace(cookies=cookies)

    async def evaluate(self, _script, _args) -> dict:
        """Answer one in-page request."""
        return self._reply


class TestHapoalimTransactionsReply:
    """A reply that carries no transactions is not an account without any."""

    @staticmethod
    def _fetch(status: int, body: object):
        """Read one account's transactions from a canned reply."""
        return asyncio.run(
            _get_account_transactions(
                "https://bank.example.invalid",
                "https://bank.example.invalid/api",
                _BankPage(status, body),
                "12-345-678",
                "20240301",
                "20240331",
            )
        )

    def test_listed_transactions_are_converted(self):
        """A normal reply yields its rows."""
        assert len(self._fetch(200, {"transactions": [_raw_txn()]})) == 1

    def test_an_empty_list_is_an_account_without_activity(self):
        """An empty list in a normal reply is a real answer."""
        assert self._fetch(200, {"transactions": []}) == []

    def test_no_content_is_an_account_without_activity(self):
        """The bank answers 204 when the window holds nothing."""
        assert self._fetch(204, None) == []

    def test_an_error_status_fails_the_scrape(self):
        """Its JSON error body used to read as an empty account."""
        with pytest.raises(ScraperError, match="HTTP 500"):
            self._fetch(500, {"messageCode": 1})

    def test_a_reply_without_a_list_fails_the_scrape(self):
        """An error body under status 200 names the keys it did carry."""
        with pytest.raises(ScraperError, match="messageCode"):
            self._fetch(200, {"messageCode": 1})


class TestHapoalimLoginResults:
    """Tests for the login result detection table."""

    def test_success_contains_homepage_urls(self):
        """The SUCCESS entry lists the known Hapoalim homepage URLs."""
        results = _get_possible_login_results()
        success = results[LoginResult.SUCCESS]
        assert any("HomePage" in str(u) for u in success)
        assert any("homepage" in str(u) for u in success)

    def test_change_password_matches_abouttoexpire_url(self):
        """The ABOUTTOEXPIRE regex flags password-expiry redirects."""
        results = _get_possible_login_results()
        patterns = results[LoginResult.CHANGE_PASSWORD]
        regexes = [p for p in patterns if isinstance(p, re.Pattern)]
        assert any(
            r.search("https://login.bankhapoalim.co.il/ABOUTTOEXPIRE/START")
            for r in regexes
        )

    def test_all_keys_are_login_results(self):
        """Every key in the mapping is a LoginResult member."""
        results = _get_possible_login_results()
        assert set(results) == {
            LoginResult.SUCCESS,
            LoginResult.INVALID_PASSWORD,
            LoginResult.CHANGE_PASSWORD,
        }


class TestAccountLogId:
    """The account identifier must never reach a log in clear text."""

    def test_id_is_not_the_account_number(self):
        """Verify no part of the raw identifier survives into the id."""
        raw = "12-345-6789012"
        out = _account_log_id(raw)
        assert raw not in out
        assert "6789012" not in out
        assert "9012" not in out

    def test_id_is_stable_for_the_same_account(self):
        """Verify log lines for one account can be correlated."""
        assert _account_log_id("12-345-6789012") == _account_log_id("12-345-6789012")

    def test_different_accounts_get_different_ids(self):
        """Verify two accounts in one scrape stay distinguishable."""
        assert _account_log_id("12-345-6789012") != _account_log_id("12-345-6789013")

    def test_none_does_not_raise(self):
        """Verify a missing account number is handled, not raised on."""
        assert _account_log_id(None).startswith("acct:")

    def test_empty_string_does_not_raise(self):
        """Verify an empty identifier is handled the same way."""
        assert _account_log_id("").startswith("acct:")


class _LoginPage:
    """Page stand-in whose waits fail and which only knows its address."""

    def __init__(self, url: str) -> None:
        self.url = url

    async def goto(self, _url: str, **_kwargs: object) -> None:
        """Pretend to navigate; the address stays what the test set."""

    async def wait_for_selector(self, _selector: str, **_kwargs: object) -> None:
        """Time out: the login form never shows."""
        raise RuntimeError("Timeout 30000ms exceeded")


class TestHapoalimLoginFailures:
    """Tests for the error type a failed login is recorded under."""

    def _scrape(self, monkeypatch, url: str):
        """Run a whole scrape whose browser sits on ``url``."""
        scraper = HapoalimScraper(
            "hapoalim", {"userCode": "u", "password": "p"}, ScraperOptions()
        )

        async def open_page() -> None:
            scraper.page = _LoginPage(url)

        async def close(_success: bool) -> None:
            return None

        monkeypatch.setattr(scraper, "initialize", open_page)
        monkeypatch.setattr(scraper, "terminate", close)
        return asyncio.run(scraper.scrape())

    def test_bot_protection_page_is_reported_as_a_block(self, monkeypatch):
        """A login the bank's bot check stopped is not a general error."""
        result = self._scrape(
            monkeypatch,
            "https://login.bankhapoalim.co.il/x/?ssa=1&ssb=2"
            "&ssk=botmanager_support@radware.com",
        )

        assert result.success is False
        assert result.error_type == "AUTOMATION_BLOCKED"

    def test_other_failure_keeps_its_reason(self, monkeypatch):
        """A failure on the bank's own page still names what went wrong."""
        result = self._scrape(monkeypatch, "https://login.bankhapoalim.co.il/login")

        assert result.success is False
        assert result.error_type == "GENERAL_ERROR"
        assert "Timeout 30000ms exceeded" in result.error_message
