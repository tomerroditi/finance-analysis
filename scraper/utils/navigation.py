import asyncio
import logging
import re
from typing import Awaitable, Callable, Optional

from playwright.async_api import Frame, Page

from scraper.utils.waiting import wait_for_first, wait_until

logger = logging.getLogger(__name__)

_NAVIGATION_TIMEOUT_SECONDS = 30.0
_REFUSAL_POLL_SECONDS = 0.25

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


async def navigate_after(
    page_or_frame: Page | Frame,
    action: Callable[[], Awaitable[object]],
    refused: Optional[Callable[[], Awaitable[bool]]] = None,
    timeout: float = _NAVIGATION_TIMEOUT_SECONDS,
) -> bool:
    """Run an action and wait for the page it leads to.

    This is puppeteer's ``waitForNavigation``. Playwright's
    ``wait_for_load_state`` is not: called after a click it finds the page
    being left already loaded and returns at once, so whatever is read next
    comes from the old page. The navigation is therefore listened for from
    before the action runs. A route change within the same document counts,
    as it does in puppeteer.

    Parameters
    ----------
    page_or_frame : Page | Frame
        What is expected to navigate. For a frame, only its own navigations
        count.
    action : Callable[[], Awaitable[object]]
        What triggers the navigation, e.g. a click. Its exceptions propagate.
    refused : Callable[[], Awaitable[bool]], optional
        Tells that the site answered without navigating (an inline error), so
        that case need not run to the timeout. Polled; an exception from it
        reads as "not yet", because the page can be replaced under a check.
    timeout : float
        Seconds to wait for the navigation to start.

    Returns
    -------
    bool
        True once the new page has loaded, False when nothing navigated.
    """
    target = getattr(page_or_frame, "main_frame", page_or_frame)
    page = target.page
    navigated = asyncio.Event()

    def on_navigated(frame: Frame) -> None:
        if frame == target:
            navigated.set()

    page.on("framenavigated", on_navigated)
    try:
        await action()
        waits = [navigated.wait(), asyncio.sleep(timeout)]
        if refused is not None:
            waits.append(_poll_until_true(refused))
        await wait_for_first(*waits)
    finally:
        page.remove_listener("framenavigated", on_navigated)

    if not navigated.is_set():
        return False
    await target.wait_for_load_state("load")
    return True


async def _poll_until_true(check: Callable[[], Awaitable[bool]]) -> None:
    """Return once ``check`` answers True, treating its errors as False.

    Parameters
    ----------
    check : Callable[[], Awaitable[bool]]
        The condition to poll.
    """
    while True:
        try:
            if await check():
                return
        except Exception as exc:
            logger.debug("Check failed while waiting for a navigation: %s", exc)
        await asyncio.sleep(_REFUSAL_POLL_SECONDS)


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
