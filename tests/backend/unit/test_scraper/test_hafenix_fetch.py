"""Tests for how a HaPhoenix scrape ends when a policy page cannot be read."""

import asyncio

import pytest

from scraper.exceptions import ScraperError
from scraper.providers.insurances import hafenix
from scraper.providers.insurances.hafenix import HaPhoenixScraper

_POLICIES = [
    {"policyId": "1", "policyType": "pension", "productDescription": "פנסיה"},
    {"policyId": "2", "policyType": "hishtalmut", "productDescription": "השתלמות"},
]
_PENSION_DETAIL = {"general": {"policyName": "Pension"}}
_HISHTALMUT_DETAIL = {"general": {"policyName": "Study fund"}}


class _Page:
    """Page stand-in: the savings list and whichever details "loaded"."""

    def __init__(self, details: dict[str, dict]) -> None:
        self._details = details

    async def wait_for_function(self, script: str, **_kwargs: object) -> None:
        """Time out when the awaited policy's details are not there."""
        for kind in ("pensionPolicies", "gemelPolicies"):
            if kind in script and kind not in self._details:
                raise RuntimeError("Timeout 30000ms exceeded")

    async def evaluate(self, script: str) -> object:
        """Return the canned answer of the scripts ``fetch_data`` runs."""
        if script == hafenix._EXTRACT_ACCOUNT_LIST_JS:
            return _POLICIES
        for kind in ("pensionPolicies", "gemelPolicies"):
            if kind in script:
                return self._details.get(kind)
        raise AssertionError("unexpected script")

    async def query_selector_all(self, _selector: str) -> list:
        """Report no year selector."""
        return []


def _fetch(monkeypatch, details: dict[str, dict]) -> list:
    """Run ``fetch_data`` over a page holding ``details``."""
    scraper = HaPhoenixScraper("hafenix", {"id": "1", "phoneNumber": "2"})
    scraper.page = _Page(details)

    async def nothing(*_args: object, **_kwargs: object) -> None:
        return None

    monkeypatch.setattr(scraper, "navigate_to", nothing)
    monkeypatch.setattr(scraper, "_human_delay", nothing)
    return asyncio.run(scraper.fetch_data())


class TestPolicyPages:
    """Tests for the policy pages behind the savings list."""

    def test_every_policy_read_succeeds(self, monkeypatch):
        """Both kinds of policy come back with their metadata."""
        accounts = _fetch(
            monkeypatch,
            {"pensionPolicies": _PENSION_DETAIL, "gemelPolicies": _HISHTALMUT_DETAIL},
        )
        assert [a.metadata["policy_type"] for a in accounts] == [
            "pension",
            "hishtalmut",
        ]

    @pytest.mark.parametrize(
        ("details", "policy"),
        [
            ({"gemelPolicies": _HISHTALMUT_DETAIL}, "פנסיה"),
            ({"pensionPolicies": _PENSION_DETAIL}, "השתלמות"),
        ],
        ids=["pension", "study fund"],
    )
    def test_a_page_that_never_loads_fails_the_scrape(
        self, monkeypatch, details, policy
    ):
        """A stale policy is not passed off as a successful sync."""
        with pytest.raises(ScraperError, match=policy):
            _fetch(monkeypatch, details)


class TestOtpInputScript:
    """Tests for the script that finds the one-time-code box."""

    @pytest.mark.parametrize(
        "script", [hafenix._TAG_OTP_INPUT_JS, hafenix._DUMP_INPUTS_JS]
    )
    def test_reads_the_dom_property(self, script):
        """The property is ``inputMode``; ``inputmode`` is always undefined."""
        assert "i.inputMode" in script
        assert "i.inputmode" not in script
