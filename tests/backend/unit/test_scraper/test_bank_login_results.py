"""Tests for reading a bank login's outcome from the address it lands on."""

import asyncio

import pytest

from scraper.models.result import LoginResult
from scraper.providers.banks import discount, hapoalim

DISCOUNT_LOBBY = "/apollo/core/templates/lobby/masterPage.html#"


class _Page:
    """Page stand-in resting on one address and showing no error text."""

    def __init__(self, url: str):
        self.url = url

    async def evaluate(self, _script):
        """Report no page error text."""
        return []


def _detect(module, scraper_class, path: str) -> LoginResult:
    """Read the login outcome of a scraper whose browser rests on ``path``."""
    scraper = scraper_class("bank", {})
    scraper.page = _Page(module.BASE_URL + path)
    return asyncio.run(
        scraper._detect_login_result(module._get_possible_login_results())
    )


class TestBankLoginResults:
    """Each landing address maps to one login outcome."""

    @pytest.mark.parametrize(
        ("path", "expected"),
        [
            ("/portalserver/HomePage", LoginResult.SUCCESS),
            ("/ng-portals-bt/rb/he/homepage", LoginResult.SUCCESS),
            ("/ng-portals/rb/he/homepage", LoginResult.SUCCESS),
            (
                "/AUTHENTICATE/LOGON?flow=AUTHENTICATE&state=LOGON"
                "&errorcode=1.6&callme=false",
                LoginResult.INVALID_PASSWORD,
            ),
            ("/ABOUTTOEXPIRE/START", LoginResult.CHANGE_PASSWORD),
            ("/cgi-bin/poalwwwc?reqName=getLogonPage", LoginResult.UNKNOWN_ERROR),
        ],
    )
    def test_hapoalim(self, path, expected):
        """Hapoalim's home, wrong-password and password-expiry addresses."""
        assert _detect(hapoalim, hapoalim.HapoalimScraper, path) == expected

    @pytest.mark.parametrize(
        ("path", "expected"),
        [
            ("/apollo/retail/#/MY_ACCOUNT_HOMEPAGE", LoginResult.SUCCESS),
            ("/apollo/retail3/#/MY_ACCOUNT_HOMEPAGE", LoginResult.SUCCESS),
            (f"{DISCOUNT_LOBBY}/LOGIN_PAGE", LoginResult.INVALID_PASSWORD),
            (f"{DISCOUNT_LOBBY}/PWD_RENEW", LoginResult.CHANGE_PASSWORD),
        ],
    )
    def test_discount(self, path, expected):
        """Discount's home, wrong-password and password-expiry addresses."""
        assert _detect(discount, discount.DiscountScraper, path) == expected
