"""Tests for the Visa Cal provider's parsing and card fetching."""

import asyncio
from datetime import date

import httpx
import pytest
from dateutil.relativedelta import relativedelta

from scraper.exceptions import AutomationBlockedError
from scraper.models.transaction import TransactionStatus, TransactionType
from scraper.providers.credit_cards import visa_cal
from scraper.providers.credit_cards.visa_cal import (
    _convert_parsed_data_to_transactions,
    _is_pending,
)


def _completed_txn(**overrides) -> dict:
    """Build a realistic completed (debited) Visa Cal transaction dict."""
    txn = {
        "trnTypeCode": "5",
        "trnPurchaseDate": "2024-03-10T12:00:00Z",
        "debCrdDate": "2024-04-02T12:00:00Z",
        "trnAmt": 200.0,
        "amtBeforeConvAndIndex": 200.0,
        "trnCurrencySymbol": "ILS",
        "debCrdCurrencySymbol": "ILS",
        "numOfPayments": 0,
        "curPaymentNum": 0,
        "merchantName": "רמי לוי",
        "transTypeCommentDetails": "",
        "branchCodeDesc": "מזון",
        "trnIntId": "ABC123",
    }
    txn.update(overrides)
    return txn


def _month_data(transactions: list[dict]) -> dict:
    """Wrap raw transactions in the monthly API response envelope."""
    return {
        "result": {
            "bankAccounts": [
                {
                    "debitDates": [{"transactions": transactions}],
                    "immidiateDebits": {"debitDays": []},
                }
            ]
        }
    }


def _pending_data(transactions: list[dict]) -> dict:
    """Wrap raw pending transactions in the clearance-requests envelope."""
    return {"result": {"cardsList": [{"authDetalisList": transactions}]}}


class TestIsPending:
    """Tests for pending detection."""

    def test_missing_debit_date_is_pending(self):
        """A transaction without debCrdDate is pending."""
        assert _is_pending({"trnAmt": 10}) is True

    def test_debit_date_present_is_completed(self):
        """A transaction carrying debCrdDate is not pending."""
        assert _is_pending({"debCrdDate": "2024-04-02T12:00:00Z"}) is False


class TestConvertCompletedTransactions:
    """Tests for converting debited (completed) transactions."""

    def test_regular_transaction_fields(self):
        """A regular (type 5) charge maps all fields with negative amounts."""
        result = _convert_parsed_data_to_transactions(
            [_month_data([_completed_txn()])]
        )
        assert len(result) == 1
        txn = result[0]
        assert txn.type == TransactionType.NORMAL
        assert txn.status == TransactionStatus.COMPLETED
        assert txn.date == "2024-03-10"
        assert txn.processed_date == "2024-04-02"
        assert txn.original_amount == -200.0
        assert txn.charged_amount == -200.0
        assert txn.original_currency == "ILS"
        assert txn.charged_currency == "ILS"
        assert txn.description == "רמי לוי"
        assert txn.category == "מזון"
        assert txn.identifier == "ABC123"
        assert txn.installments is None

    def test_standing_order_is_normal_type(self):
        """Standing orders (type 9) are NORMAL, not installments."""
        result = _convert_parsed_data_to_transactions(
            [_month_data([_completed_txn(trnTypeCode="9")])]
        )
        assert result[0].type == TransactionType.NORMAL

    def test_credit_amount_signs_match_upstream(self):
        """A credit keeps upstream's deliberate sign asymmetry.

        The two API fields use different conventions, so only one consults
        the credit flag:

            chargedAmount  = (isPending ? trnAmt : amtBeforeConvAndIndex) * -1
            originalAmount = trnAmt * (trnTypeCode === credit ? 1 : -1)

        ``amtBeforeConvAndIndex`` arrives already signed by Cal, so the flat
        ``* -1`` produces a positive refund by itself. ``trnAmt`` is an
        unsigned magnitude and needs the flag.

        Applying the flag to ``charged_amount`` too — the field the backend
        persists — inverts every refund. That was briefly shipped here and
        reverted; this test pins the correct behaviour so it is not
        reintroduced. The fixture's ``amtBeforeConvAndIndex`` is positive, as
        it would be for a charge, which is why ``charged_amount`` is negative.
        """
        result = _convert_parsed_data_to_transactions(
            [_month_data([_completed_txn(trnTypeCode="6")])]
        )
        assert result[0].original_amount == 200.0
        assert result[0].charged_amount == -200.0

    def test_signed_api_amount_yields_a_positive_refund(self):
        """A credit whose API amount is negative stores as a positive refund.

        This is the real-world shape: Cal signs ``amtBeforeConvAndIndex``, so
        a refund arrives negative and the flat ``* -1`` makes it positive.
        """
        result = _convert_parsed_data_to_transactions(
            [
                _month_data(
                    [
                        _completed_txn(
                            trnTypeCode="6", amtBeforeConvAndIndex=-200.0
                        )
                    ]
                )
            ]
        )
        assert result[0].charged_amount == 200.0

    def test_string_amounts_are_coerced(self):
        """Amounts sent as strings parse to numbers, not empty strings.

        Multiplying a string by -1 is Python string-repetition, which
        silently produced ``''`` instead of raising.
        """
        result = _convert_parsed_data_to_transactions(
            [
                _month_data(
                    [
                        _completed_txn(
                            trnAmt="1,100.50",
                            amtBeforeConvAndIndex="1,100.50",
                        )
                    ]
                )
            ]
        )
        assert result[0].charged_amount == -1100.50
        assert result[0].original_amount == -1100.50

    def test_installments_shift_date_and_set_info(self):
        """Installment N shifts the purchase date N-1 months forward."""
        result = _convert_parsed_data_to_transactions(
            [
                _month_data(
                    [
                        _completed_txn(
                            trnTypeCode="8",
                            numOfPayments=3,
                            curPaymentNum=2,
                        )
                    ]
                )
            ]
        )
        txn = result[0]
        assert txn.type == TransactionType.INSTALLMENTS
        assert txn.installments.number == 2
        assert txn.installments.total == 3
        assert txn.date == "2024-04-10"

    def test_immediate_debits_are_collected(self):
        """Transactions under immidiateDebits/debitDays are converted too."""
        month = {
            "result": {
                "bankAccounts": [
                    {
                        "debitDates": [],
                        "immidiateDebits": {
                            "debitDays": [
                                {"transactions": [_completed_txn()]}
                            ]
                        },
                    }
                ]
            }
        }
        result = _convert_parsed_data_to_transactions([month])
        assert len(result) == 1


class TestConvertPendingTransactions:
    """Tests for converting pending (not-yet-debited) transactions."""

    def test_pending_transaction_fields(self):
        """A pending auth maps to a PENDING transaction with no identifier."""
        pending = {
            "trnTypeCode": "5",
            "trnPurchaseDate": "2024-03-20T12:00:00Z",
            "trnAmt": 50.0,
            "trnCurrencySymbol": "ILS",
            "numberOfPayments": 0,
            "merchantName": "בית קפה",
        }
        result = _convert_parsed_data_to_transactions(
            [], pending_data=_pending_data([pending])
        )
        assert len(result) == 1
        txn = result[0]
        assert txn.status == TransactionStatus.PENDING
        assert txn.charged_amount == -50.0
        assert txn.original_amount == -50.0
        assert txn.date == "2024-03-20"
        assert txn.processed_date == "2024-03-20"
        assert txn.identifier is None
        assert txn.charged_currency is None

    def test_pending_installments_start_at_one(self):
        """Pending installment auths always report installment number 1."""
        pending = {
            "trnTypeCode": "8",
            "trnPurchaseDate": "2024-03-20T12:00:00Z",
            "trnAmt": 90.0,
            "numberOfPayments": 3,
            "merchantName": "חנות",
        }
        result = _convert_parsed_data_to_transactions(
            [], pending_data=_pending_data([pending])
        )
        assert result[0].installments.number == 1
        assert result[0].installments.total == 3

    def test_no_data_yields_empty_list(self):
        """Empty month data and no pending data produce no transactions."""
        assert _convert_parsed_data_to_transactions([]) == []


class TestFetchCardData:
    """What one card's fetch hands back, and what it admits to missing."""

    @staticmethod
    def _fetch(monkeypatch, pending, charges, start_date=None):
        """Fetch one card against canned replies.

        Parameters
        ----------
        monkeypatch : pytest.MonkeyPatch
            Replaces the provider's HTTP helper.
        pending : dict or Exception
            The pending endpoint's reply, or what the request raises.
        charges : dict[tuple[int, int], list[dict]]
            Completed charges, keyed by the (year, month) asked for.
        start_date : date, optional
            Start of the wanted window; the 1st of this month by default.

        Returns
        -------
        tuple[VisaCalScraper, AccountResult]
            The scraper, for its ``extras``, and the card it fetched.
        """

        async def fake_post(url, data, _headers, _client):
            """Answer one Cal API call."""
            if url == visa_cal.PENDING_TRANSACTIONS_REQUEST_ENDPOINT:
                if isinstance(pending, Exception):
                    raise pending
                return pending
            if url == visa_cal.TRANSACTIONS_REQUEST_ENDPOINT:
                month = (int(data["year"]), int(data["month"]))
                return {"statusCode": 1, **_month_data(charges.get(month, []))}
            return {}

        monkeypatch.setattr(visa_cal, "fetch_post", fake_post)
        scraper = visa_cal.VisaCalScraper("visa cal", {})
        account = asyncio.run(
            scraper._fetch_card_data(
                {"cardUniqueId": "uid", "last4Digits": "1234"},
                start_date or date.today().replace(day=1),
                0,
                {},
                None,
            )
        )
        return scraper, account

    @staticmethod
    def _charge_this_month() -> dict[tuple[int, int], list[dict]]:
        """Return one completed charge made on the 1st of this month."""
        first = date.today().replace(day=1)
        charge = _completed_txn(trnPurchaseDate=f"{first.isoformat()}T12:00:00Z")
        return {(first.year, first.month): [charge]}

    @pytest.mark.parametrize(
        "pending",
        [
            httpx.ReadTimeout("slow"),
            AutomationBlockedError("blocked"),
            {"statusCode": 500, "title": "שגיאה"},
        ],
        ids=["timeout", "blocked", "error-status"],
    )
    def test_an_unread_pending_list_is_admitted(self, monkeypatch, pending):
        """The completed charges are kept and the gap is flagged.

        Without the flag the missing pending rows read as settled ones, and
        ingestion deleted the user's tagged rows.
        """
        scraper, account = self._fetch(
            monkeypatch, pending, self._charge_this_month()
        )

        assert scraper.extras["pending_incomplete"] is True
        assert [t.status for t in account.transactions] == [
            TransactionStatus.COMPLETED
        ]

    @pytest.mark.parametrize("status_code", [1, 96])
    def test_a_read_pending_list_is_not_flagged(self, monkeypatch, status_code):
        """Status 96 is how Cal says that nothing is pending."""
        scraper, account = self._fetch(
            monkeypatch, {"statusCode": status_code}, self._charge_this_month()
        )

        assert "pending_incomplete" not in scraper.extras
        assert len(account.transactions) == 1

    def test_a_charge_that_posted_late_is_kept(self, monkeypatch):
        """One dated before the window, in a month fetched whole, is returned."""
        month = date.today().replace(day=1) - relativedelta(months=1)
        bought = month.replace(day=5).isoformat()
        late = _completed_txn(trnPurchaseDate=f"{bought}T12:00:00Z")

        _, account = self._fetch(
            monkeypatch,
            {"statusCode": 96},
            {(month.year, month.month): [late]},
            start_date=month.replace(day=20),
        )

        assert [t.date for t in account.transactions] == [bought]
