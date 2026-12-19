import re
from typing import Optional

from playwright.async_api import Frame, Page

from scraper.utils.waiting import wait_until

# Radware Bot Manager parks a client it has flagged on
# "/<hash>/?ssa=…&ssc=<the page asked for>&ssk=botmanager_support@radware.com…",
# a captcha page that never becomes the page the scraper asked for.
_BOT_CHALLENGE_URL_PATTERN = re.compile(r"[?&]ssk=botmanager_support", re.IGNORECASE)


def is_bot_challenge_url(url: str) -> bool:
    """Tell whether a URL is a bot-protection challenge rather than the site.

    Parameters
    ----------
    url : str
        The address the page is on.

    Returns
    -------
    bool
        True when the provider's bot protection has taken the page over.
    """
    return bool(_BOT_CHALLENGE_URL_PATTERN.search(url or ""))


async def wait_for_navigation(
    page_or_frame: Page | Frame, wait_until_event: str = "load"
) -> None:
    """Wait for a navigation event (page load)."""
    await page_or_frame.wait_for_load_state(wait_until_event)


async def get_current_url(
    page_or_frame: Page | Frame, client_side: bool = False
) -> str:
    """Get the current URL of the page or frame."""
    if client_side:
        return await page_or_frame.evaluate("() => window.location.href")
    return page_or_frame.url


async def wait_for_redirect(
    page_or_frame: Page | Frame,
    timeout: float = 20.0,
    client_side: bool = False,
    ignore_list: Optional[list[str]] = None,
) -> None:
    """Wait for the URL to change from its current value."""
    initial = await get_current_url(page_or_frame, client_side)
    _ignore = ignore_list or []

    async def check():
        current = await get_current_url(page_or_frame, client_side)
        return current != initial and current not in _ignore

    await wait_until(check, f"waiting for redirect from {initial}", timeout, 1.0)


async def wait_for_url(
    page_or_frame: Page | Frame,
    url: str | re.Pattern,
    timeout: float = 20.0,
    client_side: bool = False,
) -> None:
    """Wait for the URL to match a string or regex pattern."""

    async def check():
        current = await get_current_url(page_or_frame, client_side)
        if isinstance(url, re.Pattern):
            return url.search(current) is not None
        return current == url

    await wait_until(check, f"waiting for url to be {url}", timeout, 1.0)
