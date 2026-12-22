"""Tests for the shared fetch helpers.

Covers the general error-reporting behavior: failed HTTP requests raise an
``httpx.HTTPStatusError`` whose message includes the response body, so every
API-based scraper surfaces the provider's stated failure reason. Also covers
the in-page request the card providers repeat before giving up on a month.
"""

import asyncio

import httpx
import pytest

from scraper.exceptions import AutomationBlockedError, ScraperError
from scraper.utils import fetch


def _client(handler) -> httpx.AsyncClient:
    """Build an AsyncClient whose requests are served by ``handler``."""
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


class TestFetchErrorBody:
    """fetch_get / fetch_post include the response body in HTTP errors."""

    def test_post_error_includes_body_and_preserves_status(self):
        """A failing POST raises HTTPStatusError carrying the body and status."""

        def handler(_request):
            return httpx.Response(
                503, json={"errorResponse": {"description": "prefix blocked"}}
            )

        async def run():
            client = _client(handler)
            try:
                error = None
                try:
                    await fetch.fetch_post("https://x/y", {"a": 1}, client=client)
                except httpx.HTTPStatusError as e:
                    error = e
                return error
            finally:
                await client.aclose()

        error = asyncio.run(run())
        assert error is not None
        assert error.response.status_code == 503
        assert "503" in str(error)
        assert "prefix blocked" in str(error)

    def test_get_error_includes_body(self):
        """A failing GET raises HTTPStatusError carrying the response body."""

        def handler(_request):
            return httpx.Response(500, text="boom detail")

        async def run():
            client = _client(handler)
            try:
                error = None
                try:
                    await fetch.fetch_get("https://x/y", client=client)
                except httpx.HTTPStatusError as e:
                    error = e
                return str(error)
            finally:
                await client.aclose()

        msg = asyncio.run(run())
        assert "500" in msg
        assert "boom detail" in msg

    def test_long_body_is_truncated(self):
        """A long error body is truncated so logs stay readable."""

        def handler(_request):
            return httpx.Response(500, text="A" * 1000)

        async def run():
            client = _client(handler)
            try:
                error = None
                try:
                    await fetch.fetch_post("https://x/y", {}, client=client)
                except httpx.HTTPStatusError as e:
                    error = e
                return str(error)
            finally:
                await client.aclose()

        msg = asyncio.run(run())
        assert "…" in msg

    def test_success_returns_parsed_json(self):
        """A 2xx response returns parsed JSON unchanged (no error path)."""

        def handler(_request):
            return httpx.Response(200, json={"ok": True})

        async def run():
            client = _client(handler)
            try:
                return await fetch.fetch_post("https://x/y", {}, client=client)
            finally:
                await client.aclose()

        assert asyncio.run(run()) == {"ok": True}


class _RepliesInTurn:
    """Page stand-in whose in-page requests get one canned reply each."""

    def __init__(self, *replies: dict):
        self._replies = list(replies)

    async def evaluate(self, _script, _arg=None) -> dict:
        """Answer the next request."""
        return self._replies.pop(0)


_BLOCKED = {"__data": "block automation", "__status": 429}
_EMPTY = {"__data": None, "__status": 204}
_OK = {"__data": '{"ok": true}', "__status": 200}


class TestFetchGetWithRetry:
    """A month that got no reply must not pass for a month without charges."""

    @pytest.fixture(autouse=True)
    def pauses(self, monkeypatch) -> list[float]:
        """Skip the pauses between tries, recording each one's lower bound."""
        taken: list[float] = []

        async def skip(minimum: float, _maximum: float) -> None:
            """Record the pause instead of sleeping."""
            taken.append(minimum)

        monkeypatch.setattr(fetch, "random_delay", skip)
        return taken

    def test_a_block_that_lifts_is_retried_through(self, pauses):
        """Two blocked tries and a good one give the reply."""
        page = _RepliesInTurn(_BLOCKED, _BLOCKED, _OK)

        reply = asyncio.run(fetch.fetch_get_with_retry(page, "https://x/y"))

        assert reply == {"ok": True}
        assert len(pauses) == 2

    def test_a_good_first_reply_is_not_delayed(self, pauses):
        """The ordinary case costs one request and no pause."""
        page = _RepliesInTurn(_OK)

        assert asyncio.run(fetch.fetch_get_with_retry(page, "https://x/y")) == {
            "ok": True
        }
        assert pauses == []

    def test_a_lasting_block_raises_its_own_error(self):
        """The scrape fails as blocked by the site, not as an empty month."""
        page = _RepliesInTurn(_BLOCKED, _BLOCKED, _BLOCKED)

        with pytest.raises(AutomationBlockedError):
            asyncio.run(fetch.fetch_get_with_retry(page, "https://x/y"))

    def test_a_block_with_a_json_body_is_still_a_block(self):
        """A 429 that happens to parse is not taken for the month's data."""
        limited = {"__data": '{"message": "slow down"}', "__status": 429}
        page = _RepliesInTurn(limited, _OK)

        assert asyncio.run(fetch.fetch_get_with_retry(page, "https://x/y")) == {
            "ok": True
        }

    def test_a_lasting_empty_reply_raises(self):
        """A reply without content is a failure too."""
        page = _RepliesInTurn(_EMPTY, _EMPTY, _EMPTY)

        with pytest.raises(ScraperError, match="Empty reply"):
            asyncio.run(fetch.fetch_get_with_retry(page, "https://x/y"))
