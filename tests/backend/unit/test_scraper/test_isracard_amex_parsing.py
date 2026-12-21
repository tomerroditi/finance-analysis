"""Tests for the Isracard/Amex base provider's parsing and month fetching."""

import asyncio
import json
from datetime import date, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import pytest
from dateutil.relativedelta import relativedelta

from scraper.base import ScraperOptions
from scraper.exceptions import AutomationBlockedError
from scraper.models.transaction import TransactionStatus, TransactionType
from scraper.providers.credit_cards import isracard_amex_base
from scraper.providers.credit_cards.isracard_amex_base import (
    _convert_currency,
    _convert_transactions,
    _get_accounts_url,
    _get_installments_info,
    _get_transactions_url,
    _parse_date,
)

BILLING_DATE = "2024-04-02T00:00:00"


def _domestic_txn(**overrides) -> dict:
    """Build a realistic domestic (Israel) raw transaction dict."""
    txn = {
        "dealSumType": "0",
        "voucherNumberRatz": "00123456",
        "fullPurchaseDate": "15/03/2024",
        "fullPaymentDate": "02/04/2024",
        "dealSum": "100.50",
        "paymentSum": 100.50,
        "currencyId": 'ש"ח',
        "currentPaymentCurrency": None,
        "fullSupplierNameHeb": "סופר",
        "moreInfo": "",
    }
    txn.update(overrides)
    return txn


def _outbound_txn(**overrides) -> dict:
    """Build a realistic abroad (outbound) raw transaction dict."""
    txn = {
        "dealSumType": "0",
        "voucherNumberRatzOutbound": "00654321",
        "fullPurchaseDateOutbound": "20/03/2024",
        "fullPaymentDate": "02/04/2024",
        "dealSumOutbound": 50.0,
        "paymentSumOutbound": 185.0,
        "currencyId": "NIS",
        "currentPaymentCurrency": "USD",
        "fullSupplierNameOutbound": "AMAZON",
        "moreInfo": "",
    }
    txn.update(overrides)
    return txn


class TestConvertCurrency:
    """Tests for the Hebrew/alternative currency normalization."""

    def test_hebrew_shekel_maps_to_ils(self):
        """The Hebrew shekel keyword maps to ILS."""
        assert _convert_currency('ש"ח') == "ILS"

    def test_nis_maps_to_ils(self):
        """The NIS alias maps to ILS."""
        assert _convert_currency("NIS") == "ILS"

    def test_other_currency_passes_through(self):
        """Any other currency code passes through unchanged."""
        assert _convert_currency("USD") == "USD"


class TestParseDate:
    """Tests for the DD/MM/YYYY date parser."""

    def test_valid_date_parses(self):
        """A valid DD/MM/YYYY string parses to a datetime."""
        assert _parse_date("15/03/2024") == datetime(2024, 3, 15)

    def test_empty_string_gives_none(self):
        """An empty string yields None."""
        assert _parse_date("") is None

    def test_wrong_format_gives_none(self):
        """An ISO-formatted string does not match and yields None."""
        assert _parse_date("2024-03-15") is None


class TestGetInstallmentsInfo:
    """Tests for installment extraction from the moreInfo field."""

    def test_installments_keyword_with_numbers(self):
        """'תשלום N מתוך M' parses into InstallmentInfo(N, M)."""
        info = _get_installments_info({"moreInfo": "תשלום 2 מתוך 5"})
        assert info.number == 2
        assert info.total == 5

    def test_numbers_without_keyword_give_none(self):
        """Numbers without the installments keyword carry no info."""
        assert _get_installments_info({"moreInfo": "אישור 2 5"}) is None

    def test_empty_more_info_gives_none(self):
        """An empty moreInfo yields None."""
        assert _get_installments_info({"moreInfo": ""}) is None


class TestConvertTransactionsDomestic:
    """Tests for converting domestic (Israel) transactions."""

    def test_fields_are_mapped(self):
        """Dates, amounts, currency, identifier, and description map over."""
        result = _convert_transactions([_domestic_txn()], BILLING_DATE)
        assert len(result) == 1
        txn = result[0]
        assert txn.type == TransactionType.NORMAL
        assert txn.status == TransactionStatus.COMPLETED
        assert txn.date == "2024-03-15T00:00:00"
        assert txn.processed_date == "2024-04-02T00:00:00"
        assert txn.original_amount == -100.50
        assert txn.charged_amount == -100.50
        assert txn.original_currency == "ILS"
        assert txn.charged_currency == "ILS"
        assert txn.description == "סופר"
        assert txn.identifier == "123456"

    def test_missing_payment_date_uses_billing_default(self):
        """Without fullPaymentDate the caller's billing date is used."""
        result = _convert_transactions(
            [_domestic_txn(fullPaymentDate="")], BILLING_DATE
        )
        assert result[0].processed_date == BILLING_DATE

    def test_summary_rows_are_filtered(self):
        """dealSumType '1' rows (summaries) are skipped."""
        result = _convert_transactions(
            [_domestic_txn(dealSumType="1")], BILLING_DATE
        )
        assert result == []

    def test_zero_voucher_rows_are_filtered(self):
        """Rows with the all-zero voucher number are skipped."""
        result = _convert_transactions(
            [_domestic_txn(voucherNumberRatz="000000000")], BILLING_DATE
        )
        assert result == []

    def test_unparseable_purchase_date_skips_row(self):
        """A row whose purchase date cannot parse is dropped."""
        result = _convert_transactions(
            [_domestic_txn(fullPurchaseDate="bad")], BILLING_DATE
        )
        assert result == []

    def test_thousands_separated_amount_strings_parse(self):
        """A comma-grouped amount string is coerced, not crashed on.

        The API returns amounts as strings or numbers; ``float("1,234.56")``
        raised ValueError and took down the entire scrape run.
        """
        result = _convert_transactions(
            [_domestic_txn(dealSum="1,234.56", paymentSum="1,234.56")],
            BILLING_DATE,
        )
        assert result[0].original_amount == -1234.56
        assert result[0].charged_amount == -1234.56

    def test_missing_amounts_are_zero(self):
        """Absent amount fields coerce to zero rather than raising."""
        result = _convert_transactions(
            [_domestic_txn(dealSum=None, paymentSum="")], BILLING_DATE
        )
        assert result[0].original_amount == 0.0
        assert result[0].charged_amount == 0.0

    def test_zero_string_outbound_amount_is_not_treated_as_outbound(self):
        """A "0.00" dealSumOutbound is an amount, not an outbound flag.

        Truthiness on a numeric string made every domestic row carrying a
        zero outbound amount switch to the outbound merchant, the outbound
        (years-old) date, the outbound voucher, and a zero amount.
        """
        result = _convert_transactions(
            [
                _domestic_txn(
                    dealSumOutbound="0.00",
                    paymentSumOutbound="0.00",
                    fullPurchaseDateOutbound="01/01/2019",
                    fullSupplierNameOutbound="WRONG MERCHANT",
                    voucherNumberRatzOutbound="00999999",
                )
            ],
            BILLING_DATE,
        )
        assert len(result) == 1
        txn = result[0]
        assert txn.date == "2024-03-15T00:00:00"
        assert txn.description == "סופר"
        assert txn.identifier == "123456"
        assert txn.charged_amount == -100.50

    def test_zero_int_outbound_amount_is_not_treated_as_outbound(self):
        """A numeric 0 outbound amount likewise doesn't flip the row."""
        result = _convert_transactions(
            [
                _domestic_txn(
                    dealSumOutbound=0,
                    fullPurchaseDateOutbound="01/01/2019",
                    fullSupplierNameOutbound="WRONG MERCHANT",
                )
            ],
            BILLING_DATE,
        )
        assert result[0].description == "סופר"

    def test_installments_set_type_and_info(self):
        """An installments moreInfo marks the transaction INSTALLMENTS."""
        result = _convert_transactions(
            [_domestic_txn(moreInfo="תשלום 1 מתוך 3")], BILLING_DATE
        )
        assert result[0].type == TransactionType.INSTALLMENTS
        assert result[0].installments.number == 1
        assert result[0].installments.total == 3
        assert result[0].memo == "תשלום 1 מתוך 3"


class TestConvertTransactionsOutbound:
    """Tests for converting abroad (outbound) transactions."""

    def test_outbound_fields_are_mapped(self):
        """Outbound rows read the *Outbound field variants."""
        result = _convert_transactions([_outbound_txn()], BILLING_DATE)
        assert len(result) == 1
        txn = result[0]
        assert txn.date == "2024-03-20T00:00:00"
        assert txn.original_amount == -50.0
        assert txn.charged_amount == -185.0
        assert txn.original_currency == "USD"
        assert txn.charged_currency == "ILS"
        assert txn.description == "AMAZON"
        assert txn.identifier == "654321"


class TestUrlBuilders:
    """Tests for the services URL builders."""

    def test_accounts_url_contains_billing_date(self):
        """The DashboardMonth URL embeds the ISO billing date."""
        url = _get_accounts_url("https://x/services", date(2024, 3, 1))
        assert "reqName=DashboardMonth" in url
        assert "billingDate=2024-03-01" in url

    def test_transactions_url_contains_zero_padded_month(self):
        """The CardsTransactionsList URL zero-pads the month."""
        url = _get_transactions_url("https://x/services", date(2024, 3, 1))
        assert "reqName=CardsTransactionsList" in url
        assert "month=03" in url
        assert "year=2024" in url


class TestFutureBillingMonth:
    """Isracard's ``month=`` is a *billing* month, so a card cut around the 1st
    has every purchase of the current calendar month sitting in next month's
    list. The scraper must request that future month by default or it returns
    a silent "success" with the whole current month missing."""

    def test_default_options_request_next_billing_month(self, monkeypatch):
        """With default options the month after the current one is fetched."""
        requested: list[date] = []

        async def fake_fetch(page, options, services_url, start_date, month_date):
            requested.append(month_date)
            return {}

        monkeypatch.setattr(
            isracard_amex_base, "_fetch_transactions_for_month", fake_fetch
        )

        asyncio.run(
            isracard_amex_base._fetch_all_transactions(
                page=None,
                options=ScraperOptions(),
                services_url="https://x",
                start_date=date.today().replace(day=1),
            )
        )

        next_month = (date.today().replace(day=1) + relativedelta(months=1))
        assert next_month in requested


class _ServicesPage:
    """Page stand-in answering the services requests for a login's cards.

    Parameters
    ----------
    cards : list[str]
        The login's card numbers, listed on every month's dashboard.
    charges : dict[tuple[int, int], list[dict]]
        Raw charges of the first card, keyed by the (year, month) asked for.
    blocked : tuple[int, int], optional
        The month whose transactions request the site refuses.
    unavailable : tuple[int, int], optional
        The month answered in full, with a status other than "1".
    """

    def __init__(self, cards, charges=None, blocked=None, unavailable=None):
        self._cards = cards
        self._charges = charges or {}
        self._blocked = blocked
        self._unavailable = unavailable

    async def evaluate(self, _script, url: str) -> dict:
        """Answer one in-page request."""
        query = {key: v[0] for key, v in parse_qs(urlsplit(url).query).items()}
        status = "1"
        if query["reqName"] == "DashboardMonth":
            body = {
                "DashboardMonthBean": {
                    "cardsCharges": [
                        {
                            "cardIndex": i,
                            "cardNumber": number,
                            "billingDate": "02/01/2024",
                        }
                        for i, number in enumerate(self._cards)
                    ]
                }
            }
        else:
            month = (int(query["year"]), int(query["month"]))
            if month == self._blocked:
                return {"__data": "block automation", "__status": 429}
            if month == self._unavailable:
                status = "-1"
            groups = [{"txnIsrael": self._charges.get(month, []), "txnAbroad": None}]
            body = {
                "CardsTransactionsListBean": {
                    "Index0": {"CurrentCardTransactions": groups}
                }
            }
        reply = {"Header": {"Status": status}, **body}
        return {"__data": json.dumps(reply), "__status": 200}


class TestMonthsFetched:
    """What a scrape over several billing months hands back."""

    @pytest.fixture(autouse=True)
    def no_pauses(self, monkeypatch):
        """Skip the pauses that keep the request cadence human."""

        async def skip(*_args) -> None:
            """Return at once."""

        monkeypatch.setattr(isracard_amex_base, "random_delay", skip)
        monkeypatch.setattr("scraper.utils.fetch.random_delay", skip)

    @staticmethod
    def _fetch(page: _ServicesPage, start_date: date):
        """Fetch every month from ``start_date`` on."""
        return asyncio.run(
            isracard_amex_base._fetch_all_transactions(
                page, ScraperOptions(), "https://x/services", start_date
            )
        )

    def test_a_blocked_month_fails_the_scrape(self):
        """A month that never answered is not a month without charges.

        It used to be skipped and the scrape recorded as a success, which moved
        the next window past the charges that were lost.
        """
        today = date.today()
        page = _ServicesPage(["1234"], blocked=(today.year, today.month))

        with pytest.raises(AutomationBlockedError):
            self._fetch(page, today)

    def test_a_month_the_site_has_no_list_for_is_an_empty_month(self):
        """A complete reply with another status does not fail the scrape."""
        month = date.today().replace(day=1)
        last_month = month - relativedelta(months=1)
        bought = last_month.replace(day=7).strftime("%d/%m/%Y")
        page = _ServicesPage(
            ["1234"],
            {
                (last_month.year, last_month.month): [
                    _domestic_txn(fullPurchaseDate=bought)
                ]
            },
            unavailable=(month.year, month.month),
        )

        accounts = self._fetch(page, last_month)

        assert len(accounts[0].transactions) == 1

    def test_a_charge_that_posted_late_is_kept(self):
        """One dated before the window, in a month fetched whole, is returned."""
        month = date.today().replace(day=1) - relativedelta(months=1)
        late = _domestic_txn(fullPurchaseDate=month.replace(day=5).strftime("%d/%m/%Y"))
        page = _ServicesPage(["1234"], {(month.year, month.month): [late]})

        accounts = self._fetch(page, month.replace(day=20))

        assert [t.date[:10] for t in accounts[0].transactions] == [
            month.replace(day=5).isoformat()
        ]

    def test_a_charge_from_before_the_first_month_is_left_out(self):
        """The window still ends at the first fetched month."""
        month = date.today().replace(day=1) - relativedelta(months=1)
        old = _domestic_txn(
            fullPurchaseDate=(month - timedelta(days=1)).strftime("%d/%m/%Y")
        )
        page = _ServicesPage(["1234"], {(month.year, month.month): [old]})

        accounts = self._fetch(page, month.replace(day=20))

        assert accounts[0].transactions == []

    def test_idle_cards_are_returned_without_transactions(self):
        """A login whose cards had no charges is not one that returned nothing."""
        accounts = self._fetch(_ServicesPage(["1234", "5678"]), date.today())

        assert [a.account_number for a in accounts] == ["1234", "5678"]
        assert all(a.transactions == [] for a in accounts)
