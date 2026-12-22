import logging
import re
from datetime import date, datetime

from scraper.utils.dates import utc_to_israel_date_str
from typing import Optional
from urllib.parse import urlencode

from dateutil.relativedelta import relativedelta

from scraper.base import BrowserScraper, LoginOptions
from scraper.exceptions import CredentialsError
from scraper.models.account import AccountResult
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
    fetch_get_with_retry,
    fetch_get_within_page,
    fill_input,
    filter_old_transactions,
    fix_installments,
    get_all_months,
    sleep,
    sort_transactions_by_date,
    to_amount,
    wait_for_redirect,
    wait_until,
    wait_until_element_found,
)

logger = logging.getLogger(__name__)

BASE_API_ACTIONS_URL = "https://onlinelcapi.max.co.il"
BASE_WELCOME_URL = "https://www.max.co.il"
HOME_PAGE_DATA_URL = f"{BASE_WELCOME_URL}/api/registered/getHomePageData"

LOGIN_URL = f"{BASE_WELCOME_URL}/login"
PASSWORD_EXPIRED_URL = f"{BASE_WELCOME_URL}/renew-password"
SUCCESS_URL = f"{BASE_WELCOME_URL}/homepage/personal"

INVALID_DETAILS_SELECTOR = "#popupWrongDetails"
LOGIN_ERROR_SELECTOR = "#popupCardHoldersLoginError"
LOGIN_SUBMIT_SELECTOR = "app-user-login-form .general-button.send-me-code"
# After repeated failed logins Max answers the password form with login code 17
# and reveals this extra ID-number input; the form must be resubmitted with it.
ID_INPUT_SELECTOR = '#idInput input[formcontrolname="id"]'
# Max reports some failures by swapping the whole form for an error screen
# (account locked, dormant account, technical error) and others as an inline
# message under the fields — neither is a popup, so both must end the wait or
# the login just times out with nothing to show for it.
ERROR_SCREEN_SELECTOR = "app-error-screen"
INLINE_ERROR_SELECTOR = "app-user-login-form .error-msg"
# Words Max's lock screen uses ("your details have been locked"/"blocked"),
# which separate a lockout from the other error screens.
BLOCKED_TEXT_MARKERS = ("ננעל", "נעול", "נחסם", "חסימה")

SHEKEL_CURRENCY = "ILS"
DOLLAR_CURRENCY = "USD"
EURO_CURRENCY = "EUR"

# Plan names for transaction type classification
NORMAL_PLAN_NAMES = {
    "רגילה",
    "חיוב עסקות מיידי",
    "אינטרנט/חו\"ל",
    "חיוב חודשי",
    "דחוי חודש",
    "דחוי לחיוב החודשי",
    "תשלום חודשי",
    "מימון לרכישה עתידית",
    "דחוי חודש תשלומים",
    "עסקת 30 פלוס",
    "דחוי חודשיים",
    "דחוי 2 ח' תשלומים",
    "חודשי + ריבית",
    "סל מצטבר",
    "פריסת העסקה הדחויה",
    "כרטיס חליפי",
    "פרעון מוקדם",
    "דמי כרטיס",
    "חיוב ארנק מטח",
    "חלוקת חיוב חודשי",
}

INSTALLMENTS_PLAN_NAMES = {
    "תשלומים",
    "קרדיט",
    "קרדיט-מחוץ למסגרת",
}

# In-memory category cache
_categories: dict[int, str] = {}


def _get_transactions_url(month_date: date) -> str:
    """Build the transactions API URL for a given month.

    Parameters
    ----------
    month_date : date
        The first day of the month to fetch.

    Returns
    -------
    str
        The full URL with query parameters.
    """
    month = month_date.month
    year = month_date.year
    date_str = f"{year}-{month}-01"

    filter_data = (
        f'{{"userIndex":-1,"cardIndex":-1,"monthView":true,'
        f'"date":"{date_str}",'
        f'"dates":{{"startDate":"0","endDate":"0"}},'
        f'"bankAccount":{{"bankAccountIndex":-1,"cards":null}}}}'
    )

    base = f"{BASE_API_ACTIONS_URL}/api/registered/transactionDetails/getTransactionsAndGraphs"
    params = urlencode({
        "filterData": filter_data,
        "firstCallCardIndex": "-1",
    })
    return f"{base}?{params}"


async def _load_categories(page) -> None:
    """Load transaction categories from the Max API."""
    logger.debug("Loading categories")
    res = await fetch_get_within_page(
        page,
        f"{BASE_API_ACTIONS_URL}/api/contents/getCategories",
        ignore_errors=True,
    )
    if res and isinstance(res.get("result"), list):
        logger.debug("%d categories loaded", len(res["result"]))
        for item in res["result"]:
            _categories[item["id"]] = item["name"]


async def _load_home_page_data(page) -> dict[str, dict]:
    """Fetch the home-page card summary, keyed by the card's last 4 digits.

    Parameters
    ----------
    page : Page
        The Playwright browser page.

    Returns
    -------
    dict[str, dict]
        Raw card summary dicts keyed by ``Last4Digits``. Empty when the
        endpoint is unavailable.
    """
    logger.debug("Loading home page data for card balances")
    res = await fetch_get_within_page(page, HOME_PAGE_DATA_URL, ignore_errors=True)
    cards = ((res or {}).get("Result") or {}).get("UserCards") or {}
    return {card["Last4Digits"]: card for card in cards.get("Cards") or []}


def _get_card_balance(card: dict) -> Optional[float]:
    """Derive the card's outstanding balance from its credit limit.

    Max exposes the limit and the remaining headroom rather than the balance
    itself, so the amount already spent is their difference. Returned negative
    to match the project convention (negative = money owed / spent).

    Parameters
    ----------
    card : dict
        A card entry from the home-page data.

    Returns
    -------
    Optional[float]
        The balance, or None when either component is missing.
    """
    credit_limit = card.get("CreditLimit")
    open_to_buy = card.get("OpenToBuy")
    if credit_limit is None or open_to_buy is None:
        return None
    return round(-(credit_limit - open_to_buy), 2)


def _get_card_balance_date(card: dict) -> Optional[str]:
    """Return the date the shekel cycle summary was computed for.

    Parameters
    ----------
    card : dict
        A card entry from the home-page data.

    Returns
    -------
    Optional[str]
        The cycle date, or None when the card has no shekel cycle entry.
    """
    for entry in card.get("CycleSummary") or []:
        if "₪" in (entry.get("CurrencySymbol") or ""):
            return entry.get("Date")
    return None


def _get_transaction_type(plan_name: str, plan_type_id: int) -> TransactionType:
    """Determine transaction type from the plan name and type ID.

    Parameters
    ----------
    plan_name : str
        The Hebrew plan name from the API response.
    plan_type_id : int
        The numeric plan type identifier.

    Returns
    -------
    TransactionType
        NORMAL or INSTALLMENTS. An unrecognized plan degrades to NORMAL.

    Notes
    -----
    This is called from inside the per-row mapping loop, so it must never
    raise: a single new Max plan name used to abort the whole scrape for
    every card and every month. An unknown plan is logged (so the name can
    be added to the maps) and treated as NORMAL — the amounts and dates are
    unaffected, only the installment classification is a best guess.
    """
    cleaned = plan_name.replace("\t", " ").strip()

    if cleaned in NORMAL_PLAN_NAMES:
        return TransactionType.NORMAL
    if cleaned in INSTALLMENTS_PLAN_NAMES:
        return TransactionType.INSTALLMENTS

    # Fallback to plan type ID
    if plan_type_id in (2, 3):
        return TransactionType.INSTALLMENTS
    if plan_type_id == 5:
        return TransactionType.NORMAL

    logger.warning(
        "Max: unknown transaction plan %r (planTypeId=%r); "
        "defaulting to NORMAL. Add it to NORMAL_PLAN_NAMES or "
        "INSTALLMENTS_PLAN_NAMES.",
        cleaned,
        plan_type_id,
    )
    return TransactionType.NORMAL


def _get_installments_info(comments: str) -> Optional[InstallmentInfo]:
    """Parse installment info from comment string.

    Parameters
    ----------
    comments : str
        The transaction comments field.

    Returns
    -------
    Optional[InstallmentInfo]
        Parsed installment info, or None if not applicable.
    """
    if not comments:
        return None
    matches = re.findall(r"\d+", comments)
    if len(matches) < 2:
        return None
    return InstallmentInfo(
        number=int(matches[0]),
        total=int(matches[1]),
    )


def _get_charged_currency(currency_id: Optional[int]) -> Optional[str]:
    """Map numeric currency ID to ISO currency code.

    Parameters
    ----------
    currency_id : Optional[int]
        The numeric currency identifier from the API.

    Returns
    -------
    Optional[str]
        ISO currency code, or None if unknown.
    """
    currency_map = {
        376: SHEKEL_CURRENCY,
        840: DOLLAR_CURRENCY,
        978: EURO_CURRENCY,
    }
    return currency_map.get(currency_id)


def _get_memo(
    comments: str,
    funds_transfer_receiver: Optional[str] = None,
    funds_transfer_comment: Optional[str] = None,
) -> Optional[str]:
    """Build memo string from transaction fields.

    Parameters
    ----------
    comments : str
        The base comments string.
    funds_transfer_receiver : Optional[str]
        The funds transfer receiver/transfer field.
    funds_transfer_comment : Optional[str]
        The funds transfer comment field.

    Returns
    -------
    Optional[str]
        Composed memo string.
    """
    if funds_transfer_receiver:
        memo = f"{comments} {funds_transfer_receiver}" if comments else funds_transfer_receiver
        return f"{memo}: {funds_transfer_comment}" if funds_transfer_comment else memo
    return comments or None


def _map_transaction(raw: dict) -> Transaction:
    """Convert a raw Max API transaction to a Transaction model.

    Parameters
    ----------
    raw : dict
        Raw transaction dictionary from the API response.

    Returns
    -------
    Transaction
        Mapped transaction object.
    """
    is_pending = raw.get("paymentDate") is None
    purchase_date_str = raw.get("purchaseDate", "")
    payment_date_str = raw.get("paymentDate") if not is_pending else purchase_date_str

    # Parse dates - Max returns ISO date strings in UTC
    try:
        txn_date_str = utc_to_israel_date_str(purchase_date_str)
    except (ValueError, AttributeError):
        txn_date_str = datetime.now().strftime("%Y-%m-%d")

    try:
        processed_date_str = utc_to_israel_date_str(payment_date_str)
    except (ValueError, AttributeError):
        processed_date_str = txn_date_str

    status = TransactionStatus.PENDING if is_pending else TransactionStatus.COMPLETED

    installments = _get_installments_info(raw.get("comments", ""))

    # Build identifier from ARN + installment number
    arn = None
    deal_data = raw.get("dealData")
    if deal_data and isinstance(deal_data, dict):
        arn = deal_data.get("arn")
    if installments and arn:
        identifier = f"{arn}_{installments.number}"
    else:
        identifier = arn

    return Transaction(
        type=_get_transaction_type(
            raw.get("planName", ""),
            raw.get("planTypeId", 0),
        ),
        date=txn_date_str,
        processed_date=processed_date_str,
        original_amount=-to_amount(raw.get("originalAmount")),
        original_currency=raw.get("originalCurrency", SHEKEL_CURRENCY),
        charged_amount=-to_amount(raw.get("actualPaymentAmount")),
        charged_currency=_get_charged_currency(raw.get("paymentCurrency")),
        description=raw.get("merchantName", "").strip(),
        memo=_get_memo(
            raw.get("comments", ""),
            raw.get("fundsTransferReceiverOrTransfer"),
            raw.get("fundsTransferComment"),
        ),
        category=_categories.get(raw.get("categoryId")),
        installments=installments,
        identifier=identifier,
        status=status,
    )


async def _fetch_transactions_for_month(
    page, month_date: date
) -> dict[str, list[Transaction]]:
    """Fetch and parse transactions for a single month.

    Parameters
    ----------
    page : Page
        The Playwright browser page.
    month_date : date
        The first day of the month to fetch.

    Returns
    -------
    dict[str, list[Transaction]]
        Transactions grouped by card number.
    """
    url = _get_transactions_url(month_date)
    data = await fetch_get_with_retry(page, url)

    transactions_by_account: dict[str, list[Transaction]] = {}

    if not data.get("result"):
        return transactions_by_account

    raw_transactions = data["result"].get("transactions", [])
    for raw_txn in raw_transactions:
        # Filter out non-transactions without a plan name (e.g. summary rows)
        if not raw_txn.get("planName"):
            continue

        card_number = raw_txn.get("shortCardNumber", "unknown")
        if card_number not in transactions_by_account:
            transactions_by_account[card_number] = []

        mapped = _map_transaction(raw_txn)
        transactions_by_account[card_number].append(mapped)

    return transactions_by_account


def _prepare_transactions(
    txns: list[Transaction],
    start_date: date,
    combine_installments: bool,
    enable_filter_by_date: bool,
) -> list[Transaction]:
    """Apply installment fixes, sorting, and date filtering.

    Parameters
    ----------
    txns : list[Transaction]
        Raw transaction list.
    start_date : date
        Earliest date to keep.
    combine_installments : bool
        Whether to combine installment transactions.
    enable_filter_by_date : bool
        Whether to filter out old transactions.

    Returns
    -------
    list[Transaction]
        Processed transaction list.
    """
    result = list(txns)
    if not combine_installments:
        result = fix_installments(result)
    result = sort_transactions_by_date(result)
    if enable_filter_by_date:
        result = filter_old_transactions(result, start_date, combine_installments)
    return result


class MaxScraper(BrowserScraper):
    """Scraper for Max (formerly Leumi Card) credit card transactions.

    Uses the Max online API to fetch transaction data month by month
    after authenticating via the browser login flow.
    """

    def get_login_options(self, credentials: dict) -> LoginOptions:
        """Return Max-specific login configuration.

        Parameters
        ----------
        credentials : dict
            Must contain 'username' and 'password' keys. An optional 'id'
            (ID/passport number) answers Max's ID challenge when it appears.

        Returns
        -------
        LoginOptions
            Configuration for the Max login flow.
        """
        page = self.page

        async def check_readiness():
            await wait_until_element_found(
                page,
                ".personal-area > a.go-to-personal-area",
                only_visible=True,
            )

        async def pre_action():
            if await element_present_on_page(page, "#closePopup"):
                await click_button(page, "#closePopup")
            await click_button(page, ".personal-area > a.go-to-personal-area")
            if await element_present_on_page(page, ".login-link#private"):
                await click_button(page, ".login-link#private")
            # The password-login tab sometimes renders late; retry once.
            try:
                await wait_until_element_found(
                    page, "#login-password-link", only_visible=True, timeout=10000
                )
            except Exception:
                await sleep(1.0)
                await wait_until_element_found(
                    page, "#login-password-link", only_visible=True, timeout=10000
                )
            await click_button(page, "#login-password-link")
            await wait_until_element_found(
                page,
                "#login-password.tab-pane.active app-user-login-form",
                only_visible=True,
            )
            return None

        async def post_action():
            await _complete_login(page, credentials.get("id"))

        return LoginOptions(
            login_url=LOGIN_URL,
            fields=[
                {"selector": "#user-name", "value": credentials["username"]},
                {"selector": "#password", "value": credentials["password"]},
            ],
            submit_button_selector=LOGIN_SUBMIT_SELECTOR,
            possible_results=_get_possible_login_results(page),
            check_readiness=check_readiness,
            pre_action=pre_action,
            post_action=post_action,
            wait_until="domcontentloaded",
        )

    async def fetch_data(self) -> list[AccountResult]:
        """Fetch transaction data from Max API.

        Iterates through months from start_date to now, loading categories
        first, then fetching and merging transactions per card.

        Returns
        -------
        list[AccountResult]
            Accounts with their transactions.
        """
        future_months = self.options.future_months_to_scrape
        start_date = self.options.start_date
        start_limit = date.today() - relativedelta(years=4)
        effective_start = max(start_limit, start_date)
        all_months = get_all_months(effective_start, future_months)

        await _load_categories(self.page)
        home_page_cards = await _load_home_page_data(self.page)

        # Seeded with every card the login holds, so one without charges in
        # the window is still a scraped card rather than a missing one.
        all_results: dict[str, list[Transaction]] = {
            card_number: [] for card_number in home_page_cards
        }
        for month_date in all_months:
            result = await _fetch_transactions_for_month(self.page, month_date)
            for account_number, txns in result.items():
                if account_number not in all_results:
                    all_results[account_number] = []
                all_results[account_number].extend(txns)

        # Prepare transactions for each account. Months are fetched whole, so
        # charges are kept from the first one's first day: a charge can post
        # after a scrape that already covered its purchase date.
        accounts = []
        for account_number, txns in all_results.items():
            prepared = _prepare_transactions(
                txns,
                effective_start.replace(day=1),
                self.options.combine_installments,
                True,
            )
            card = home_page_cards.get(account_number)
            accounts.append(
                AccountResult(
                    account_number=account_number,
                    transactions=prepared,
                    balance=_get_card_balance(card) if card else None,
                    balance_date=_get_card_balance_date(card) if card else None,
                    card_frame=card.get("CreditLimit") if card else None,
                )
            )

        return accounts


async def _complete_login(page, user_id: Optional[str]) -> None:
    """Wait for the login outcome, answering Max's ID challenge if it appears.

    Parameters
    ----------
    page : Page
        The Playwright browser page.
    user_id : str or None
        The account holder's ID/passport number, if one is stored.

    Raises
    ------
    CredentialsError
        If Max asks for the ID number and none is stored.
    """
    stale_error = await _element_text(page, INLINE_ERROR_SELECTOR)
    if not await _await_login_outcome(page, True, stale_error):
        return
    user_id = (user_id or "").strip()
    if not user_id:
        raise CredentialsError(
            "Max is asking for your ID number after repeated failed logins. "
            "Add the ID number to this Max account's credentials and try again."
        )
    logger.info("Max requested an ID number; resubmitting the login form with it")
    # The ID request is itself rendered as an inline error, so the resubmit must
    # wait for a *different* message — otherwise it returns on the stale one.
    stale_error = await _element_text(page, INLINE_ERROR_SELECTOR)
    await fill_input(page, ID_INPUT_SELECTOR, user_id)
    await click_button(page, LOGIN_SUBMIT_SELECTOR)
    await _await_login_outcome(page, False, stale_error)


async def _await_login_outcome(
    page, watch_id_prompt: bool, stale_inline_error: str = ""
) -> bool:
    """Wait for a redirect, a login failure, or the ID challenge.

    Parameters
    ----------
    page : Page
        The Playwright browser page.
    watch_id_prompt : bool
        Whether the ID-number input appearing counts as an outcome.
    stale_inline_error : str
        Inline error text already on screen, which must not count as the
        outcome of this attempt.

    Returns
    -------
    bool
        True if Max is asking for the ID number, False otherwise.
    """
    import asyncio

    tasks = [
        asyncio.create_task(
            wait_for_redirect(
                page,
                timeout=20.0,
                ignore_list=[BASE_WELCOME_URL, f"{BASE_WELCOME_URL}/"],
            )
        ),
    ]
    tasks += [
        asyncio.create_task(
            wait_until_element_found(page, selector, only_visible=True)
        )
        for selector in (
            INVALID_DETAILS_SELECTOR,
            LOGIN_ERROR_SELECTOR,
            ERROR_SCREEN_SELECTOR,
        )
    ]
    tasks.append(
        asyncio.create_task(_wait_for_new_inline_error(page, stale_inline_error))
    )
    if watch_id_prompt:
        tasks.append(
            asyncio.create_task(
                wait_until_element_found(page, ID_INPUT_SELECTOR, only_visible=True)
            )
        )

    done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    for task in pending:
        task.cancel()
    # Re-raise if the completed task had an exception (besides cancellation)
    for task in done:
        exc = task.exception()
        if exc is not None:
            raise exc
    # The ID request arrives as an inline error *and* an input, so whichever
    # watcher won the race, an input on screen means Max wants the ID.
    return watch_id_prompt and await _element_visible(page, ID_INPUT_SELECTOR)


def _get_possible_login_results(page) -> dict[LoginResult, list]:
    """Build the possible login results map for Max.

    Parameters
    ----------
    page : Page
        The Playwright browser page.

    Returns
    -------
    dict[LoginResult, list]
        Mapping of login results to their detection checks.
    """

    async def is_invalid_password(**kwargs):
        return await element_present_on_page(page, INVALID_DETAILS_SELECTOR)

    async def is_unknown_error(**kwargs):
        return await element_present_on_page(
            page, LOGIN_ERROR_SELECTOR
        ) or await element_present_on_page(page, ERROR_SCREEN_SELECTOR)

    async def is_account_blocked(**kwargs):
        text = await _element_text(page, ERROR_SCREEN_SELECTOR)
        return any(marker in text for marker in BLOCKED_TEXT_MARKERS)

    async def is_wrong_details(**kwargs):
        return await element_present_on_page(page, INLINE_ERROR_SELECTOR)

    return {
        LoginResult.SUCCESS: [SUCCESS_URL],
        LoginResult.CHANGE_PASSWORD: [PASSWORD_EXPIRED_URL],
        LoginResult.ACCOUNT_BLOCKED: [is_account_blocked],
        LoginResult.INVALID_PASSWORD: [is_invalid_password, is_wrong_details],
        LoginResult.UNKNOWN_ERROR: [is_unknown_error],
    }


async def _wait_for_new_inline_error(page, stale_inline_error: str) -> None:
    """Wait for an inline login error other than the one already displayed.

    Parameters
    ----------
    page : Page
        The Playwright browser page.
    stale_inline_error : str
        Inline error text left over from an earlier attempt.

    Raises
    ------
    TimeoutError
        If no new inline error appears in time.
    """

    async def has_new_error() -> bool:
        text = (await _element_text(page, INLINE_ERROR_SELECTOR)).strip()
        return bool(text) and text != stale_inline_error.strip()

    await wait_until(has_new_error, "waiting for an inline login error", 25.0, 0.5)


async def _element_visible(page, selector: str) -> bool:
    """Return whether an element is present and visible.

    Parameters
    ----------
    page : Page
        The Playwright browser page.
    selector : str
        CSS selector for the element to test.

    Returns
    -------
    bool
        True when the element exists and is visible.
    """
    try:
        element = await page.query_selector(selector)
        return bool(element) and await element.is_visible()
    except Exception as exc:
        logger.debug("Could not test visibility of %s: %s", selector, exc)
        return False


async def _element_text(page, selector: str) -> str:
    """Return an element's text, or an empty string when it is absent.

    Parameters
    ----------
    page : Page
        The Playwright browser page.
    selector : str
        CSS selector for the element to read.

    Returns
    -------
    str
        The element's text content, empty if it is not on the page.
    """
    try:
        element = await page.query_selector(selector)
        return (await element.inner_text()) if element else ""
    except Exception as exc:
        logger.debug("Could not read text of %s: %s", selector, exc)
        return ""
