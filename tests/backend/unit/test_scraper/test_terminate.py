"""Tests for the time limit on a scraper's cleanup.

Cleanup runs once the data is in, after the scrape's own time limit has stopped
counting. A browser that never closed kept the scrape — and the account's lock —
alive until the app was restarted.
"""

import asyncio
from unittest.mock import AsyncMock

from scraper.base import base_scraper, browser_scraper
from scraper.base.base_scraper import BaseScraper
from scraper.base.browser_scraper import BrowserScraper
from scraper.models.result import LoginResult


async def _hang(*_args, **_kwargs) -> None:
    """Never finish on its own."""
    await asyncio.sleep(3600)


class _StuckScraper(BaseScraper):
    """Scraper that does its job and then cannot clean up."""

    async def initialize(self) -> None:
        """Need nothing."""

    async def login(self) -> LoginResult:
        """Log in at once."""
        return LoginResult.SUCCESS

    async def fetch_data(self) -> list:
        """Return no accounts."""
        return []

    async def terminate(self, success: bool) -> None:
        """Hang the way a browser that will not close does."""
        await _hang()


class _Browser(BrowserScraper):
    """Browser scraper that never gets as far as a login."""

    async def fetch_data(self) -> list:
        """Return no accounts."""
        return []


class TestTerminateTimeout:
    """Cleanup that hangs is given up on."""

    def test_a_hanging_cleanup_does_not_hold_the_result_back(self, monkeypatch):
        """The scrape still reports what it fetched."""
        monkeypatch.setattr(base_scraper, "TERMINATE_TIMEOUT_SECONDS", 0.05)

        async def run():
            return await asyncio.wait_for(_StuckScraper("bank", {}).scrape(), 10)

        assert asyncio.run(run()).success is True

    def test_the_driver_is_stopped_when_the_browser_will_not_close(self, monkeypatch):
        """Stopping the driver is what ends the stuck browser process."""
        monkeypatch.setattr(browser_scraper, "BROWSER_CLOSE_TIMEOUT_SECONDS", 0.05)
        scraper = _Browser("bank", {})
        scraper.browser = AsyncMock()
        scraper.browser.close = _hang
        scraper._playwright = AsyncMock()

        async def run():
            await asyncio.wait_for(scraper.terminate(True), 10)

        asyncio.run(run())

        scraper._playwright.stop.assert_awaited_once_with()

    def test_the_steps_fit_in_the_overall_limit(self):
        """The screenshot and the close together leave time to stop the driver."""
        steps = (
            browser_scraper.SCREENSHOT_TIMEOUT_MS / 1000
            + browser_scraper.BROWSER_CLOSE_TIMEOUT_SECONDS
        )

        assert steps < base_scraper.TERMINATE_TIMEOUT_SECONDS
