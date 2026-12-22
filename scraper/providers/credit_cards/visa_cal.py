from __future__ import annotations

import logging
from datetime import date, datetime

from scraper.utils.dates import utc_to_israel_date_str
from enum import Enum
from typing import Optional

import httpx
from dateutil.relativedelta import relativedelta

from scraper.base import BrowserScraper, LoginOptions
from scraper.base.base_scraper import describe_exception
from scraper.exceptions import AutomationBlockedError
from scraper.exceptions import TimeoutError as ScraperTimeoutError
from scraper.models.account import AccountResult, CardType
from scraper.models.result import LoginResult
from scraper.models.transaction import (
    InstallmentInfo,
    Transaction,
    TransactionStatus,
    TransactionType,
)
from scraper.utils import (
    click_button,
    element_present_on_page,
    fetch_post,
    filter_old_transactions,
    page_eval,
    to_amount,
    wait_until,
    wait_until_element_found,
    wait_until_iframe_found,
)

logger = logging.getLogger(__name__)

API_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/142.0.0.0 Safari/537.36"
    ),
    "Origin": "https://digital-web.cal-online.co.il",
    "Referer": "https://digital-web.cal-online.co.il",
    "Accept-Language": "he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7",
    "Sec-Fetch-Site": "same-site",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
}

LOGIN_URL = "https://www.cal-online.co.il/"
TRANSACTIONS_REQUEST_ENDPOINT = (
    "https://api.cal-online.co.il/Transactions/api/"
    "transactionsDetails/getCardTransactionsDetails"
)
FRAMES_REQUEST_ENDPOINT = (
    "https://api.cal-online.co.il/Frames/api/Frames/GetFrameStatus"
)
PENDING_TRANSACTIONS_REQUEST_ENDPOINT = (
    "https://api.cal-online.co.il/Transactions/api/"
    "approvals/getClearanceRequests"
)

INVALID_PASSWORD_MESSAGE = (
    "\u05e9\u05dd \u05d4\u05de\u05e9\u05ea\u05de\u05e9 \u05d0\u05d5 "
    "\u05d4\u05e1\u05d9\u05e1\u05de\u05d4 \u05e9\u05d4\u05d5\u05d6\u05e0\u05d5 "
    "\u05e9\u05d2\u05d5\u05d9\u05d9\u05dd"
)

X_SITE_ID = "09031987-273E-2311-906C-8AF85B17C8D9"

# Forced-password-change detection. Upstream (2026-06-14, commit 809513e)
# expanded this from a single subtitle check to four signals — the modal can
# surface as a frame route, an Angular component, a title, or a subtitle — plus
# the legacy ``.err-desc`` message.
CHANGE_PASSWORD_URL = "/change-password"
CHANGE_PASSWORD_SUBTITLE = "הגיע הזמן לסיסמה חדשה"
CHANGE_PASSWORD_MESSAGE = "להחליף סיסמה"

LOGIN_ERROR_SELECTOR = "div.general-error > div"

# httpx gives up after 5 seconds by default, which a busy month exceeds.
API_TIMEOUT_SECONDS = 30.0


class TrnTypeCode(str, Enum):
    """Visa Cal transaction type codes."""

    REGULAR = "5"
    CREDIT = "6"
    INSTALLMENTS = "8"
    STANDING_ORDER = "9"


def _is_pending(transaction: dict) -> bool:
    """Check if a transaction is pending (no debit date)."""
    return "debCrdDate" not in transaction


def _to_amount(value: object) -> float:
    """Coerce a raw API amount to ``float``.

    The Cal API returns amounts as numbers or as strings depending on the
    endpoint. Multiplying a string by an int is Python string-repetition,
    which silently yields ``''`` for a negative multiplier instead of
    raising — so the value must be coerced before any arithmetic.

    Thin alias for the shared :func:`scraper.utils.to_amount`, kept so this
    module's call sites read locally. Every provider now shares one
    implementation.

    Parameters
    ----------
    value : object
        Raw amount from the API (number, numeric string, or None).

    Returns
    -------
    float
        The parsed amount, or ``0.0`` when it cannot be parsed.
    """
    return to_amount(value)


def _convert_parsed_data_to_transactions(
    data: list[dict],
    pending_data: dict | None = None,
) -> list[Transaction]:
    """Convert raw Visa Cal API response data to Transaction objects.

    Parameters
    ----------
    data : list[dict]
        Monthly transaction detail responses.
    pending_data : dict | None
        Pending transactions response.

    Returns
    -------
    list[Transaction]
        Converted transaction objects.
    """
    pending_transactions: list[dict] = []
    if pending_data and pending_data.get("result"):
        for card in pending_data["result"].get("cardsList", []):
            pending_transactions.extend(card.get("authDetalisList", []))

    completed_transactions: list[dict] = []
    for month_data in data:
        result = month_data.get("result", {})
        for bank_account in result.get("bankAccounts", []):
            for debit_date in bank_account.get("debitDates", []):
                completed_transactions.extend(
                    debit_date.get("transactions", [])
                )
            immediate = bank_account.get("immidiateDebits", {})
            for debit_day in immediate.get("debitDays", []):
                completed_transactions.extend(
                    debit_day.get("transactions", [])
                )

    all_txns = [*pending_transactions, *completed_transactions]

    results: list[Transaction] = []
    for txn in all_txns:
        is_pending_txn = _is_pending(txn)
        trn_type_code = str(txn.get("trnTypeCode", ""))

        num_payments = (
            txn.get("numberOfPayments", 0)
            if is_pending_txn
            else txn.get("numOfPayments", 0)
        )
        installments = None
        if num_payments:
            installments = InstallmentInfo(
                number=1 if is_pending_txn else txn.get("curPaymentNum", 1),
                total=num_payments,
            )

        purchase_date_str = txn.get("trnPurchaseDate", "")
        try:
            purchase_date_local = utc_to_israel_date_str(purchase_date_str)
        except (ValueError, AttributeError):
            purchase_date_local = datetime.now().strftime("%Y-%m-%d")

        if installments:
            base = datetime.strptime(purchase_date_local, "%Y-%m-%d")
            purchase_date_local = (base + relativedelta(
                months=installments.number - 1
            )).strftime("%Y-%m-%d")

        # The two amount fields carry DIFFERENT sign conventions, which is why
        # only one of them consults the credit flag. Do not "fix" the
        # asymmetry — it is deliberate and matches upstream
        # eshaham/israeli-bank-scrapers verbatim:
        #
        #   chargedAmount  = (isPending ? trnAmt : amtBeforeConvAndIndex) * -1
        #   originalAmount = trnAmt * (trnTypeCode === credit ? 1 : -1)
        #
        # `amtBeforeConvAndIndex` arrives already signed by the API (negative
        # for a charge, positive for a credit), so the flat `* -1` yields a
        # negative expense and a positive refund on its own. `trnAmt` is an
        # unsigned magnitude, so it needs the explicit credit flag.
        #
        # Applying the credit flag to `charged_amount` as well inverts every
        # refund — the field the backend persists — and was briefly shipped
        # and reverted here. See the note in the test module.
        is_credit = trn_type_code == TrnTypeCode.CREDIT

        raw_charged = (
            txn.get("trnAmt", 0)
            if is_pending_txn
            else txn.get("amtBeforeConvAndIndex", 0)
        )
        # `_to_amount` is a genuine porting requirement, not a behaviour
        # change: in JS `"100.0" * -1` coerces to -100, but in Python it is
        # string repetition and silently yields `''`.
        charged_amount = _to_amount(raw_charged) * -1
        original_amount = _to_amount(txn.get("trnAmt", 0)) * (1 if is_credit else -1)

        if is_pending_txn:
            processed_date_local = purchase_date_local
        else:
            deb_crd_date = txn.get("debCrdDate", "")
            try:
                processed_date_local = utc_to_israel_date_str(deb_crd_date)
            except (ValueError, AttributeError):
                processed_date_local = purchase_date_local

        # Matches upstream: only REGULAR and STANDING_ORDER are NORMAL.
        # A credit therefore types as INSTALLMENTS, which `combine_installments`
        # would filter out — but that option is never enabled in this app
        # (it defaults to False and nothing sets it), so the path is
        # unreachable. Left faithful to upstream rather than diverging for a
        # case that cannot occur here.
        txn_type = (
            TransactionType.NORMAL
            if trn_type_code in (TrnTypeCode.REGULAR, TrnTypeCode.STANDING_ORDER)
            else TransactionType.INSTALLMENTS
        )

        result = Transaction(
            type=txn_type,
            status=(
                TransactionStatus.PENDING
                if is_pending_txn
                else TransactionStatus.COMPLETED
            ),
            date=purchase_date_local,
            processed_date=processed_date_local,
            original_amount=original_amount,
            original_currency=txn.get("trnCurrencySymbol", "ILS"),
            charged_amount=charged_amount,
            charged_currency=(
                txn.get("debCrdCurrencySymbol")
                if not is_pending_txn
                else None
            ),
            description=txn.get("merchantName", ""),
            memo=str(txn.get("transTypeCommentDetails", "")),
            category=txn.get("branchCodeDesc"),
            identifier=txn.get("trnIntId") if not is_pending_txn else None,
            installments=installments,
        )
        results.append(result)

    return results


async def _get_login_frame(page):
    """Wait for the Visa Cal login iframe to appear.

    Parameters
    ----------
    page : Page
        Playwright page instance.

    Returns
    -------
    Frame
        The login iframe.
    """
    return await wait_until_iframe_found(
        page,
        lambda f: "connect" in f.url,
        "login iframe",
        timeout=10.0,
    )


async def _has_invalid_password_error(page) -> bool:
    """Check if invalid password error is displayed in the login iframe.

    Parameters
    ----------
    page : Page
        Playwright page instance.

    Returns
    -------
    bool
        True if invalid password error is shown.
    """
    frame = await _get_login_frame(page)
    return await _login_error_text(frame) == INVALID_PASSWORD_MESSAGE


async def _login_error_text(frame) -> str:
    """Read the error the login iframe shows.

    Parameters
    ----------
    frame : Frame
        The login iframe.

    Returns
    -------
    str
        The message, or an empty string when none is shown.
    """
    if not await element_present_on_page(frame, LOGIN_ERROR_SELECTOR):
        return ""
    return await page_eval(frame, LOGIN_ERROR_SELECTOR, "el => el.innerText", "")


async def _is_login_refused(page) -> bool:
    """Tell whether the login iframe answered instead of the site moving on.

    Parameters
    ----------
    page : Page
        Playwright page instance.

    Returns
    -------
    bool
        True when the iframe shows an error or asks for a new password.
    """
    frame = await _get_login_frame(page)
    return bool(
        (await _login_error_text(frame)).strip()
    ) or await _has_change_password_form(page)


async def _has_change_password_form(page) -> bool:
    """Check if a forced password-change prompt is displayed.

    Mirrors upstream's multi-signal detection: a frame navigated to the
    change-password route, the ``change-password`` Angular component, a
    ``.change-password-title``/``.change-password-subtitle`` element, or the
    legacy ``.err-desc`` message. The login frame may already be gone by the
    time this runs (it navigates to the change-password route), so the frame
    URL scan happens first and the rest is guarded.

    Parameters
    ----------
    page : Page
        Playwright page instance.

    Returns
    -------
    bool
        True if a change-password prompt is present.
    """
    for frame in page.frames:
        url = frame.url or ""
        if "connect.cal-online.co.il" in url and CHANGE_PASSWORD_URL in url:
            return True

    try:
        frame = await _get_login_frame(page)

        if await element_present_on_page(frame, "change-password"):
            return True

        if await element_present_on_page(frame, ".change-password-title"):
            return True

        if await element_present_on_page(frame, ".change-password-subtitle"):
            subtitle_text = await page_eval(
                frame, ".change-password-subtitle", "el => el.innerText.trim()", ""
            )
            if CHANGE_PASSWORD_SUBTITLE in subtitle_text:
                return True

        if await element_present_on_page(frame, ".err-desc"):
            err_text = await page_eval(
                frame, ".err-desc", "el => el.innerText.trim()", ""
            )
            return CHANGE_PASSWORD_MESSAGE in err_text
    except Exception as exc:
        logger.debug("failed to check change password form in login frame: %s", exc)

    return False


def _resolve_card_frame(
    frames_response: dict, card_unique_id: str
) -> tuple[Optional[dict], CardType, dict]:
    """Locate a card's credit frame and determine who issued the card.

    Cal groups frames under ``bankIssuedCards`` (cards a bank issued on Cal's
    rails) and ``calIssuedCards`` (Cal's own cards). A card appears in exactly
    one group, and which group it lands in is what tells us its type.

    Parameters
    ----------
    frames_response : dict
        Parsed GetFrameStatus response.
    card_unique_id : str
        The card to look for.

    Returns
    -------
    tuple[Optional[dict], CardType, dict]
        The card-level frame (None when the group carries only account-level
        totals), the resolved card type, and the enclosing group dict.
    """
    result = frames_response.get("result") or {}

    def find_in(group_key: str) -> Optional[dict]:
        group = result.get(group_key) or {}
        for item in group.get("cardLevelFrames") or []:
            if item.get("cardUniqueId") == card_unique_id:
                return item
        return None

    bank_issued_frame = find_in("bankIssuedCards")
    if bank_issued_frame:
        return bank_issued_frame, CardType.BANK_ISSUED, result.get("bankIssuedCards") or {}

    return (
        find_in("calIssuedCards"),
        CardType.COMPANY_ISSUED,
        result.get("calIssuedCards") or {},
    )


def _get_possible_login_results(page) -> dict[LoginResult, list]:
    """Build login result detection rules for Visa Cal.

    Parameters
    ----------
    page : Page
        Playwright page instance.

    Returns
    -------
    dict[LoginResult, list]
        Mapping of login results to detection checks.
    """
    import re

    async def is_invalid_password(**kwargs):
        target_page = kwargs.get("page", page)
        return await _has_invalid_password_error(target_page)

    async def is_change_password(**kwargs):
        target_page = kwargs.get("page", page)
        return await _has_change_password_form(target_page)

    return {
        LoginResult.SUCCESS: [re.compile(r"dashboard", re.IGNORECASE)],
        LoginResult.INVALID_PASSWORD: [is_invalid_password],
        LoginResult.CHANGE_PASSWORD: [is_change_password],
    }


class VisaCalScraper(BrowserScraper):
    """Scraper for Visa Cal credit card (https://www.cal-online.co.il).

    Uses API-via-browser pattern: logs in through browser automation,
    extracts authentication tokens from session storage, then fetches
    transaction data via the Cal REST API.
    """

    _authorization: Optional[str] = None

    def get_login_options(self, credentials: dict) -> LoginOptions:
        """Return Visa Cal-specific login configuration.

        Parameters
        ----------
        credentials : dict
            Must contain 'username' and 'password' keys.

        Returns
        -------
        LoginOptions
            Login configuration for the generic login flow.
        """
        page = self.page

        async def open_login_popup():
            logger.debug("Waiting for login button")
            await wait_until_element_found(
                page, "#ccLoginDesktopBtn", only_visible=True
            )
            logger.debug("Clicking login button")
            await click_button(page, "#ccLoginDesktopBtn")
            logger.debug("Getting login frame")
            frame = await _get_login_frame(page)
            logger.debug("Waiting for regular-login tab")
            await wait_until_element_found(frame, "#regular-login")
            logger.debug("Clicking regular-login tab")
            await click_button(frame, "#regular-login")
            logger.debug("Waiting for regular-login form")
            await wait_until_element_found(frame, "regular-login")
            return frame

        async def is_routed() -> bool:
            return page.url.endswith(("dashboard", "site-tutorial"))

        async def is_tutorial_closed() -> bool:
            return not page.url.endswith("site-tutorial")

        async def reach_dashboard():
            # The app picks its route only after its page has loaded. Ending up
            # anywhere else is left for the login detection to report.
            try:
                await wait_until(is_routed, "the dashboard to open")
                if not await is_tutorial_closed():
                    await click_button(page, "button.btn-close")
                    await wait_until(is_tutorial_closed, "the tutorial to close")
            except ScraperTimeoutError as exc:
                logger.debug("Cal login did not settle on the dashboard: %s", exc)

        return LoginOptions(
            login_url=LOGIN_URL,
            fields=[
                {
                    "selector": '[formcontrolname="userName"]',
                    "value": credentials["username"],
                },
                {
                    "selector": '[formcontrolname="password"]',
                    "value": credentials["password"],
                },
            ],
            submit_button_selector='button[type="submit"]',
            possible_results=_get_possible_login_results(page),
            check_readiness=lambda: wait_until_element_found(
                page, "#ccLoginDesktopBtn"
            ),
            pre_action=open_login_popup,
            submit_navigates=True,
            login_refused=lambda: _is_login_refused(page),
            post_action=reach_dashboard,
            user_agent=API_HEADERS["User-Agent"],
        )

    async def _get_cards(self) -> list[dict]:
        """Get card list from session storage.

        Returns
        -------
        list[dict]
            List of dicts with 'cardUniqueId' and 'last4Digits' keys.
        """
        init_data = await wait_until(
            lambda: self.page.evaluate(
                """() => {
                    const raw = sessionStorage.getItem('init');
                    return raw ? JSON.parse(raw) : null;
                }"""
            ),
            "get init data from session storage",
            timeout=10.0,
            interval=1.0,
        )
        if not init_data:
            raise Exception('Could not find "init" data in session storage')

        return [
            {
                "cardUniqueId": card["cardUniqueId"],
                "last4Digits": card["last4Digits"],
            }
            for card in init_data.get("result", {}).get("cards", [])
        ]

    async def _get_authorization_header(self) -> str:
        """Extract authorization token from session storage.

        Returns
        -------
        str
            The authorization header value.
        """
        if self._authorization:
            return self._authorization

        logger.debug("Fetching authorization header from session storage")
        auth_module = await wait_until(
            lambda: self.page.evaluate(
                """() => {
                    const raw = sessionStorage.getItem('auth-module');
                    if (!raw) return null;
                    const parsed = JSON.parse(raw);
                    if (parsed && parsed.auth && parsed.auth.calConnectToken
                        && String(parsed.auth.calConnectToken).trim()) {
                        return parsed;
                    }
                    return null;
                }"""
            ),
            "get authorization token from session storage",
            timeout=10.0,
            interval=0.05,
        )
        token = auth_module["auth"]["calConnectToken"]
        return f"CALAuthScheme {token}"

    async def _fetch_pending(
        self, card_uid: str, headers: dict[str, str], client: httpx.AsyncClient
    ) -> Optional[dict]:
        """Fetch a card's pending transactions, which the scrape can do without.

        A failure is reported through ``extras["pending_incomplete"]`` so that
        ingestion does not take the missing rows for settled ones and delete
        them.

        Parameters
        ----------
        card_uid : str
            The card's unique id.
        headers : dict[str, str]
            Authorized request headers.
        client : httpx.AsyncClient
            The connection the Cal API calls share.

        Returns
        -------
        Optional[dict]
            The reply, or None when the pending list could not be read.
        """
        logger.debug("Fetching pending transactions for card %s", card_uid)
        try:
            pending_data = await fetch_post(
                PENDING_TRANSACTIONS_REQUEST_ENDPOINT,
                {"cardUniqueIDArray": [card_uid]},
                headers,
                client,
            )
        except (httpx.HTTPError, AutomationBlockedError, ValueError) as exc:
            failure = describe_exception(exc)
        else:
            if pending_data.get("statusCode") in (1, 96):
                return pending_data
            failure = pending_data.get("title", "")

        logger.warning("Cal pending transactions could not be read: %s", failure)
        self.extras["pending_incomplete"] = True
        return None

    async def _fetch_card_data(
        self,
        card: dict,
        effective_start: date,
        future_months: int,
        headers: dict[str, str],
        client: httpx.AsyncClient,
    ) -> AccountResult:
        """Fetch frames, pending and completed transactions for a single card.

        Parameters
        ----------
        card : dict
            Card descriptor with 'cardUniqueId' and 'last4Digits'.
        effective_start : date
            Start of the wanted window; whole months are fetched from its month.
        future_months : int
            How many months past the current one to fetch.
        headers : dict[str, str]
            Authorized request headers shared across the Cal API calls.
        client : httpx.AsyncClient
            The connection the Cal API calls share.

        Returns
        -------
        AccountResult
            The card's transactions plus its balance and credit frame.
        """
        card_uid = card["cardUniqueId"]
        last4 = card["last4Digits"]

        logger.debug("Fetching frames (misgarot) for card %s", card_uid)
        frames_response = await fetch_post(
            FRAMES_REQUEST_ENDPOINT,
            {"cardsForFrameData": [{"cardUniqueId": card_uid}]},
            headers,
            client,
        )

        frame, card_type, account_group = _resolve_card_frame(
            frames_response, card_uid
        )
        logger.debug("Card %s resolved as %s", card_uid, card_type.value)

        final_month = date.today() + relativedelta(months=future_months)
        start_month = effective_start.replace(day=1)
        months_diff = (
            (final_month.year - start_month.year) * 12
            + final_month.month
            - start_month.month
        )

        pending_data = await self._fetch_pending(card_uid, headers, client)

        logger.debug("Fetching completed transactions for card %s", card_uid)
        all_months_data: list[dict] = []
        for i in range(months_diff + 1):
            month_date = final_month - relativedelta(months=i)
            month_data = await fetch_post(
                TRANSACTIONS_REQUEST_ENDPOINT,
                {
                    "cardUniqueId": card_uid,
                    "month": str(month_date.month),
                    "year": str(month_date.year),
                },
                headers,
                client,
            )

            if month_data.get("statusCode") != 1:
                raise Exception(
                    f"Failed to fetch transactions for card {last4}. "
                    f"Message: {month_data.get('title', '')}"
                )

            all_months_data.append(month_data)

        transactions = _convert_parsed_data_to_transactions(
            all_months_data, pending_data
        )

        # Months are fetched whole, so charges are kept from the first one's
        # first day: a charge can post after a scrape that covered its date.
        txns = filter_old_transactions(
            transactions,
            start_month,
            self.options.combine_installments,
        )

        # Card-level debit wins; fall back to the account-level total.
        next_debit = frame.get("nextTotalDebit") if frame else None
        if next_debit is None:
            next_debit = account_group.get("nextTotalDebitForAccount")
        balance_date = frame.get("nextDebitDate") if frame else None
        if balance_date is None:
            balance_date = account_group.get("nextTotalDebitDateForAccount")

        return AccountResult(
            account_number=last4,
            transactions=txns,
            balance=-next_debit if next_debit is not None else None,
            balance_date=balance_date,
            card_type=card_type,
            card_frame=account_group.get("frameLimitForCardAmount"),
        )

    async def fetch_data(self) -> list[AccountResult]:
        """Fetch credit card transaction data from Visa Cal API.

        Returns
        -------
        list[AccountResult]
            Accounts with their transactions and balances.
        """
        default_start = (
            date.today() - relativedelta(months=18) + relativedelta(days=1)
        )
        start_date = self.options.start_date or default_start
        effective_start = max(default_start, start_date)

        cards = await self._get_cards()
        authorization = await self._get_authorization_header()

        future_months = self.options.future_months_to_scrape or 1

        headers = {
            "Authorization": authorization,
            "X-Site-Id": X_SITE_ID,
            "Content-Type": "application/json",
            **API_HEADERS,
        }

        async with httpx.AsyncClient(timeout=API_TIMEOUT_SECONDS) as client:
            return [
                await self._fetch_card_data(
                    card, effective_start, future_months, headers, client
                )
                for card in cards
            ]
