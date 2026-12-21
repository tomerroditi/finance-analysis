import asyncio
import logging
import random
import re
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Optional, Union
from urllib.parse import urlparse

from playwright.async_api import Browser, Frame, Page, async_playwright

from scraper.base.base_scraper import BaseScraper, describe_exception
from scraper.exceptions import AutomationBlockedError, BrowserNotFoundError
from scraper.models.result import LoginResult
from scraper.utils import (
    click_button,
    fetch_get_within_page,
    fetch_post_within_page,
    fill_input,
    get_current_url,
    is_bot_challenge_url,
    navigate_after,
    wait_until_element_found,
)

logger = logging.getLogger(__name__)

# Together these leave room, within TERMINATE_TIMEOUT_SECONDS, to stop the
# Playwright driver, which also ends a browser that would not close.
SCREENSHOT_TIMEOUT_MS = 3000
BROWSER_CLOSE_TIMEOUT_SECONDS = 8

LoginResultCheck = Union[str, re.Pattern, Callable[..., Awaitable[bool]]]


def _redact_url(url: str) -> str:
    """Strip query and fragment from a URL before it is recorded.

    Where the browser landed is the diagnostic signal; the query string is not,
    and on a login flow it routinely carries tokens, session ids and OTP
    material we must not write into the DB or show in the UI.

    Parameters
    ----------
    url : str
        The URL to redact.

    Returns
    -------
    str
        ``scheme://host/path``, with a ``?…`` marker when a query was dropped.
        Returns the input unchanged if it cannot be parsed.
    """
    try:
        parts = urlparse(url)
    except ValueError:
        return url
    # Rebuild via geturl() rather than f-stringing scheme/netloc/path: a page
    # that never navigated is "about:blank", which has no netloc, and manual
    # reassembly turned it into the nonsense "about://blank".
    base = parts._replace(query="", fragment="").geturl()
    return f"{base}?…" if (parts.query or parts.fragment) else base


@dataclass
class LoginOptions:
    """Configuration for the generic login flow.

    Submitting is expected to load a new page unless ``post_action`` says how
    to tell the login ended; set ``submit_navigates`` when both hold, and the
    ``post_action`` then runs on the new page. ``login_refused`` tells that the
    site answered in place (an inline error on a wrong password), so the flow
    need not wait out a navigation that will not come.
    """

    login_url: str
    fields: list[dict[str, str]]
    submit_button_selector: Union[str, Callable[[], Awaitable[None]]]
    possible_results: dict[LoginResult, list[LoginResultCheck]]
    check_readiness: Optional[Callable[[], Awaitable[None]]] = None
    pre_action: Optional[Callable[[], Awaitable[Optional[Frame]]]] = None
    post_action: Optional[Callable[[], Awaitable[None]]] = None
    submit_navigates: bool = False
    login_refused: Optional[Callable[[], Awaitable[bool]]] = None
    user_agent: Optional[str] = None
    wait_until: str = "load"


class BrowserScraper(BaseScraper):
    """Scraper using Playwright browser automation.

    Provides a generic login flow and browser-based fetch utilities.
    Subclasses must implement `get_login_options()` and `fetch_data()`.
    """

    page: Page
    browser: Browser

    # Real Chrome user agent to use in headless mode
    _DEFAULT_USER_AGENT = (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    )

    # JS to patch common headless detection vectors
    _STEALTH_INIT_SCRIPT = """
    Object.defineProperty(navigator, 'webdriver', { get: () => false });
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
    Object.defineProperty(navigator, 'languages', { get: () => ['he-IL', 'he', 'en-US', 'en'] });
    window.chrome = { runtime: {} };
    """

    # Browser channels Playwright can drive against the user's installed
    # browser (no Playwright-bundled Chromium download needed). Order
    # matters: we prefer Chrome (best automation parity), fall back to
    # Edge (always pre-installed on Windows since Win10). Both are
    # Chromium-based, so the stealth scripts and CDP usage are identical.
    _BROWSER_CHANNELS = ("chrome", "msedge")

    # How often a headless login looks at where the page is, and how long a
    # bot-protection page must stay up before the login is abandoned. The
    # grace keeps a check that clears itself from being read as a block.
    _BOT_CHALLENGE_POLL_SECONDS = 0.5
    _BOT_CHALLENGE_GRACE_SECONDS = 3.0

    async def initialize(self) -> None:
        """Launch the user's installed Chrome (or Edge), with stealth.

        We deliberately do NOT use Playwright's bundled Chromium build:
        that's a ~800MB download we don't want shipping inside the
        desktop bundle, and it goes stale against bank fingerprinting
        (banks flag old Chromium revisions). Using the system browser
        gives us automatic security updates and an unmodified Chrome
        user agent, both of which make scrapes more robust.

        Tries Chrome first; on ``BrowserType.NotInstalledError`` falls
        back to Edge (always present on Windows). If neither is
        installed (rare on Windows, common on macOS where Safari is
        default), raises ``BrowserNotFoundError``, which the UI renders as
        "install Chrome or Edge".
        """
        self._playwright = await async_playwright().start()

        last_exc: Optional[Exception] = None
        for channel in self._BROWSER_CHANNELS:
            try:
                self.browser = await self._playwright.chromium.launch(
                    channel=channel,
                    headless=not self.options.show_browser,
                    args=[
                        "--disable-blink-features=AutomationControlled",
                        "--no-first-run",
                        "--no-default-browser-check",
                    ],
                )
                logger.info("scraper using channel=%s", channel)
                break
            except Exception as exc:
                # Playwright raises a generic Error subclass when the
                # channel binary isn't installed; rather than depending
                # on its specific exception class (which has changed
                # across versions), we match on the message and fall
                # through to the next channel.
                if "Chromium distribution" in str(exc) or "not found" in str(exc).lower():
                    logger.info("channel=%s not available: %s", channel, exc)
                    last_exc = exc
                    continue
                # Unexpected launch failure: the Playwright driver process is
                # already running and no caller will terminate us (scrape()
                # only cleans up after initialize() returns) — stop it before
                # re-raising or the driver process leaks.
                try:
                    await self._playwright.stop()
                except Exception as cleanup_exc:
                    logger.warning(
                        "Failed to stop playwright during launch cleanup: %s",
                        cleanup_exc,
                    )
                raise
        else:
            await self._playwright.stop()
            raise BrowserNotFoundError(
                "No supported browser found. Install Google Chrome from "
                "https://www.google.com/chrome/ (or Microsoft Edge on Windows) "
                "and try again."
            ) from last_exc

        try:
            context = await self.browser.new_context(
                user_agent=self._DEFAULT_USER_AGENT,
                viewport={"width": 1024, "height": 768},
                locale="he-IL",
            )
            await context.add_init_script(self._STEALTH_INIT_SCRIPT)
            self.page = await context.new_page()
            self.page.set_default_timeout(self.options.default_timeout)
        except Exception:
            # Post-launch setup failed: the browser (and playwright) are
            # already running, and a context may have been created. Tear
            # everything down so we don't leak a live browser process /
            # playwright driver, then re-raise for the caller to handle.
            try:
                await self.browser.close()
            except Exception as cleanup_exc:
                logger.warning(
                    "Failed to close browser during initialize cleanup: %s",
                    cleanup_exc,
                )
            try:
                await self._playwright.stop()
            except Exception as cleanup_exc:
                logger.warning(
                    "Failed to stop playwright during initialize cleanup: %s",
                    cleanup_exc,
                )
            raise

    async def login(self) -> LoginResult:
        """Run the login flow, giving up early if bot protection takes the page.

        A provider's bot protection answers with a challenge page in place of
        the login page. Every wait in the flow then runs to its timeout on a
        page that will never show what it is waiting for, and the failure is
        recorded as a selector timeout — nothing in it says the site refused
        the browser. So a headless login is raced against a watcher for that
        page, and any login that ends on it is reported as a block.

        With a visible browser there is someone to answer the check, so the
        flow keeps its ordinary timeouts.

        Returns
        -------
        LoginResult
            The outcome of the login attempt.

        Raises
        ------
        AutomationBlockedError
            If the provider's bot protection stopped the login.
        """
        flow = asyncio.ensure_future(self._login_flow())
        tasks = [flow]
        if not self.options.show_browser:
            tasks.append(asyncio.ensure_future(self._wait_for_bot_challenge()))
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

        if flow.cancelled():
            raise self._bot_challenge_error()
        exc = flow.exception()
        if exc is None:
            return flow.result()
        if isinstance(exc, AutomationBlockedError) or not is_bot_challenge_url(
            self.page.url
        ):
            raise exc
        raise self._bot_challenge_error() from exc

    async def _wait_for_bot_challenge(self) -> None:
        """Return once a bot-protection page has held the browser for the grace."""
        held = 0.0
        while held < self._BOT_CHALLENGE_GRACE_SECONDS:
            await asyncio.sleep(self._BOT_CHALLENGE_POLL_SECONDS)
            on_challenge = is_bot_challenge_url(self.page.url)
            held = held + self._BOT_CHALLENGE_POLL_SECONDS if on_challenge else 0.0

    def _bot_challenge_error(self) -> AutomationBlockedError:
        """Build the error for a login the provider's bot protection stopped.

        Returns
        -------
        AutomationBlockedError
            Names the provider and where the browser was sent, without the
            query string (it carries the challenge's session tokens).
        """
        return AutomationBlockedError(
            f"{self.provider}'s website showed a bot-protection check instead "
            f"of the page the login needs (sent to {_redact_url(self.page.url)})"
        )

    async def _login_flow(self) -> LoginResult:
        """Execute the generic login flow.

        Calls `get_login_options()` to obtain provider-specific configuration,
        then navigates to the login page, fills credentials, submits, and
        detects the login result.

        Returns
        -------
        LoginResult
            The outcome of the login attempt.
        """
        login_options = self.get_login_options(self.credentials)

        if login_options.user_agent:
            await self.page.set_extra_http_headers(
                {"User-Agent": login_options.user_agent}
            )

        self._emit_progress("navigating to login page")
        await self.navigate_to(login_options.login_url, login_options.wait_until)

        # Wait for readiness
        if login_options.check_readiness:
            await login_options.check_readiness()
        elif isinstance(login_options.submit_button_selector, str):
            await wait_until_element_found(
                self.page, login_options.submit_button_selector
            )

        # Execute pre-action (e.g., switch to iframe)
        active_frame: Page | Frame = self.page
        if login_options.pre_action:
            frame_result = await login_options.pre_action()
            if frame_result is not None:
                active_frame = frame_result

        # Fill input fields
        self._emit_progress("filling login credentials")
        for field_def in login_options.fields:
            await fill_input(active_frame, field_def["selector"], field_def["value"])

        # Submit
        self._emit_progress("submitting login form")

        async def submit() -> None:
            if callable(login_options.submit_button_selector):
                await login_options.submit_button_selector()
            else:
                await click_button(
                    active_frame, login_options.submit_button_selector
                )

        post_action = login_options.post_action
        if post_action is None or login_options.submit_navigates:
            left_login_page = await navigate_after(
                self.page, submit, login_options.login_refused
            )
        else:
            await submit()
            left_login_page = True
        if post_action is not None and left_login_page:
            await post_action()

        # Detect login result
        self._emit_progress("detecting login result")
        return await self._detect_login_result(
            login_options.possible_results
        )

    async def terminate(self, success: bool) -> None:
        """Take failure screenshot if configured, then close browser."""
        if not success and self.options.store_failure_screenshot_path:
            try:
                await self.page.screenshot(
                    path=self.options.store_failure_screenshot_path,
                    timeout=SCREENSHOT_TIMEOUT_MS,
                )
                logger.info(
                    "Failure screenshot saved to %s",
                    self.options.store_failure_screenshot_path,
                )
            except Exception as e:
                logger.warning("Failed to take failure screenshot: %s", e)

        try:
            await asyncio.wait_for(
                self.browser.close(), BROWSER_CLOSE_TIMEOUT_SECONDS
            )
        except Exception as exc:
            logger.warning(
                "Failed to close browser during terminate: %s",
                describe_exception(exc),
            )
        try:
            await self._playwright.stop()
        except Exception as exc:
            logger.warning("Failed to stop playwright during terminate: %s", exc)

    def get_login_options(self, credentials: dict) -> LoginOptions:
        """Return provider-specific login configuration.

        Parameters
        ----------
        credentials : dict
            Provider credentials (keys vary by provider).

        Returns
        -------
        LoginOptions
            Login flow configuration.

        Raises
        ------
        NotImplementedError
            Subclasses must override this method.
        """
        raise NotImplementedError(
            "Subclasses must implement get_login_options()"
        )

    async def fetch_get(
        self, url: str, ignore_errors: bool = False
    ) -> Any:
        """Execute a GET request within the browser page context."""
        return await fetch_get_within_page(self.page, url, ignore_errors)

    async def fetch_post(
        self,
        url: str,
        data: dict[str, Any],
        extra_headers: dict[str, str] | None = None,
        ignore_errors: bool = False,
    ) -> Any:
        """Execute a POST request within the browser page context."""
        return await fetch_post_within_page(
            self.page, url, data, extra_headers, ignore_errors
        )

    async def navigate_to(
        self, url: str, wait_until: str = "load"
    ) -> None:
        """Navigate the page to a URL.

        Parameters
        ----------
        url : str
            Target URL. Must use an ``http`` or ``https`` scheme — ``javascript:``,
            ``file:``, ``data:``, and other schemes are rejected so a compromised
            credential or provider config cannot pivot the browser into executing
            attacker-supplied scripts or reading local files.
        wait_until : str
            Playwright load state to wait for.
        """
        scheme = urlparse(url).scheme.lower()
        if scheme not in ("http", "https"):
            raise ValueError(
                f"Refusing to navigate to non-http(s) URL scheme: {scheme!r}"
            )
        response = await self.page.goto(url, wait_until=wait_until)
        if response and not response.ok:
            logger.warning(
                "Navigation to %s returned status %s", url, response.status
            )

    async def _human_delay(self, min_sec: float = 0.3, max_sec: float = 1.0) -> None:
        """Sleep for a random duration to mimic human timing."""
        from scraper.utils import sleep

        await sleep(random.uniform(min_sec, max_sec))

    async def _type_like_human(self, selector: str, text: str) -> None:
        """Type text character by character with random delays between keystrokes."""
        await self.page.evaluate(
            "(selector) => { const el = document.querySelector(selector); if (el) el.value = ''; }",
            selector,
        )
        for char in text:
            await self.page.type(selector, char, delay=random.randint(50, 150))
            await self._human_delay(0.02, 0.08)

    async def _human_mouse_move(self) -> None:
        """Move the mouse to a random position on the page."""
        await self.page.mouse.move(
            random.randint(300, 700), random.randint(200, 400)
        )

    async def _human_scroll(self) -> None:
        """Scroll the page a small random amount."""
        await self.page.mouse.wheel(0, random.randint(50, 150))

    async def _detect_login_result(
        self,
        possible_results: dict[LoginResult, list[LoginResultCheck]],
    ) -> LoginResult:
        """Check login page state against possible result conditions.

        Iterates through each LoginResult and its associated checks.
        Returns the first matching result.

        Parameters
        ----------
        possible_results : dict[LoginResult, list[LoginResultCheck]]
            Mapping of login results to lists of conditions to check.

        Returns
        -------
        LoginResult
            The detected login result, or UNKNOWN_ERROR if no match.

        Notes
        -----
        Every failure path — matched or not — records where the browser landed
        and whatever error text the page is showing, because that text *is* the
        provider's own message. Providers detect a failure by finding the very
        element holding it (Max's ``LOGIN_ERROR_SELECTOR`` is exactly this) and
        then returned a bare enum, so the bank's explanation was read and
        discarded in the same breath. The no-match case is the other half: every
        check missed and the only surviving clue was a log line.
        """
        current_url = await get_current_url(self.page)
        if is_bot_challenge_url(current_url):
            raise self._bot_challenge_error()

        async def detected(result: LoginResult) -> LoginResult:
            if result == LoginResult.SUCCESS:
                return result
            return self._fail_login(
                result,
                f"detected on {_redact_url(current_url)}"
                f"{await self._page_error_text()}",
            )

        for result, checks in possible_results.items():
            for check in checks:
                if isinstance(check, re.Pattern):
                    if check.search(current_url):
                        return await detected(result)
                elif isinstance(check, str):
                    if check.lower() in current_url.lower():
                        return await detected(result)
                elif callable(check):
                    try:
                        matched = await check(page=self.page, value=current_url)
                        if matched:
                            return await detected(result)
                    except Exception as e:
                        logger.debug(
                            "Login result check callable raised: %s", e
                        )

        return self._fail_login(
            LoginResult.UNKNOWN_ERROR,
            f"no login-result check matched; landed on {_redact_url(current_url)}"
            f"{await self._page_error_text()}",
        )

    async def _page_error_text(self) -> str:
        """Return the page's visible error text, as a ``; showing: ...`` suffix.

        Scoped to conventional error containers rather than the whole body: the
        goal is the provider's own message ("Your account is locked", "Wrong
        password"), not a dump of the page — which on a bank site could sweep up
        account details into a DB row the UI displays.

        Returns
        -------
        str
            Empty string when nothing is found or the page can't be read.
        """
        try:
            texts = await self.page.evaluate(
                """() => Array.from(
                    document.querySelectorAll(
                        '[role=alert], [class*=error], [class*=Error], [class*=alert]'
                    )
                )
                    .filter((el) => el.offsetParent !== null)
                    .map((el) => (el.textContent || '').trim())
                    .filter((t) => t.length > 1 && t.length < 300)"""
            )
        except Exception as e:  # page closed, navigation mid-flight, CSP
            logger.debug("Could not read page error text: %s", e)
            return ""

        # De-duplicate: nested error containers repeat their child's text.
        seen: list[str] = []
        for text in texts or []:
            collapsed = " ".join(text.split())
            if collapsed and not any(collapsed in kept for kept in seen):
                seen.append(collapsed)
        if not seen:
            return ""
        joined = " | ".join(seen)[:400]
        return f"; page showing: {joined}"
