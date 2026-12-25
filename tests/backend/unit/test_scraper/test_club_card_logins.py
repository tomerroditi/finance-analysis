"""Tests for telling a finished login from the login page on the club cards.

Behatsdaa and Beyahad Bishvilha both land on their site's root after a login,
and every address of the site, the login page included, starts with it.
"""

import asyncio

import pytest

from scraper.models.result import LoginResult
from scraper.providers.credit_cards import behatsdaa, beyahad_bishvilha

SCRAPERS = [
    pytest.param(
        behatsdaa.BehatsdaaScraper, "https://www.behatsdaa.org.il", id="behatsdaa"
    ),
    pytest.param(
        beyahad_bishvilha.BeyahadBishvilhaScraper,
        "https://www.hist.org.il",
        id="beyahad_bishvilha",
    ),
]


class _Page:
    """Page stand-in resting on one address, with or without an inline error."""

    def __init__(self, url: str, shows_error: bool = False):
        self.url = url
        self._shows_error = shows_error

    async def is_visible(self, _selector) -> bool:
        """Tell whether the inline error is on screen."""
        return self._shows_error

    async def evaluate(self, _script):
        """Report no page error text."""
        return []


def _detect(scraper_class, page: _Page) -> LoginResult:
    """Read the login outcome of a scraper whose browser rests on ``page``."""
    scraper = scraper_class("club card", {"id": "1", "password": "p"})
    scraper.page = page
    options = scraper.get_login_options(scraper.credentials)
    return asyncio.run(scraper._detect_login_result(options.possible_results))


class TestClubCardLoginResult:
    """What the address after the login form says about the login."""

    @pytest.mark.parametrize("path", ["", "/", "/?ref=login", "/#top"])
    @pytest.mark.parametrize("scraper_class, site", SCRAPERS)
    def test_the_site_root_is_a_finished_login(self, scraper_class, site, path):
        """Both sites move to their home page once the details are accepted."""
        assert _detect(scraper_class, _Page(site + path)) == LoginResult.SUCCESS

    @pytest.mark.parametrize("path", ["/login", "/login?returnUrl=%2F", "/blocked"])
    @pytest.mark.parametrize("scraper_class, site", SCRAPERS)
    def test_another_page_is_not_a_finished_login(self, scraper_class, site, path):
        """A login page that never moved on used to count as a success."""
        assert _detect(scraper_class, _Page(site + path)) == LoginResult.UNKNOWN_ERROR

    def test_behatsdaa_inline_error_means_wrong_details(self):
        """The error label under the form names the failure."""
        page = _Page("https://www.behatsdaa.org.il/login", shows_error=True)

        assert _detect(behatsdaa.BehatsdaaScraper, page) == (
            LoginResult.INVALID_PASSWORD
        )
