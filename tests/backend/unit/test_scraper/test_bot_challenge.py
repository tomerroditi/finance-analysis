"""Tests for recognising a provider's bot-protection page during login.

Max put Radware Bot Manager in front of its site: a flagged browser is sent to
a captcha page instead of the login page. The login flow then waited 30 seconds
for a link that page never has and recorded a selector timeout — with the
challenge's session tokens in the message — under ``GENERAL_ERROR``, which says
nothing about the site having refused the browser.
"""

import asyncio

import pytest

from scraper.base.base_scraper import ScraperOptions
from scraper.base.browser_scraper import BrowserScraper
from scraper.exceptions import AutomationBlockedError, ErrorType
from scraper.models.result import LoginResult
from scraper.utils import is_bot_challenge_url

LOGIN_URL = "https://www.max.co.il/login"
CHALLENGE_URL = (
    "https://www.max.co.il/7f7c01e221604f25/?ssa=aaaa-bbbb&ssb=123"
    "&ssc=https%3A%2F%2Fwww.max.co.il%2Flogin&ssi=cccc-dddd"
    "&ssk=botmanager_support@radware.com&ssm=456"
)


class _FakePage:
    """Playwright page stand-in that only knows where it is."""

    def __init__(self, url: str):
        self.url = url


class _Scraper(BrowserScraper):
    """BrowserScraper whose login flow is a scripted coroutine."""

    _BOT_CHALLENGE_POLL_SECONDS = 0.01
    _BOT_CHALLENGE_GRACE_SECONDS = 0.03

    def __init__(self, page: _FakePage, flow, show_browser: bool = False):
        super().__init__("max", {}, ScraperOptions(show_browser=show_browser))
        self.page = page
        self._flow = flow

    async def initialize(self) -> None:
        """Skip launching a browser."""

    async def _login_flow(self) -> LoginResult:
        """Run the scripted flow in place of the real one."""
        return await self._flow(self.page)

    async def fetch_data(self):
        """Return no accounts."""
        return []


async def _never_ready(_page) -> LoginResult:
    """Wait far longer than any test for an element that will not appear."""
    await asyncio.sleep(30)
    return LoginResult.SUCCESS


class TestIsBotChallengeUrl:
    """Tests for telling a bot-protection page from the provider's own pages."""

    def test_radware_challenge_is_recognised(self):
        """The page Radware sends a flagged browser to is a challenge."""
        assert is_bot_challenge_url(CHALLENGE_URL) is True

    def test_url_encoded_challenge_is_recognised(self):
        """Playwright reports the support address percent-encoded."""
        assert is_bot_challenge_url(CHALLENGE_URL.replace("@", "%40")) is True

    def test_login_page_is_not_a_challenge(self):
        """The provider's own pages are left alone."""
        assert is_bot_challenge_url(LOGIN_URL) is False
        assert is_bot_challenge_url("https://www.max.co.il/homepage/personal") is False

    def test_blank_url_is_not_a_challenge(self):
        """A page that never navigated has nothing to recognise."""
        assert is_bot_challenge_url("") is False
        assert is_bot_challenge_url("about:blank") is False


class TestLoginOnBotChallenge:
    """Tests for how a login that meets a bot-protection page ends."""

    def test_headless_login_stops_without_waiting_for_its_timeout(self):
        """A flow waiting on the challenge page is abandoned after the grace."""
        scraper = _Scraper(_FakePage(CHALLENGE_URL), _never_ready)

        with pytest.raises(AutomationBlockedError) as excinfo:
            asyncio.run(asyncio.wait_for(scraper.login(), timeout=5))

        assert excinfo.value.error_type is ErrorType.AUTOMATION_BLOCKED

    def test_error_names_the_page_without_its_tokens(self):
        """The challenge's query string never reaches the recorded message."""
        scraper = _Scraper(_FakePage(CHALLENGE_URL), _never_ready)

        with pytest.raises(AutomationBlockedError) as excinfo:
            asyncio.run(scraper.login())

        message = str(excinfo.value)
        assert "https://www.max.co.il/7f7c01e221604f25/" in message
        assert "ssa=" not in message
        assert "radware" not in message

    def test_challenge_that_clears_itself_is_not_a_block(self):
        """A check the site lifts within the grace lets the login carry on."""
        page = _FakePage(CHALLENGE_URL)

        async def flow(page):
            await asyncio.sleep(0.015)
            page.url = LOGIN_URL
            await asyncio.sleep(0.1)
            return LoginResult.SUCCESS

        assert asyncio.run(_Scraper(page, flow).login()) is LoginResult.SUCCESS

    def test_visible_browser_keeps_its_ordinary_timeouts(self):
        """With a window on screen the flow is not cut short by the watcher."""
        page = _FakePage(CHALLENGE_URL)

        async def flow(page):
            await asyncio.sleep(0.1)
            page.url = "https://www.max.co.il/homepage/personal"
            return LoginResult.SUCCESS

        scraper = _Scraper(page, flow, show_browser=True)

        assert asyncio.run(scraper.login()) is LoginResult.SUCCESS

    def test_timeout_on_the_challenge_page_is_reported_as_a_block(self):
        """A wait that expires on the challenge page is a block, not a timeout."""

        async def flow(_page):
            raise RuntimeError("Page.wait_for_selector: Timeout 30000ms exceeded.")

        scraper = _Scraper(_FakePage(CHALLENGE_URL), flow, show_browser=True)

        with pytest.raises(AutomationBlockedError) as excinfo:
            asyncio.run(scraper.login())

        assert isinstance(excinfo.value.__cause__, RuntimeError)

    def test_failure_on_the_providers_own_page_is_left_alone(self):
        """An ordinary login failure keeps its own exception."""

        async def flow(_page):
            raise RuntimeError("Page.wait_for_selector: Timeout 30000ms exceeded.")

        scraper = _Scraper(_FakePage(LOGIN_URL), flow)

        with pytest.raises(RuntimeError):
            asyncio.run(scraper.login())

    def test_landing_on_the_challenge_after_submitting_is_a_block(self):
        """A challenge raised by the submit is not an unknown login result."""
        scraper = _Scraper(_FakePage(CHALLENGE_URL), _never_ready)

        checks = {LoginResult.SUCCESS: ["/homepage"]}

        with pytest.raises(AutomationBlockedError):
            asyncio.run(scraper._detect_login_result(checks))

    def test_scrape_records_the_block_under_its_own_error_type(self):
        """The history row says the site blocked the browser, with no tokens."""
        scraper = _Scraper(_FakePage(CHALLENGE_URL), _never_ready)

        result = asyncio.run(scraper.scrape())

        assert result.success is False
        assert result.error_type == ErrorType.AUTOMATION_BLOCKED.value
        assert "bot-protection check" in result.error_message
        assert "ssa=" not in result.error_message
