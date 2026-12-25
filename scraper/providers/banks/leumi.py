from __future__ import annotations

import asyncio
import json
import logging
import re
from datetime import date, timedelta

from playwright.async_api import TimeoutError as PlaywrightTimeoutError

from scraper.base import BrowserScraper, LoginOptions
from scraper.exceptions import ScraperError
from scraper.models.account import AccountResult
from scraper.models.result import LoginResult
from scraper.models.transaction import Transaction, TransactionStatus, TransactionType
from scraper.utils import (
    click_button,
    fetch_get_within_page,
    fill_input,
    page_eval_all,
    sleep,
    to_amount,
    wait_for_first,
    wait_until_element_found,
)
from scraper.utils.dates import utc_to_israel_date_str

logger = logging.getLogger(__name__)

BASE_URL = "https://hb2.bankleumi.co.il"
LOGIN_URL = "https://www.leumi.co.il/he"
TRANSACTIONS_URL = (
    f"{BASE_URL}/eBanking/SO/SPA.aspx#/ts/BusinessAccountTrx?WidgetPar=1"
)
FILTERED_TRANSACTIONS_URL = (
    f"{BASE_URL}/ChannelWCF/Broker.svc/ProcessRequest"
    "?moduleName=UC_SO_27_GetBusinessAccountTrx"
)
LOGON_URL = f"{BASE_URL}/authenticate/logon"
SAVINGS_URL = (
    f"{BASE_URL}/uiapiproxy/v1/digital-retails/mobile/accounts/1/Deposits"
    "?operationList=true"
)

ACCOUNT_BLOCKED_MSG = "\u05d4\u05de\u05e0\u05d5\u05d9 \u05d7\u05e1\u05d5\u05dd"
INVALID_PASSWORD_MSG = (
    "\u05d0\u05d7\u05d3 \u05d0\u05d5 \u05d9\u05d5\u05ea\u05e8 "
    "\u05de\u05e4\u05e8\u05d8\u05d9 \u05d4\u05d4\u05d6\u05d3\u05d4\u05d5\u05ea "
    "\u05e9\u05de\u05e1\u05e8\u05ea \u05e9\u05d2\u05d5\u05d9\u05d9\u05dd. "
    "\u05e0\u05d9\u05ea\u05df \u05dc\u05e0\u05e1\u05d5\u05ea \u05e9\u05d5\u05d1"
)

SHEKEL_CURRENCY = "ILS"

# Leumi redesigned its forced-password-change flow (upstream 2026-05-31,
# commit ddec311). The old URL/`form[action="/changepassword"]` markers no
# longer match; the modal is now detected by the new-password input field.
CHANGE_PASSWORD_MODAL_SELECTOR = 'form input[name="newPwd"]'

# What a transactions reply holds. An account with no activity still sends
# these, its lists null or empty.
_PENDING_KEY = "TodayTransactionsItems"
_COMPLETED_KEY = "HistoryTransactionsItems"
_BALANCE_KEY = "BalanceDisplay"

_ACCOUNT_ENTRY_TIMEOUT_MS = 10000


def _remove_special_characters(s: str) -> str:
    """Remove non-numeric characters except dash and slash."""
    return re.sub(r"[^0-9/\-]", "", s)


def _parse_date(date_utc: str | None) -> str | None:
    """Convert a Leumi ``DateUTC`` value to an Israel-local date.

    Parameters
    ----------
    date_utc : str | None
        The raw value: an ISO timestamp in UTC.

    Returns
    -------
    str | None
        The date as YYYY-MM-DD, or None when it is missing, unreadable or
        .NET's ``0001-01-01`` "no date".
    """
    if not date_utc:
        return None
    try:
        date_iso = utc_to_israel_date_str(date_utc)
    except (ValueError, TypeError, AttributeError, OverflowError, OSError):
        return None
    return None if date_iso.startswith("0001-") else date_iso


def _parse_transactions_reply(reply: object) -> dict:
    """Unwrap the filter request's reply, refusing one that holds no account.

    Parameters
    ----------
    reply : object
        Decoded JSON body of the filter request.

    Returns
    -------
    dict
        The transactions payload, which the reply carries as text in
        ``jsonResp``.

    Raises
    ------
    ScraperError
        If the reply is an error body rather than a transactions payload. Read
        as an account with no activity it would pass for a successful scrape,
        and the days it covers would never be asked for again.
    """
    raw = reply.get("jsonResp") if isinstance(reply, dict) else None
    if not raw:
        raise ScraperError(
            f"Leumi's transactions reply has no jsonResp (got {_shape(reply)})"
        )
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError) as exc:
        raise ScraperError("Leumi's transactions reply is not valid JSON") from exc
    if not isinstance(parsed, dict) or parsed.keys().isdisjoint(
        (_PENDING_KEY, _COMPLETED_KEY, _BALANCE_KEY)
    ):
        raise ScraperError(
            "Leumi's transactions reply holds neither transactions nor a "
            f"balance (got {_shape(parsed)})"
        )
    return parsed


def _shape(value: object) -> str:
    """Describe a reply by its field names, never its values."""
    if isinstance(value, dict):
        return f"fields {sorted(value)}"
    return type(value).__name__


def _extract_transactions_from_page(
    transactions: list[dict] | None,
    status: TransactionStatus,
) -> list[Transaction]:
    """Convert raw Leumi transaction dicts to Transaction objects.

    Parameters
    ----------
    transactions : list[dict] | None
        Raw transaction data from the Leumi response.
    status : TransactionStatus
        Status to assign to each transaction.

    Returns
    -------
    list[Transaction]
        Parsed transaction objects. A row whose date is missing or unreadable
        is logged and dropped, as in the other bank scrapers.

    Raises
    ------
    ScraperError
        If there are completed rows and not one has a readable date: the
        format changed, and an empty result would hide it.
    """
    if not transactions:
        return []

    results: list[Transaction] = []
    for raw in transactions:
        date_iso = _parse_date(raw.get("DateUTC"))
        if date_iso is None:
            logger.warning(
                "Leumi: dropping %s transaction with unparseable DateUTC %r",
                status.value,
                raw.get("DateUTC"),
            )
            continue

        amount = to_amount(raw.get("Amount"))
        results.append(
            Transaction(
                type=TransactionType.NORMAL,
                status=status,
                date=date_iso,
                processed_date=date_iso,
                original_amount=amount,
                original_currency=SHEKEL_CURRENCY,
                charged_amount=amount,
                description=raw.get("Description", ""),
                identifier=raw.get("ReferenceNumberLong"),
                memo=raw.get("AdditionalData") or None,
            )
        )
    if not results and status == TransactionStatus.COMPLETED:
        raise ScraperError(
            f"Leumi returned {len(transactions)} completed transactions, "
            "none with a readable date"
        )
    return results


async def _navigate_to_login(page) -> None:
    """Navigate to the login form.

    Leumi's marketing homepage no longer reliably exposes the ``.enter_account``
    link the old flow scraped the href from (upstream 2026-07-22, commit
    de14046), so go straight to the logon page.

    Parameters
    ----------
    page : Page
        Playwright page instance.
    """
    logger.debug("Navigating directly to login page: %s", LOGON_URL)
    await page.goto(LOGON_URL)
    await page.wait_for_load_state("networkidle")
    await asyncio.gather(
        wait_until_element_found(
            page, 'input[placeholder="\u05e9\u05dd \u05de\u05e9\u05ea\u05de\u05e9"]', only_visible=True
        ),
        wait_until_element_found(
            page, 'input[placeholder="\u05e1\u05d9\u05e1\u05de\u05d4"]', only_visible=True
        ),
        wait_until_element_found(
            page, 'button[type="submit"]', only_visible=True
        ),
    )


async def _wait_for_post_login(page) -> None:
    """Wait for post-login indicators to appear.

    Parameters
    ----------
    page : Page
        Playwright page instance.
    """
    await wait_for_first(
        wait_until_element_found(
            page,
            'a[title="\u05d3\u05dc\u05d2 \u05dc\u05d7\u05e9\u05d1\u05d5\u05df"]',
            only_visible=True,
            timeout=60000,
        ),
        wait_until_element_found(
            page, "div.main-content", only_visible=False, timeout=60000
        ),
        wait_until_element_found(
            page, CHANGE_PASSWORD_MODAL_SELECTOR, only_visible=True, timeout=60000
        ),
    )


def _get_possible_login_results(page) -> dict[LoginResult, list]:
    """Build login result detection rules for Leumi.

    Parameters
    ----------
    page : Page
        Playwright page instance.

    Returns
    -------
    dict[LoginResult, list]
        Mapping of login results to URL patterns or callables.
    """

    async def is_invalid_password(**kwargs):
        error_message = await page_eval_all(
            kwargs.get("page", page),
            "svg#Capa_1",
            "elements => { const p = elements[0]?.parentElement; return p?.children[1]?.innerText || ''; }",
        )
        return bool(error_message and error_message.startswith(INVALID_PASSWORD_MSG))

    async def is_account_blocked(**kwargs):
        error_message = await page_eval_all(
            kwargs.get("page", page),
            ".errHeader",
            "elements => { return elements[0]?.innerText || ''; }",
        )
        return bool(error_message and error_message.startswith(ACCOUNT_BLOCKED_MSG))

    async def is_change_password(**kwargs):
        target = kwargs.get("page", page)
        return bool(await target.query_selector(CHANGE_PASSWORD_MODAL_SELECTOR))

    return {
        LoginResult.SUCCESS: [re.compile(r"ebanking/SO/SPA\.aspx", re.IGNORECASE)],
        LoginResult.INVALID_PASSWORD: [is_invalid_password],
        LoginResult.ACCOUNT_BLOCKED: [is_account_blocked],
        LoginResult.CHANGE_PASSWORD: [is_change_password],
    }


async def _fetch_transactions_for_account(
    page,
    start_date: date,
    account_id: str,
) -> AccountResult:
    """Fetch transactions for a single Leumi account.

    Parameters
    ----------
    page : Page
        Playwright page instance.
    start_date : date
        Earliest transaction date to fetch.
    account_id : str
        The account identifier from the accounts dropdown.

    Returns
    -------
    AccountResult
        Account data with transactions and balance.
    """
    # Wait for the page to settle (account number may change at runtime)
    await sleep(4.0)

    await wait_until_element_found(
        page, 'button[title="\u05d7\u05d9\u05e4\u05d5\u05e9 \u05de\u05ea\u05e7\u05d3\u05dd"]', only_visible=True
    )
    await click_button(page, 'button[title="\u05d7\u05d9\u05e4\u05d5\u05e9 \u05de\u05ea\u05e7\u05d3\u05dd"]')
    await wait_until_element_found(page, "bll-radio-button", only_visible=True)
    await click_button(page, "bll-radio-button:not([checked])")

    await wait_until_element_found(
        page, 'input[formcontrolname="txtInputFrom"]', only_visible=True
    )

    # Format date as DD.MM.YY
    date_str = start_date.strftime("%d.%m.%y")
    await fill_input(page, 'input[formcontrolname="txtInputFrom"]', date_str)

    # Blur from-date input before clicking filter
    await page.focus("button[aria-label='\u05e1\u05e0\u05df']")
    await click_button(page, "button[aria-label='\u05e1\u05e0\u05df']")

    # Wait for the filtered transactions response
    response = await page.wait_for_event(
        "response",
        predicate=lambda r: (
            r.url == FILTERED_TRANSACTIONS_URL and r.request.method == "POST"
        ),
    )
    parsed = _parse_transactions_reply(await response.json())

    account_number = _remove_special_characters(account_id.replace("/", "_"))

    pending_transactions = parsed.get(_PENDING_KEY)
    completed_transactions = parsed.get(_COMPLETED_KEY)
    balance_str = parsed.get(_BALANCE_KEY)
    balance = float(balance_str) if balance_str else None

    pending_txns = _extract_transactions_from_page(
        pending_transactions, TransactionStatus.PENDING
    )
    completed_txns = _extract_transactions_from_page(
        completed_transactions, TransactionStatus.COMPLETED
    )

    return AccountResult(
        account_number=account_number,
        transactions=[*pending_txns, *completed_txns],
        balance=balance,
    )


async def _select_account(page, account_id: str) -> None:
    """Pick one of several accounts in the account picker.

    Parameters
    ----------
    page : Page
        Playwright page instance.
    account_id : str
        The account's text, exactly as read from the picker.

    Raises
    ------
    ScraperError
        If the account is not in the picker. The page would still show the
        previously selected account, whose data would be saved as this one's.
    """
    combo = await page.query_selector_all(
        'xpath=//*[contains(@class, "number") and contains(@class, "combo-inner")]'
    )
    if combo:
        await combo[0].click()

    entry_selector = f'xpath=//span[contains(text(), "{account_id}")]'
    try:
        await wait_until_element_found(
            page, entry_selector, timeout=_ACCOUNT_ENTRY_TIMEOUT_MS
        )
    except PlaywrightTimeoutError as exc:
        raise ScraperError(
            "Leumi's account picker does not offer the account ending "
            f"{_remove_special_characters(account_id)[-4:]}"
        ) from exc

    entries = await page.query_selector_all(entry_selector)
    target = entries[0]
    # One account's text can be part of another's.
    for entry in entries:
        if (await entry.text_content() or "").strip() == account_id.strip():
            target = entry
            break
    await target.click()


async def _fetch_transactions(
    page,
    start_date: date,
) -> list[AccountResult]:
    """Fetch transactions for all accounts.

    Parameters
    ----------
    page : Page
        Playwright page instance.
    start_date : date
        Earliest transaction date to fetch.

    Returns
    -------
    list[AccountResult]
        List of account results.
    """
    accounts: list[AccountResult] = []

    # Wait for account numbers to stabilize
    await sleep(4.0)

    account_ids = await page.evaluate(
        """() => Array.from(
            document.querySelectorAll('app-masked-number-combo span.display-number-li'),
            e => e.textContent
        )"""
    )

    if not account_ids:
        raise Exception("Failed to extract or parse the account number")

    for account_id in account_ids:
        if len(account_ids) > 1:
            await _select_account(page, account_id)

        account = await _fetch_transactions_for_account(
            page,
            start_date,
            _remove_special_characters(account_id or ""),
        )
        accounts.append(account)

    return accounts


async def _fetch_savings_for_account(page, account_id: str) -> list[AccountResult]:
    """Fetch the deposit/savings accounts hanging off one current account.

    Each deposit becomes its own zero-transaction account carrying only its
    balance — Leumi's deposits endpoint exposes balances, not a transaction
    ledger.

    Parameters
    ----------
    page : Page
        Playwright page instance.
    account_id : str
        The parent current-account number.

    Returns
    -------
    list[AccountResult]
        One result per deposit; empty when the account has no savings.
    """
    try:
        savings_data = await fetch_get_within_page(page, SAVINGS_URL, ignore_errors=True)
    except Exception as exc:
        logger.debug("Error fetching savings accounts for %s: %s", account_id, exc)
        return []

    deposits = (savings_data or {}).get("depositsAndSavingsItems") or []
    if not deposits:
        logger.debug("No savings accounts found for account %s", account_id)
        return []

    logger.debug("Found %d savings deposits for %s", len(deposits), account_id)
    return [
        AccountResult(
            account_number=f"{account_id}-{deposit.get('depositId')}",
            transactions=[],
            balance=deposit.get("currentBalance"),
            savings_account=True,
        )
        for deposit in deposits
    ]


async def _fetch_savings_accounts(
    page, regular_accounts: list[AccountResult]
) -> list[AccountResult]:
    """Collect savings accounts across every current account.

    Parameters
    ----------
    page : Page
        Playwright page instance.
    regular_accounts : list[AccountResult]
        The already-scraped current accounts.

    Returns
    -------
    list[AccountResult]
        Flattened savings accounts. Failures are logged, never raised — a
        missing deposits endpoint must not fail the whole scrape.
    """
    savings: list[AccountResult] = []
    for account in regular_accounts:
        savings.extend(await _fetch_savings_for_account(page, account.account_number))
    return savings


class LeumiScraper(BrowserScraper):
    """Scraper for Bank Leumi (https://www.leumi.co.il).

    Uses DOM scraping with response interception to fetch transaction data
    from Leumi's online banking after browser-based authentication.
    """

    def get_login_options(self, credentials: dict) -> LoginOptions:
        """Return Leumi-specific login configuration.

        Parameters
        ----------
        credentials : dict
            Must contain 'username' and 'password' keys.

        Returns
        -------
        LoginOptions
            Login configuration for the generic login flow.
        """
        return LoginOptions(
            login_url=LOGIN_URL,
            fields=[
                {
                    "selector": 'input[placeholder="\u05e9\u05dd \u05de\u05e9\u05ea\u05de\u05e9"]',
                    "value": credentials["username"],
                },
                {
                    "selector": 'input[placeholder="\u05e1\u05d9\u05e1\u05de\u05d4"]',
                    "value": credentials["password"],
                },
            ],
            submit_button_selector="button[type='submit']",
            check_readiness=lambda: _navigate_to_login(self.page),
            post_action=lambda: _wait_for_post_login(self.page),
            possible_results=_get_possible_login_results(self.page),
        )

    async def fetch_data(self) -> list[AccountResult]:
        """Fetch account data and transactions from Bank Leumi.

        Returns
        -------
        list[AccountResult]
            List of accounts with their transactions and balances.
        """
        minimum_start = date.today() - timedelta(days=3 * 365 - 1)
        default_start = date.today() - timedelta(days=365 - 1)
        effective_start = max(
            minimum_start, self.options.start_date or default_start
        )

        await self.navigate_to(TRANSACTIONS_URL)

        accounts = await _fetch_transactions(self.page, effective_start)
        accounts.extend(await _fetch_savings_accounts(self.page, accounts))
        return accounts
