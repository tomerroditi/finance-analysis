from __future__ import annotations

import json
import logging
from typing import Optional
from urllib.parse import quote

from scraper.base import BrowserScraper
from scraper.base.base_scraper import describe_exception
from scraper.exceptions import ScraperError
from scraper.models.account import AccountResult
from scraper.models.result import LoginResult
from scraper.models.transaction import Transaction, TransactionStatus, TransactionType
from scraper.utils import parse_provider_date, wait_until_element_found
from scraper.utils.policy_ids import normalize_policy_id, policy_id_key

logger = logging.getLogger(__name__)

LOGIN_URL = "https://my.fnx.co.il/"
SAVINGS_URL = "https://my.fnx.co.il/savings"

# Step 1: Login form selectors. Since ~2026-08 my.fnx.co.il redirects to an
# Auth0 Universal Login page on auth.fnx.co.il whose inputs carry no ids
# (the old Angular form exposed ``#fnx-id``), so fields are located by
# placeholder. The legacy id is kept as a fallback alternative.
ID_FIELD_SELECTOR = '#fnx-id, input[placeholder="מספר ת.ז*"]'
PHONE_FIELD_SELECTOR = 'input[placeholder="טלפון נייד או כתובת מייל*"]'

# Step 2: OTP page (auth.fnx.co.il/u/mfa-sms-challenge). The page renders no
# stable ids and still shows the ID input, so the OTP field is found
# structurally: the first visible input that is not the ID/phone field.
# ``_TAG_OTP_INPUT_JS`` stamps it with this attribute so the typing helpers
# can address it with a plain selector.
OTP_FIELD_SELECTOR = "input[data-fad-otp]"
OTP_SUBMIT_SELECTOR = '#login-btn, button[type="submit"]'
_LOGIN_PLACEHOLDERS = ["מספר ת.ז*", "טלפון נייד או כתובת מייל*"]

_TAG_OTP_INPUT_JS = """
(loginPlaceholders) => {
    const visible = el => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    const candidates = Array.from(document.querySelectorAll('input'))
        .filter(i => visible(i) && !i.disabled && !i.readOnly)
        .filter(i => ['text', 'tel', 'number', 'password', ''].includes(i.type))
        .filter(i => !loginPlaceholders.includes(i.placeholder));
    const preferred = candidates.find(i =>
        i.id === 'otp' || i.autocomplete === 'one-time-code'
        || (i.placeholder || '').includes('קוד') || i.inputMode === 'numeric');
    const otp = preferred || candidates[0];
    if (!otp) return false;
    otp.setAttribute('data-fad-otp', '1');
    return true;
}
"""

_DUMP_INPUTS_JS = """
() => Array.from(document.querySelectorAll('input')).map(i => ({
    id: i.id, type: i.type, placeholder: i.placeholder, inputmode: i.inputMode,
    maxlength: i.maxLength, visible: !!(i.offsetWidth || i.offsetHeight),
}))
"""

# JS to click the send-code button (no stable CSS selector)
_CLICK_SEND_CODE_JS = """
() => {
    const btn = Array.from(document.querySelectorAll('button'))
        .find(b => b.textContent.includes('שלחו לי קוד כניסה'));
    if (btn) btn.click();
}
"""

# JS: Extract savings account list from sessionStorage
_EXTRACT_ACCOUNT_LIST_JS = """
() => {
    const appState = JSON.parse(sessionStorage.getItem('appState') || '{}');
    const savingList = appState.share?.resSavings?.savingList;
    if (!savingList) return null;
    return savingList.map(s => ({
        policyId: s.policyId || '',
        policyType: s.policyType || '',
        pensionType: s.pensionType || '',
        balance: (typeof s.sum === 'object' && s.sum !== null) ? (s.sum.value || 0) : (s.sum || 0),
        productDescription: s.productDescription || '',
        balanceDate: s.tarNehunut || '',
    }));
}
"""

# JS: Extract pension detail from sessionStorage
_EXTRACT_PENSION_DETAIL_JS = """
() => {
    const appState = JSON.parse(sessionStorage.getItem('appState') || '{}');
    const policy = appState.pensionPolicies?.pensionPolicy;
    if (!policy) return null;
    return {
        general: policy.general || {},
        investmentRoutes: policy.investmentRoutes?.routes || [],
        managementFee: policy.managementFee?.updatedMngFee || {},
        depositsYear: policy.depositsYear || {},
        covers: policy.covers?.list || [],
        accountTransactions: policy.accountTransactions?.list || [],
    };
}
"""

# JS: Extract hishtalmut detail from sessionStorage (used in Task 6)
_EXTRACT_HISHTALMUT_DETAIL_JS = """
() => {
    const appState = JSON.parse(sessionStorage.getItem('appState') || '{}');
    const policy = appState.gemelPolicies?.hishtalmut;
    if (!policy) return null;
    return {
        general: policy.general || {},
        investmentRoutes: policy.investmentRoutesTransferConcentration?.investmentRoutes?.list || [],
        managementFee: policy.managementFee?.updatedMngFee || {},
        deposits: policy.deposits?.yearlyDeposits || {},
        expectedPayments: policy.expectedPaymentsExcellence?.list || [],
    };
}
"""


def _safe_float(val) -> float:
    """Extract a float from a value that may be a dict with a 'value' key.

    Handles plain numbers, dicts like ``{value: 123, currency: "₪"}``,
    and string values with embedded ``%`` signs (e.g. ``"-1.77%"``).
    """
    if isinstance(val, dict):
        raw = val.get("value", 0)
    else:
        raw = val
    if isinstance(raw, str):
        raw = raw.replace("%", "").strip()
    try:
        return float(raw or 0)
    except (TypeError, ValueError):
        return 0.0


def _parse_date(date_str: str) -> Optional[str]:
    """Parse date from HaPhoenix format to ISO format.

    Returning the raw string on failure wrote non-ISO text straight into
    the DB date column, so an unreadable value now yields ``None`` and the
    caller drops (or blanks) the value instead.

    Parameters
    ----------
    date_str : str
        Date in DD.MM.YYYY or ISO format.

    Returns
    -------
    Optional[str]
        Date in YYYY-MM-DD format, or ``None`` when unparseable.
    """
    if date_str and "T" in date_str:
        return date_str.split("T")[0]
    parsed = parse_provider_date(date_str, "%d.%m.%Y")
    return parsed.strftime("%Y-%m-%d") if parsed else None


class HaPhoenixScraper(BrowserScraper):
    """Scraper for HaPhoenix Insurance (https://my.fnx.co.il).

    Uses browser automation with SMS-based 2FA for authentication.
    Login flow: enter ID + phone number -> receive SMS -> enter OTP code.
    Fetches pension, keren hishtalmut, and insurance data.
    """

    async def login(self) -> LoginResult:
        """Authenticate with HaPhoenix personal area.

        Two-step browser login (Auth0 Universal Login on auth.fnx.co.il):
        1. Fill ID number and phone number, request an SMS code.
        2. Fill the OTP code on the next step, submit, wait for the
           redirect back to my.fnx.co.il.

        Returns
        -------
        LoginResult
            SUCCESS on successful authentication, UNKNOWN_ERROR on failure.
        """
        try:
            # Step 1: Navigate to login page
            self._emit_progress("navigating to login page")
            await self.navigate_to(LOGIN_URL, wait_until="domcontentloaded")

            # Wait for login form to render (Angular SPA)
            self._emit_progress("waiting for login form")
            await wait_until_element_found(
                self.page, ID_FIELD_SELECTOR, only_visible=True, timeout=30000
            )

            # Human-like: move mouse around, scroll a bit before interacting
            await self._human_delay(1.0, 2.0)
            await self._human_mouse_move()
            await self._human_delay(0.3, 0.8)
            await self._human_scroll()
            await self._human_delay(0.5, 1.0)

            # Fill credentials with human-like clicking and typing
            self._emit_progress("filling login credentials")
            await self.page.click(ID_FIELD_SELECTOR)
            await self._human_delay(0.2, 0.5)
            await self._type_like_human(ID_FIELD_SELECTOR, self.credentials["id"])
            await self._human_delay(0.5, 1.2)

            await self.page.click(PHONE_FIELD_SELECTOR)
            await self._human_delay(0.2, 0.5)
            await self._type_like_human(
                PHONE_FIELD_SELECTOR, self.credentials["phoneNumber"]
            )
            await self._human_delay(0.5, 1.0)

            # Wait for submit button to become enabled, then click
            self._emit_progress("submitting credentials")
            await self._wait_for_submit_enabled()
            await self.page.evaluate(_CLICK_SEND_CODE_JS)

            # Step 2: Wait for the MFA challenge step, then locate its input.
            self._emit_progress("waiting for OTP page")
            await self.page.wait_for_url(
                lambda url: "mfa" in url or "challenge" in url or "login.fnx.co.il" in url,
                timeout=30000,
            )
            try:
                await self.page.wait_for_function(
                    _TAG_OTP_INPUT_JS, arg=_LOGIN_PLACEHOLDERS, timeout=30000
                )
            except Exception:
                inputs = await self.page.evaluate(_DUMP_INPUTS_JS)
                raise RuntimeError(
                    f"could not find the OTP input on {self.page.url}; "
                    f"inputs on page: {inputs}"
                )

            # Request OTP from user
            if self.on_otp_request is None:
                logger.error("on_otp_request callback not set")
                return self._fail_login(
                    LoginResult.UNKNOWN_ERROR,
                    "the site asked for a 2FA code but no code prompt was "
                    "available (on_otp_request callback not set)",
                )

            self._emit_progress("waiting for OTP code")
            otp_code = await self.on_otp_request()

            if otp_code == "cancel":
                return self._fail_login(
                    LoginResult.UNKNOWN_ERROR,
                    "two-factor authentication canceled by the user",
                )

            # Fill OTP with human-like typing
            self._emit_progress("submitting OTP code")
            await self._human_delay(0.5, 1.0)
            await self.page.click(OTP_FIELD_SELECTOR)
            await self._human_delay(0.2, 0.5)
            await self._type_like_human(OTP_FIELD_SELECTOR, otp_code)
            await self._human_delay(0.3, 0.8)
            submit = self.page.locator(OTP_SUBMIT_SELECTOR).first
            try:
                await submit.wait_for(state="visible", timeout=5000)
                await self.page.wait_for_function(
                    "sel => !document.querySelector(sel)?.disabled",
                    arg=OTP_SUBMIT_SELECTOR,
                    timeout=10000,
                )
                await submit.click()
            except Exception:
                # Some OTP forms auto-submit or only accept Enter.
                await self.page.keyboard.press("Enter")

            # Wait for post-login redirect back to my.fnx.co.il
            # Flow: auth.fnx.co.il/u/... (or legacy login.fnx.co.il)
            #   -> my.fnx.co.il/redirect?code=... -> my.fnx.co.il/
            self._emit_progress("waiting for login to complete")
            await self.page.wait_for_url(
                lambda url: "login.fnx.co.il" not in url
                and "auth.fnx.co.il" not in url,
                timeout=30000,
            )
            # Wait for the dashboard nav to render (confirms login succeeded)
            await wait_until_element_found(
                self.page, 'a[href="/savings"]', only_visible=True, timeout=30000
            )
            logger.info("HaPhoenix login successful: %s", self.page.url)
            return LoginResult.SUCCESS

        except Exception as e:
            logger.error("HaPhoenix login failed: %s", e)
            return self._fail_login(LoginResult.UNKNOWN_ERROR, e)

    async def _wait_for_submit_enabled(self, timeout: float = 10000) -> None:
        """Wait for the 'send code' button to drop its disabled state."""
        await self.page.wait_for_function(
            """
            () => {
                const btn = Array.from(document.querySelectorAll('button'))
                    .find(b => b.textContent.includes('שלחו לי קוד כניסה'));
                return btn && !btn.disabled
                    && btn.getAttribute('aria-disabled') !== 'true';
            }
            """,
            timeout=timeout,
        )

    async def fetch_data(self) -> list[AccountResult]:
        """Fetch pension/keren hishtalmut data from HaPhoenix.

        Discovers all accounts from the savings page, then navigates to each
        account's detail page to extract rich data (investment tracks,
        commissions, deposits, covers).

        Returns
        -------
        list[AccountResult]
            One AccountResult per policy with transactions and metadata.

        Raises
        ------
        ScraperError
            If a policy's page could not be read: a success would leave its
            balance and deposits stale with nothing said.
        """
        # Step 1: Navigate to savings page to discover accounts
        self._emit_progress("discovering accounts")
        await self.navigate_to(SAVINGS_URL, wait_until="domcontentloaded")
        await self.page.wait_for_function(
            """
            () => {
                const state = JSON.parse(sessionStorage.getItem('appState') || '{}');
                return state.share?.resSavings?.savingList?.length > 0;
            }
            """,
            timeout=30000,
        )

        account_list = await self.page.evaluate(_EXTRACT_ACCOUNT_LIST_JS)
        if not account_list:
            logger.warning("No accounts found in savingList")
            return []

        logger.info(
            "Discovered %d accounts: %s",
            len(account_list),
            [(a.get("policyId"), a.get("policyType"), a.get("productDescription")) for a in account_list],
        )

        # Step 2: Scrape each account's detail page
        results: list[AccountResult] = []
        for account_info in account_list:
            try:
                result = await self._scrape_account_detail(account_info)
                if result:
                    results.append(result)
            except Exception as e:
                logger.error(
                    "Failed to scrape account %s (type=%s, desc=%s): %s",
                    account_info.get("policyId", "unknown"),
                    account_info.get("policyType", ""),
                    account_info.get("productDescription", ""),
                    e,
                )
                name = account_info.get("productDescription") or account_info.get(
                    "policyType", ""
                )
                raise ScraperError(
                    f"the page of policy '{name}' could not be read "
                    f"({describe_exception(e)})"
                ) from e

        return results

    async def _scrape_account_detail(
        self, account_info: dict
    ) -> AccountResult | None:
        """Navigate to an account's detail page and extract data.

        Parameters
        ----------
        account_info : dict
            Account summary from savingList with policyId, policyType, etc.

        Returns
        -------
        AccountResult or None
            Account data with transactions and metadata, or None on failure.
        """
        policy_id = account_info["policyId"]
        policy_type = account_info.get("policyType", "").lower()
        product_desc = account_info.get("productDescription", "").lower()

        logger.info(
            "Account %s: policyType='%s', productDescription='%s'",
            policy_id, policy_type, product_desc,
        )

        if "pension" in policy_type or "פנסי" in policy_type or "פנסי" in product_desc:
            return await self._scrape_pension(account_info)
        elif "hishtalmut" in policy_type or "השתלמות" in policy_type or "השתלמות" in product_desc:
            return await self._scrape_hishtalmut(account_info)
        else:
            logger.warning(
                "Unsupported policy type '%s' for %s (%s), skipping",
                policy_type, policy_id, product_desc,
            )
            return None

    async def _scrape_pension(self, account_info: dict) -> AccountResult:
        """Scrape a pension account's detail page.

        Parameters
        ----------
        account_info : dict
            Account summary from savingList.

        Returns
        -------
        AccountResult
            Pension account data with deposit transactions and metadata.
        """
        # ``policyId`` is a provider display string and is NOT stable — HaPhoenix
        # reformatted the parenthesised internal ID in September 2026 without
        # any account changing. Keep the raw value for the detail URL, but
        # derive every persisted identity from the normalized form.
        raw_policy_id = account_info["policyId"]
        policy_id = normalize_policy_id(raw_policy_id)
        policy_key = policy_id_key(raw_policy_id)
        pension_type = account_info.get("pensionType", "makifa").lower()
        balance = _safe_float(account_info.get("balance", 0))
        balance_date = _parse_date(account_info.get("balanceDate", "")) or ""

        self._emit_progress(f"scraping pension {policy_id}")

        # Navigate to pension detail page
        url = f"https://my.fnx.co.il/policies/pension/{raw_policy_id}/{pension_type}/info"
        await self.navigate_to(url, wait_until="domcontentloaded")
        await self._human_delay(1.0, 2.0)

        # Wait for pension data to populate in sessionStorage
        await self.page.wait_for_function(
            """
            () => {
                const state = JSON.parse(sessionStorage.getItem('appState') || '{}');
                return !!state.pensionPolicies?.pensionPolicy?.general;
            }
            """,
            timeout=30000,
        )
        await self._human_delay(1.0, 2.0)

        # Try to load all deposit years
        await self._load_all_deposit_years()

        detail = await self.page.evaluate(_EXTRACT_PENSION_DETAIL_JS)
        if not detail:
            raise ScraperError("its details disappeared while being read")

        # Extract investment tracks
        tracks = []
        routes = detail.get("investmentRoutes", [])
        for route in routes:
            tracks.append({
                "name": route.get("investmentRouteTitle", ""),
                "yield_pct": _safe_float(route.get("yieldPercentage", 0)),
                # Single track = 100%. Multi-track: TODO improve when we have a reference
                "allocation_pct": 100.0 if len(routes) == 1 else None,
                "sum": None,
            })

        # Extract commissions
        fee = detail.get("managementFee", {})
        commission_deposits = fee.get("fromDeposit", {}).get("percentageData", {}).get("value")
        commission_savings = fee.get("fromSaving", {}).get("percentageData", {}).get("value")

        # Extract insurance covers
        covers = []
        for cover in detail.get("covers", []):
            covers.append({
                "title": cover.get("coverTitle", ""),
                "desc": cover.get("coverDesc", ""),
                "sum": cover.get("coverSum", 0),
            })

        # Build deposit transactions (only deposits/withdrawals, not internal costs)
        transactions = self._build_pension_deposits(policy_key, detail)

        # Store the provider's whole year-to-date movement statement. It is NOT
        # a cost list — it carries opening/closing balance, deposits and gains
        # too. The frontend classifies the rows; keeping the raw statement here
        # means a classification change needs no re-scrape.
        insurance_costs = []
        for item in detail.get("accountTransactions", []):
            item_title = item.get("title", "")
            amount_value = _safe_float(item.get("sum", 0))
            if amount_value != 0:
                insurance_costs.append({"title": item_title, "amount": amount_value})

        account_name = detail.get("general", {}).get("policyName", f"Pension {policy_id}")

        logger.info(
            "Pension %s: %s (balance: ₪%s, %d tracks, %d deposits, %d covers)",
            policy_id, account_name, balance, len(tracks),
            len(transactions), len(covers),
        )

        return AccountResult(
            account_number=policy_id,
            transactions=transactions,
            balance=balance,
            metadata={
                "provider": "hafenix",
                "policy_id": policy_id,
                "policy_type": "pension",
                "pension_type": pension_type,
                "account_name": account_name,
                "balance": balance,
                "balance_date": balance_date,
                "investment_tracks": json.dumps(tracks, ensure_ascii=False),
                "commission_deposits_pct": commission_deposits,
                "commission_savings_pct": commission_savings,
                "insurance_covers": json.dumps(covers, ensure_ascii=False),
                "insurance_costs": json.dumps(insurance_costs, ensure_ascii=False) if insurance_costs else None,
                "liquidity_date": None,
            },
        )

    async def _scrape_hishtalmut(self, account_info: dict) -> AccountResult:
        """Scrape a keren hishtalmut account's detail page.

        Parameters
        ----------
        account_info : dict
            Account summary from savingList.

        Returns
        -------
        AccountResult
            Hishtalmut account data with deposit transactions and metadata.
        """
        # See ``_scrape_pension`` — the raw ``policyId`` drives the URL only.
        raw_policy_id = account_info["policyId"]
        policy_id = normalize_policy_id(raw_policy_id)
        policy_key = policy_id_key(raw_policy_id)
        balance = _safe_float(account_info.get("balance", 0))
        balance_date = _parse_date(account_info.get("balanceDate", "")) or ""

        self._emit_progress(f"scraping hishtalmut {policy_id}")

        # Navigate to hishtalmut detail page
        # Policy IDs like "007-916-407357 (8296857)" need full URL encoding
        # (spaces AND parentheses) or Angular routing fails
        encoded_id = quote(raw_policy_id, safe="-")
        url = f"https://my.fnx.co.il/policies/hishtalmut/{encoded_id}/info"
        await self.navigate_to(url, wait_until="domcontentloaded")
        await self._human_delay(1.0, 2.0)

        # Wait for hishtalmut data to populate in sessionStorage
        try:
            await self.page.wait_for_function(
                """
                () => {
                    const state = JSON.parse(sessionStorage.getItem('appState') || '{}');
                    return !!state.gemelPolicies?.hishtalmut?.general;
                }
                """,
                timeout=30000,
            )
        except Exception as exc:
            # Dump gemelPolicies keys to help debug
            keys = await self.page.evaluate(
                """
                () => {
                    const state = JSON.parse(sessionStorage.getItem('appState') || '{}');
                    const gp = state.gemelPolicies || {};
                    return {
                        gemelPoliciesKeys: Object.keys(gp),
                        hishtalmutKeys: gp.hishtalmut ? Object.keys(gp.hishtalmut) : null,
                    };
                }
                """
            )
            logger.warning(
                "Hishtalmut %s: sessionStorage structure: %s", policy_id, keys
            )
            raise ScraperError("its details never loaded") from exc

        await self._human_delay(1.0, 2.0)

        # Try to load all deposit years
        await self._load_all_deposit_years()

        detail = await self.page.evaluate(_EXTRACT_HISHTALMUT_DETAIL_JS)
        if not detail:
            raise ScraperError("its details disappeared while being read")

        # Extract investment tracks (hishtalmut has allocation %)
        tracks = []
        for route in detail.get("investmentRoutes", []):
            tracks.append({
                "name": route.get("investmentRouteTitle", ""),
                "yield_pct": _safe_float(route.get("yieldPercentage", 0)),
                "allocation_pct": _safe_float(route.get("investmentPercent", 0)),
                "sum": _safe_float(route.get("investmentSum", 0)),
            })

        # Extract commissions
        fee = detail.get("managementFee", {})
        commission_deposits = fee.get("fromDeposit", {}).get("percentageData", {}).get("value")
        commission_savings = fee.get("fromSaving", {}).get("percentageData", {}).get("value")

        # Extract liquidity date
        liquidity_date = None
        for payment in detail.get("expectedPayments", []):
            title = payment.get("title", "")
            if "משיכה חד פעמית" in title or "סכום למשיכה" in title:
                sub_title = payment.get("subTitle", "")
                liquidity_date = self._parse_liquidity_date(sub_title)
                break

        # Build deposit transactions
        transactions = self._build_hishtalmut_deposits(policy_key, detail)

        account_name = detail.get("general", {}).get("policyName", f"Hishtalmut {policy_id}")

        logger.info(
            "Hishtalmut %s: %s (balance: ₪%s, %d tracks, %d deposits, liquidity: %s)",
            policy_id, account_name, balance, len(tracks),
            len(transactions), liquidity_date,
        )

        return AccountResult(
            account_number=policy_id,
            transactions=transactions,
            balance=balance,
            metadata={
                "provider": "hafenix",
                "policy_id": policy_id,
                "policy_type": "hishtalmut",
                "pension_type": None,
                "account_name": account_name,
                "balance": balance,
                "balance_date": balance_date,
                "investment_tracks": json.dumps(tracks, ensure_ascii=False),
                "commission_deposits_pct": commission_deposits,
                "commission_savings_pct": commission_savings,
                "insurance_covers": None,
                "liquidity_date": liquidity_date,
            },
        )

    async def _load_all_deposit_years(self) -> None:
        """Attempt to load all available deposit years by clicking year options.

        This is a best-effort method — if the year selector is not found or
        clicking fails, we proceed with whatever years are already loaded.

        The exact selector may need adjustment based on live testing.
        """
        # TODO: The year selector mechanism needs live testing.
        # The site may use a dropdown, tabs, or API calls for year switching.
        # For now, we rely on whatever years are loaded by default.
        try:
            year_elements = await self.page.query_selector_all(
                ".year-select option, .year-tab, [data-year]"
            )
            if not year_elements:
                return

            for el in year_elements:
                try:
                    await el.click()
                    await self._human_delay(0.5, 1.0)
                except Exception:
                    continue
        except Exception as e:
            logger.debug("Year iteration not available: %s", e)

    def _build_pension_deposits(
        self, policy_key: str, detail: dict
    ) -> list[Transaction]:
        """Build Transaction objects from pension deposit records.

        Parameters
        ----------
        policy_key : str
            Reformat-insensitive policy key (see ``scraper.utils.policy_ids``);
            prefixes each transaction's dedup identifier so a provider-side
            policy-ID reformat cannot re-report the whole deposit history.
        detail : dict
            Pension detail data from sessionStorage.

        Returns
        -------
        list[Transaction]
            Deposit transactions across all available years.
        """
        transactions: list[Transaction] = []
        deposits_year = detail.get("depositsYear", {})

        for year_data in deposits_year.get("list", []):
            for deposit in year_data.get("list", []):
                date_raw = deposit.get("depositDate", "")
                date_str = _parse_date(date_raw)
                if date_str is None:
                    logger.warning(
                        "HaPhoenix: dropping deposit with unparseable "
                        "depositDate %r for policy %s",
                        date_raw,
                        policy_key,
                    )
                    continue
                total = _safe_float(deposit.get("totalDeposit", 0))
                employer_name = deposit.get("employerName", "")
                employee = _safe_float(deposit.get("employeeDeposit", 0))
                employer = _safe_float(deposit.get("employerDeposit", 0))
                compensation = _safe_float(deposit.get("compensationDeposit", 0))

                description = f"הפקדה - {employer_name}" if employer_name else "הפקדה"
                memo_parts = []
                if employee:
                    memo_parts.append(f"עובד: {employee:.0f}")
                if employer:
                    memo_parts.append(f"מעסיק: {employer:.0f}")
                if compensation:
                    memo_parts.append(f"פיצויים: {compensation:.0f}")
                memo = " / ".join(memo_parts) if memo_parts else None

                transactions.append(
                    Transaction(
                        type=TransactionType.NORMAL,
                        status=TransactionStatus.COMPLETED,
                        date=date_str,
                        processed_date=date_str,
                        original_amount=total,
                        original_currency="ILS",
                        charged_amount=total,
                        charged_currency="ILS",
                        description=description,
                        identifier=f"{policy_key}_{date_str}_{total}",
                        memo=memo,
                    )
                )

        return transactions


    def _build_hishtalmut_deposits(
        self, policy_key: str, detail: dict
    ) -> list[Transaction]:
        """Build Transaction objects from hishtalmut deposit records.

        Parameters
        ----------
        policy_key : str
            Reformat-insensitive policy key (see ``scraper.utils.policy_ids``);
            prefixes each transaction's dedup identifier so a provider-side
            policy-ID reformat cannot re-report the whole deposit history.
        detail : dict
            Hishtalmut detail data from sessionStorage.

        Returns
        -------
        list[Transaction]
            Deposit transactions across all available years.
        """
        transactions: list[Transaction] = []
        yearly_deposits = detail.get("deposits", {})

        for year_data in yearly_deposits.get("list", []):
            for deposit in year_data.get("list", []):
                date_raw = deposit.get("depositDate", "")
                date_str = _parse_date(date_raw)
                if date_str is None:
                    logger.warning(
                        "HaPhoenix: dropping deposit with unparseable "
                        "depositDate %r for policy %s",
                        date_raw,
                        policy_key,
                    )
                    continue
                total = _safe_float(deposit.get("totalDeposit", 0))

                transactions.append(
                    Transaction(
                        type=TransactionType.NORMAL,
                        status=TransactionStatus.COMPLETED,
                        date=date_str,
                        processed_date=date_str,
                        original_amount=total,
                        original_currency="ILS",
                        charged_amount=total,
                        charged_currency="ILS",
                        description="הפקדה",
                        identifier=f"{policy_key}_{date_str}_{total}",
                        memo=None,
                    )
                )

        return transactions

    @staticmethod
    def _parse_liquidity_date(text: str) -> str | None:
        """Parse liquidity date from Hebrew text like 'החל מ31.05.2029'.

        Parameters
        ----------
        text : str
            Hebrew text containing a date.

        Returns
        -------
        str or None
            Date in YYYY-MM-DD format, or None if parsing fails.
        """
        import re
        match = re.search(r"(\d{2})\.(\d{2})\.(\d{4})", text)
        if match:
            day, month, year = match.groups()
            return f"{year}-{month}-{day}"
        return None
