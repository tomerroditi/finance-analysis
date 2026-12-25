"""Tests for waiting on the page a click leads to.

``wait_for_load_state`` after a click finds the page being left already loaded
and returns at once, so the next read came from the old page: Beinleumi's later
result pages were lost, and logins that worked were recorded as failures.
"""

import asyncio
import time
from datetime import date

import pytest

from scraper.base.base_scraper import ScraperOptions
from scraper.base.browser_scraper import BrowserScraper, LoginOptions
from scraper.exceptions import ScraperError
from scraper.models.result import LoginResult
from scraper.models.transaction import TransactionStatus
from scraper.providers.banks import beinleumi_group, union
from scraper.providers.banks.beinleumi_group import (
    COMPLETED_TRANSACTIONS_TABLE,
    NEXT_PAGE_LINK,
)
from scraper.utils import navigate_after

LOGIN_URL = "https://bank.example/login"
HOME_URL = "https://bank.example/home"


class _FakeFrame:
    """Frame stand-in that records the load states waited for."""

    def __init__(self, page: "_FakePage"):
        self.page = page
        self.load_states: list[str] = []

    async def wait_for_load_state(self, state: str) -> None:
        """Record the wait; the fake's pages load at once."""
        self.load_states.append(state)


class _FakePage:
    """Page stand-in that announces navigations the way Playwright does."""

    def __init__(self, url: str = LOGIN_URL):
        self.url = url
        self.main_frame = _FakeFrame(self)
        self._listeners: list = []

    def on(self, event: str, listener) -> None:
        """Register a navigation listener."""
        assert event == "framenavigated"
        self._listeners.append(listener)

    def remove_listener(self, event: str, listener) -> None:
        """Remove a navigation listener."""
        assert event == "framenavigated"
        self._listeners.remove(listener)

    def navigate(self, url: str = HOME_URL, frame: _FakeFrame | None = None) -> None:
        """Move a frame (the main one by default) and announce it."""
        self.url = url
        for listener in list(self._listeners):
            listener(frame or self.main_frame)

    async def evaluate(self, _script, *_args):
        """Answer the scan for error texts with none."""
        return []


async def _navigate_later(page: _FakePage, **kwargs) -> None:
    """Start a navigation that happens only after the click has returned."""
    asyncio.get_running_loop().call_later(0.02, lambda: page.navigate(**kwargs))


class TestNavigateAfter:
    """The helper waits for the new page, and says when there is none."""

    def test_waits_for_a_navigation_that_starts_after_the_click(self):
        """The click returns first; the helper still sees the new page."""
        page = _FakePage()

        moved = asyncio.run(navigate_after(page, lambda: _navigate_later(page)))

        assert moved is True
        assert page.url == HOME_URL
        assert page.main_frame.load_states == ["load"]

    def test_no_navigation_answers_false_after_the_timeout(self):
        """A click that leads nowhere is reported, not raised."""
        page = _FakePage()

        async def click() -> None:
            """Do nothing."""

        assert asyncio.run(navigate_after(page, click, timeout=0.05)) is False
        assert page.main_frame.load_states == []

    def test_a_refusal_ends_the_wait_early(self):
        """An inline error is answered well before the navigation timeout."""
        page = _FakePage()

        async def click() -> None:
            """Do nothing."""

        async def refused() -> bool:
            """Report the site's inline error."""
            return True

        started = time.monotonic()
        moved = asyncio.run(navigate_after(page, click, refused, timeout=20))

        assert moved is False
        assert time.monotonic() - started < 10

    def test_an_error_in_the_refusal_check_reads_as_not_yet(self):
        """A check that breaks because the page is changing does not end the wait."""
        page = _FakePage()

        async def refused() -> bool:
            """Fail as a check does on a page being replaced."""
            raise RuntimeError("Execution context was destroyed")

        moved = asyncio.run(
            navigate_after(page, lambda: _navigate_later(page), refused, timeout=5)
        )

        assert moved is True

    def test_another_frames_navigation_does_not_count(self):
        """An advert or widget loading in an iframe is not the page moving."""
        page = _FakePage()
        other = _FakeFrame(page)

        moved = asyncio.run(
            navigate_after(
                page, lambda: _navigate_later(page, frame=other), timeout=0.1
            )
        )

        assert moved is False

    def test_a_frame_waits_for_its_own_navigation(self):
        """Given an iframe, the helper follows that frame and not the page."""
        page = _FakePage()
        frame = _FakeFrame(page)

        moved = asyncio.run(
            navigate_after(frame, lambda: _navigate_later(page, frame=frame))
        )

        assert moved is True
        assert frame.load_states == ["load"]
        assert page.main_frame.load_states == []

    def test_the_actions_error_propagates_and_the_listener_is_removed(self):
        """A failing click is the caller's to see, and leaves nothing behind."""
        page = _FakePage()

        async def click() -> None:
            """Fail to click."""
            raise RuntimeError("no such button")

        with pytest.raises(RuntimeError, match="no such button"):
            asyncio.run(navigate_after(page, click))

        assert page._listeners == []


class _LoginScraper(BrowserScraper):
    """Browser scraper whose login form is scripted."""

    def __init__(self, page: _FakePage, **login_options):
        super().__init__("test", {}, ScraperOptions())
        self.page = page
        self._login_options = login_options

    async def navigate_to(self, url: str, wait_until: str = "load") -> None:
        """Start on the login page already."""

    def get_login_options(self, credentials: dict) -> LoginOptions:
        """Return the scripted form, successful once on the home page."""
        return LoginOptions(
            login_url=LOGIN_URL,
            fields=[],
            possible_results={LoginResult.SUCCESS: ["/home"]},
            **self._login_options,
        )

    async def fetch_data(self):
        """Return no accounts."""
        return []


class TestLoginFlowNavigation:
    """The login result is read from the page the submit led to."""

    def test_result_is_detected_on_the_page_after_the_submit(self):
        """A correct login whose page loads late is not an unknown error."""
        page = _FakePage()
        scraper = _LoginScraper(
            page, submit_button_selector=lambda: _navigate_later(page)
        )

        assert asyncio.run(scraper._login_flow()) is LoginResult.SUCCESS

    def test_post_action_runs_on_the_new_page(self):
        """With ``submit_navigates`` the post action starts after the move."""
        page = _FakePage()
        seen: list[str] = []

        async def post_action() -> None:
            """Record where the browser is."""
            seen.append(page.url)

        scraper = _LoginScraper(
            page,
            submit_button_selector=lambda: _navigate_later(page),
            submit_navigates=True,
            post_action=post_action,
        )

        assert asyncio.run(scraper._login_flow()) is LoginResult.SUCCESS
        assert seen == [HOME_URL]

    def test_a_refused_login_skips_the_post_action(self):
        """An inline error leaves no new page for the post action to work on."""
        page = _FakePage()
        ran: list[bool] = []

        async def submit() -> None:
            """Leave the browser on the login page."""

        async def refused() -> bool:
            """Report the inline error."""
            return True

        async def post_action() -> None:
            """Record that it ran."""
            ran.append(True)

        scraper = _LoginScraper(
            page,
            submit_button_selector=submit,
            submit_navigates=True,
            login_refused=refused,
            post_action=post_action,
        )

        assert asyncio.run(scraper._login_flow()) is LoginResult.UNKNOWN_ERROR
        assert ran == []

    def test_a_post_action_of_its_own_needs_no_navigation(self):
        """A login that settles inside one page is left to its post action."""
        page = _FakePage()

        async def submit() -> None:
            """Submit without leaving the page."""

        async def post_action() -> None:
            """Stand in for waiting on the app's own signal."""
            page.url = HOME_URL

        scraper = _LoginScraper(
            page, submit_button_selector=submit, post_action=post_action
        )

        assert asyncio.run(scraper._login_flow()) is LoginResult.SUCCESS


class _PagedTable(_FakePage):
    """Beinleumi results whose next page appears a moment after the click."""

    def __init__(self, pages: list[list[list[str]]], link_works: bool = True):
        super().__init__()
        self._pages = pages
        self._index = 0
        self._link_works = link_works

    async def evaluate(self, script, *args):
        """Follow the next-page link, if that is what was clicked."""
        if args == (NEXT_PAGE_LINK,) and self._link_works:
            asyncio.get_running_loop().call_later(0.02, self._turn_page)

    def _turn_page(self) -> None:
        self._index += 1
        self.navigate(f"{HOME_URL}?page={self._index}")

    async def query_selector(self, selector: str):
        """Offer the next-page link on every page but the last."""
        assert selector == NEXT_PAGE_LINK
        return object() if self._index < len(self._pages) - 1 else None

    async def eval_on_selector_all(self, selector: str, _expression: str):
        """Return the current page's column classes or rows."""
        if selector.endswith("td"):
            classes = ["date first", "reference wrap_normal", "details", "debit"]
            return [{"colClass": c, "index": i} for i, c in enumerate(classes)]
        return [{"innerTds": row} for row in self._pages[self._index]]


def _scrape_pages(page: _PagedTable):
    """Read every results page of a Beinleumi account."""
    return asyncio.run(
        beinleumi_group._scrape_transactions(
            page, COMPLETED_TRANSACTIONS_TABLE, TransactionStatus.COMPLETED, True
        )
    )


class TestBeinleumiPages:
    """Every results page is read once, from the page itself."""

    def test_each_page_is_read_after_it_has_loaded(self):
        """Three pages give their three charges, not the first one repeated."""
        page = _PagedTable(
            [
                [["01/03/2024", "one", "1", "10"]],
                [["02/03/2024", "two", "2", "20"]],
                [["03/03/2024", "three", "3", "30"]],
            ]
        )

        txns = _scrape_pages(page)

        assert [t.description for t in txns] == ["one", "two", "three"]

    def test_a_dead_next_page_link_fails_the_scrape(self, monkeypatch):
        """Rather than reading the current page again and calling it complete."""

        async def never_moves(_page, action) -> bool:
            """Click, and find that nothing loaded."""
            await action()
            return False

        monkeypatch.setattr(beinleumi_group, "navigate_after", never_moves)
        page = _PagedTable([[["01/03/2024", "one", "1", "10"]], []], link_works=False)

        with pytest.raises(ScraperError, match="next page"):
            _scrape_pages(page)

    def test_an_unreadable_table_fails_the_scrape(self):
        """An error while reading the rows is not an account without charges."""
        page = _PagedTable([[]])

        async def broken(_selector: str, _expression: str):
            """Fail as a read does when the page changes under it."""
            raise RuntimeError("Execution context was destroyed")

        page.eval_on_selector_all = broken

        with pytest.raises(RuntimeError, match="context was destroyed"):
            _scrape_pages(page)


class TestSearchByDates:
    """A search that loads nothing leaves the bank's default window on screen."""

    @pytest.mark.parametrize("provider", [beinleumi_group, union])
    def test_a_search_without_results_page_fails_the_scrape(
        self, monkeypatch, provider
    ):
        """Those rows are not the requested window, so they are not read."""

        async def do_nothing(*_args, **_kwargs) -> None:
            """Stand in for the form's clicks and fields."""

        async def never_moves(_page, action) -> bool:
            """Click, and find that nothing loaded."""
            await action()
            return False

        for helper in ("click_button", "wait_until_element_found", "fill_input"):
            monkeypatch.setattr(provider, helper, do_nothing)
        monkeypatch.setattr(union, "dropdown_select", do_nothing)
        monkeypatch.setattr(provider, "navigate_after", never_moves)

        with pytest.raises(ScraperError, match="search by dates"):
            asyncio.run(provider._search_by_dates(None, date(2024, 3, 1)))
