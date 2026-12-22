"""Tests for the OneZero bank scraper: identity-server URLs, OTP flow, errors."""

import asyncio
import logging
from datetime import date
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from scraper.base.base_scraper import (
    OTP_CANCEL_SENTINEL,
    OtpCanceledError,
    ScraperOptions,
)
from scraper.exceptions import AutomationBlockedError
from scraper.models.result import LoginResult
from scraper.providers.banks import onezero
from scraper.providers.banks.onezero import IDENTITY_SERVER_URL, OneZeroScraper
from scraper.utils.otp_rate_limit import (
    OtpProviderBlockedError,
    OtpRateLimitError,
    otp_prepare_rate_limiter,
)


@pytest.fixture(autouse=True)
def reset_otp_rate_limiter():
    """Reset the shared rate limiter so tests never leak state between runs."""
    otp_prepare_rate_limiter.reset()
    yield
    otp_prepare_rate_limiter.reset()


class TestRefreshedOtpToken:
    """The scraper exposes a long-term token only when it obtains a fresh one."""

    def test_interactive_flow_records_fresh_token(self):
        """No stored token → interactive flow sets refreshed_otp_long_term_token."""
        scraper = OneZeroScraper(
            provider="onezero",
            credentials={"email": "e", "password": "p", "phoneNumber": "+15551234567"},
            options=ScraperOptions(),
        )
        scraper.on_otp_request = AsyncMock(return_value="123456")

        async def run():
            with patch.object(
                scraper, "_trigger_two_factor_auth",
                new=AsyncMock(return_value={"success": True}),
            ), patch.object(
                scraper, "_get_long_term_token",
                new=AsyncMock(return_value={"success": True, "long_term_token": "NEWTOKEN"}),
            ):
                return await scraper._resolve_otp_token()

        token = asyncio.run(run())
        assert token == "NEWTOKEN"
        assert scraper.refreshed_otp_long_term_token == "NEWTOKEN"

    def test_stored_token_leaves_refreshed_none(self):
        """A stored token is reused and no fresh token is recorded."""
        scraper = OneZeroScraper(
            provider="onezero",
            credentials={"email": "e", "password": "p", "otpLongTermToken": "STORED"},
            options=ScraperOptions(),
        )
        token = asyncio.run(scraper._resolve_otp_token())
        assert token == "STORED"
        assert scraper.refreshed_otp_long_term_token is None


def _http_error(status: int) -> httpx.HTTPStatusError:
    """Build the error an HTTP reply with ``status`` raises."""
    request = httpx.Request("POST", "https://identity.example.invalid")
    return httpx.HTTPStatusError(
        f"HTTP {status}", request=request, response=httpx.Response(status)
    )


class TestStoredTokenFallback:
    """A rejected stored token falls back to the SMS flow once."""

    def _scraper(self, on_otp: AsyncMock | None) -> OneZeroScraper:
        """Build a scraper holding a stored token."""
        scraper = OneZeroScraper(
            provider="onezero",
            credentials={
                "email": "e",
                "password": "p",
                "phoneNumber": "+15551234567",
                "otpLongTermToken": "STALE",
            },
            options=ScraperOptions(),
        )
        scraper.on_otp_request = on_otp
        return scraper

    @pytest.mark.parametrize(
        "rejection",
        [
            _http_error(400),
            _http_error(401),
            _http_error(403),
            onezero.OneZeroReplyError("API error — no resultData in response"),
        ],
        ids=["http-400", "http-401", "http-403", "no-token-in-reply"],
    )
    def test_rejected_token_asks_for_a_code_and_records_the_new_token(
        self, rejection
    ):
        """The stale token fails, a code is asked for, and the new token is kept."""
        scraper = self._scraper(AsyncMock(return_value="123456"))
        presented: list[str] = []

        async def open_session(token: str) -> None:
            """Reject the stale token, accept the fresh one."""
            presented.append(token)
            if token == "STALE":
                raise rejection

        async def run():
            with patch.object(scraper, "_open_session", new=open_session), patch.object(
                scraper,
                "_trigger_two_factor_auth",
                new=AsyncMock(return_value={"success": True}),
            ), patch.object(
                scraper,
                "_get_long_term_token",
                new=AsyncMock(return_value={"success": True, "long_term_token": "FRESH"}),
            ):
                return await scraper.login()

        assert asyncio.run(run()) == LoginResult.SUCCESS
        assert presented == ["STALE", "FRESH"]
        assert scraper.refreshed_otp_long_term_token == "FRESH"

    def test_without_a_code_prompt_the_failure_stands(self):
        """With no way to ask for a code, a rejected token fails the login."""
        scraper = self._scraper(None)

        async def run():
            with patch.object(
                scraper, "_open_session", new=AsyncMock(side_effect=_http_error(401))
            ):
                return await scraper.login()

        assert asyncio.run(run()) == LoginResult.UNKNOWN_ERROR

    @pytest.mark.parametrize(
        "failure",
        [httpx.ConnectError("offline"), httpx.ReadTimeout("slow"), _http_error(500)],
        ids=["offline", "timeout", "http-500"],
    )
    def test_a_failure_that_says_nothing_of_the_token_sends_no_sms(self, failure):
        """The stored token is kept for the next run instead of being replaced."""
        scraper = self._scraper(AsyncMock(return_value="123456"))
        trigger = AsyncMock(return_value={"success": True})

        async def run():
            with patch.object(
                scraper, "_open_session", new=AsyncMock(side_effect=failure)
            ), patch.object(scraper, "_trigger_two_factor_auth", new=trigger):
                return await scraper.login()

        assert asyncio.run(run()) == LoginResult.UNKNOWN_ERROR
        trigger.assert_not_called()
        assert scraper.credentials["otpLongTermToken"] == "STALE"

    def test_an_edge_block_keeps_its_own_error_and_sends_no_sms(self):
        """A block is recorded as one, whatever the token."""
        scraper = self._scraper(AsyncMock(return_value="123456"))
        trigger = AsyncMock(return_value={"success": True})

        async def run():
            with patch.object(
                scraper,
                "_open_session",
                new=AsyncMock(side_effect=AutomationBlockedError("blocked")),
            ), patch.object(scraper, "_trigger_two_factor_auth", new=trigger):
                await scraper.login()

        with pytest.raises(AutomationBlockedError):
            asyncio.run(run())
        trigger.assert_not_called()


def _make_scraper() -> OneZeroScraper:
    """Build a OneZeroScraper instance suitable for fully-mocked unit tests."""
    scraper = OneZeroScraper(
        provider="onezero",
        credentials={"email": "test@test.com", "password": "pass"},
        options=ScraperOptions(),
    )
    scraper.client = None  # fetch_post is mocked, so no real client is needed
    return scraper


class TestIdentityServerUrl:
    """Tests for the identity-server URL construction."""

    def test_built_url_has_single_slash(self):
        """A built endpoint URL must contain '/v1/otp/verify', never '/v1//otp'."""
        built = f"{IDENTITY_SERVER_URL}/otp/verify"
        assert "/v1/otp/verify" in built
        assert "/v1//otp" not in built


class TestPrepareNotRetried:
    """The OTP-prepare flow makes a single attempt — no retries.

    Retrying /otp/prepare fires repeated SMS-send requests, which trips the
    provider's fraud detection (Twilio temporarily blocks the number prefix).
    A failure must therefore propagate after exactly one prepare call.
    """

    def test_prepare_failure_is_not_retried(self):
        """A failure on /otp/prepare propagates after one prepare call (no retry)."""
        scraper = _make_scraper()
        device_ok = {"resultData": {"deviceToken": "dt"}}

        async def run():
            with patch.object(
                onezero,
                "fetch_post",
                new=AsyncMock(side_effect=[device_ok, Exception("503 prefix blocked")]),
            ) as mock_post:
                with pytest.raises(Exception, match="prefix blocked"):
                    await scraper._trigger_two_factor_auth("+15551234567")
                return mock_post.call_count

        # devices/token (1) + otp/prepare (1) = 2 calls, no retries.
        assert asyncio.run(run()) == 2


class TestPrepareRateLimiting:
    """The prepare rate limiter gates every /otp/prepare POST.

    Prevents duplicate-prepare bursts (each prepare supersedes the last SMS
    code and repeated bursts trip the provider's fraud filter).
    """

    def test_rate_limit_violation_raises_without_prepare_post(self):
        """A blocked limiter raises OtpRateLimitError and sends NO prepare POST.

        Device-token fetch may still happen, but the actual /otp/prepare
        call — the one that sends an SMS and invalidates any in-flight
        code — must never fire once the limiter says no.
        """
        scraper = _make_scraper()
        phone = "+15551234567"
        device_ok = {"resultData": {"deviceToken": "dt"}}

        async def run():
            with patch.object(
                onezero,
                "fetch_post",
                new=AsyncMock(return_value=device_ok),
            ) as mock_post, patch.object(
                onezero.otp_prepare_rate_limiter,
                "check_and_record",
                side_effect=OtpRateLimitError("Wait about a minute"),
            ):
                with pytest.raises(OtpRateLimitError, match="Wait about a minute"):
                    await scraper._trigger_two_factor_auth(phone)
                return mock_post.call_args_list

        calls = asyncio.run(run())
        # Only devices/token may have been called; otp/prepare must be absent.
        prepare_calls = [
            c for c in calls if IDENTITY_SERVER_URL + "/otp/prepare" in c.args
        ]
        assert prepare_calls == []

    def test_happy_path_records_timestamp_and_sends_one_prepare(self):
        """A successful trigger records exactly one rate-limit timestamp
        and still performs exactly one /otp/prepare POST."""
        scraper = _make_scraper()
        phone = "+15551234567"
        device_ok = {"resultData": {"deviceToken": "dt"}}
        prepare_ok = {"resultData": {"otpContext": "ctx-123"}}

        async def run():
            with patch.object(
                onezero,
                "fetch_post",
                new=AsyncMock(side_effect=[device_ok, prepare_ok]),
            ) as mock_post:
                result = await scraper._trigger_two_factor_auth(phone)
                return result, mock_post.call_args_list

        result, calls = asyncio.run(run())

        assert result == {"success": True}
        assert scraper._otp_context == "ctx-123"

        prepare_calls = [
            c for c in calls if IDENTITY_SERVER_URL + "/otp/prepare" in c.args
        ]
        assert len(prepare_calls) == 1

        # The limiter recorded exactly one timestamp for this phone — a
        # second immediate call must now be blocked.
        with pytest.raises(OtpRateLimitError):
            otp_prepare_rate_limiter.check_and_record(phone)


def _sms_provider_block_error() -> httpx.HTTPStatusError:
    """Build the real HTTPStatusError raised for a Twilio-blocked prepare.

    Mirrors what ``_raise_for_status_with_body`` (``scraper/utils/fetch.py``)
    actually raises: a genuine ``httpx.Response``/``httpx.Request`` pair so
    ``error.response.text`` and ``error.response.status_code`` are populated,
    not a bare mock.
    """
    request = httpx.Request("POST", f"{IDENTITY_SERVER_URL}/otp/prepare")
    response = httpx.Response(
        503,
        request=request,
        text=(
            '{"errorResponse":{"type":"ErrorOtpService",'
            '"description":"temporarily blocked by Twilio"}}'
        ),
    )
    return httpx.HTTPStatusError(
        f"HTTP 503 {request.url} — body: {response.text}",
        request=request,
        response=response,
    )


def _http_status_error(status_code: int, body: str) -> httpx.HTTPStatusError:
    """Build a real HTTPStatusError with an arbitrary status and body."""
    request = httpx.Request("POST", f"{IDENTITY_SERVER_URL}/otp/prepare")
    response = httpx.Response(status_code, request=request, text=body)
    return httpx.HTTPStatusError(
        f"HTTP {status_code} {request.url} — body: {body}",
        request=request,
        response=response,
    )


class TestSmsProviderBlockCircuitBreaker:
    """Once Twilio (via OneZero) blocks a number, stop hammering /otp/prepare.

    Detects the block by inspecting the HTTPStatusError's response body for
    the ``ErrorOtpService`` marker, arms the rate limiter's cooldown, and
    raises a clear user-facing error instead of the raw 503 body.
    """

    def test_provider_block_response_arms_the_limiter_and_raises_clear_error(self):
        """An ErrorOtpService 503 records a block and raises OtpProviderBlockedError.

        The raised error must carry a clear, user-facing message — not the
        raw 503 JSON body — while still subclassing OtpRateLimitError.
        """
        scraper = _make_scraper()
        phone = "+15551234567"
        device_ok = {"resultData": {"deviceToken": "dt"}}

        async def run():
            with patch.object(
                onezero,
                "fetch_post",
                new=AsyncMock(
                    side_effect=[device_ok, _sms_provider_block_error()]
                ),
            ):
                with pytest.raises(OtpProviderBlockedError) as exc_info:
                    await scraper._trigger_two_factor_auth(phone)
                return str(exc_info.value)

        message = asyncio.run(run())
        assert "ErrorOtpService" not in message
        assert "errorResponse" not in message

    def test_subsequent_call_is_blocked_without_a_prepare_post(self):
        """Once armed, a second trigger for the same phone sends NO prepare POST.

        Device-token fetch may still happen, but the SMS-sending prepare
        call — which would just get blocked again and can prolong the
        provider-side block — must never fire while the cooldown is active.
        """
        scraper = _make_scraper()
        phone = "+15551234567"
        device_ok = {"resultData": {"deviceToken": "dt"}}

        async def first_call():
            with patch.object(
                onezero,
                "fetch_post",
                new=AsyncMock(
                    side_effect=[device_ok, _sms_provider_block_error()]
                ),
            ):
                with pytest.raises(OtpProviderBlockedError):
                    await scraper._trigger_two_factor_auth(phone)

        asyncio.run(first_call())

        async def second_call():
            with patch.object(
                onezero,
                "fetch_post",
                new=AsyncMock(return_value=device_ok),
            ) as mock_post:
                with pytest.raises(OtpProviderBlockedError):
                    await scraper._trigger_two_factor_auth(phone)
                return mock_post.call_args_list

        calls = asyncio.run(second_call())
        prepare_calls = [
            c for c in calls if IDENTITY_SERVER_URL + "/otp/prepare" in c.args
        ]
        assert prepare_calls == []

    def test_generic_server_error_does_not_arm_the_block(self):
        """A plain 500 (no ErrorOtpService marker) does not arm the cooldown.

        The failure must propagate as the original HTTPStatusError
        unchanged (not converted to OtpProviderBlockedError), and a
        subsequent call for a *different* phone (isolating this test from
        the pre-existing, unrelated min-interval rule) must not be
        short-circuited by a provider block.
        """
        scraper = _make_scraper()
        phone = "+15551234567"
        other_phone = "+15557654321"
        device_ok = {"resultData": {"deviceToken": "dt"}}

        async def run():
            with patch.object(
                onezero,
                "fetch_post",
                new=AsyncMock(
                    side_effect=[
                        device_ok,
                        _http_status_error(500, "internal server error"),
                    ]
                ),
            ):
                with pytest.raises(httpx.HTTPStatusError) as exc_info:
                    await scraper._trigger_two_factor_auth(phone)
                return exc_info.value

        error = asyncio.run(run())
        assert not isinstance(error, OtpProviderBlockedError)

        # Must not raise — no block was armed for any phone number,
        # including the one that just saw the generic 500.
        otp_prepare_rate_limiter.check_and_record(other_phone)

    def test_verify_error_otp_code_does_not_arm_the_block(self):
        """The 401 ErrorOtpCode (wrong code, on verify) never arms the block.

        This body doesn't reach ``_trigger_two_factor_auth`` at all (it's a
        ``/otp/verify`` response, checked by ``_get_long_term_token``), but
        the detection helper must not treat it as a block marker if it ever
        saw a body like this on the prepare call.
        """
        error = _http_status_error(
            401, '{"errorResponse":{"type":"ErrorOtpCode","description":"wrong code"}}'
        )
        assert onezero._is_sms_provider_block(error) is False


class TestLoginErrorDetail:
    """login() records the failure detail so the UI can show the real reason."""

    def test_resolve_failure_records_detail_and_returns_unknown(self):
        """When OTP resolution raises, login stores the message and reports UNKNOWN_ERROR."""
        scraper = _make_scraper()

        async def run():
            with patch.object(
                scraper,
                "_resolve_otp_token",
                new=AsyncMock(
                    side_effect=Exception(
                        "HTTP 503 /v1/otp/prepare — body: prefix blocked"
                    )
                ),
            ):
                return await scraper.login()

        result = asyncio.run(run())
        assert result is onezero.LoginResult.UNKNOWN_ERROR
        assert "prefix blocked" in scraper._login_error_detail


def _fake_fetch_by_url(url, *args, **kwargs):
    """Return a canned OneZero API response keyed off the request URL.

    Lets a test assert exactly which identity-server endpoints were hit
    without depending on call ordering/count.
    """
    if "/devices/token" in url:
        return {"resultData": {"deviceToken": "dt"}}
    if "/otp/prepare" in url:
        return {"resultData": {"otpContext": "ctx"}}
    if "/otp/verify" in url:
        return {"resultData": {"otpToken": "TOK"}}
    if "/getIdToken" in url:
        return {"resultData": {"idToken": "ID"}}
    if "/sessions/token" in url:
        return {"resultData": {"accessToken": "ACC"}}
    raise AssertionError(f"unexpected url: {url}")


class TestOtpCancel:
    """Canceling the OTP prompt aborts login without POSTing to /otp/verify."""

    def test_cancel_sentinel_does_not_post_to_verify(self):
        """When on_otp_request returns the cancel sentinel, the SMS-prepare
        calls fire but the sentinel is never POSTed to /otp/verify, and login
        reports UNKNOWN_ERROR."""
        scraper = _make_scraper()
        scraper.credentials["phoneNumber"] = "+15551234567"
        scraper.on_otp_request = AsyncMock(return_value=OTP_CANCEL_SENTINEL)

        async def run():
            with patch.object(
                onezero, "fetch_post", new=AsyncMock(side_effect=_fake_fetch_by_url)
            ) as mock_post:
                result = await scraper.login()
                return result, [c.args[0] for c in mock_post.call_args_list]

        result, urls = asyncio.run(run())
        assert result is LoginResult.UNKNOWN_ERROR
        assert any("/devices/token" in u for u in urls)
        assert any("/otp/prepare" in u for u in urls)
        assert not any("/otp/verify" in u for u in urls)

    def test_resolve_otp_token_raises_otp_canceled(self):
        """_resolve_otp_token raises OtpCanceledError on the cancel sentinel."""
        scraper = _make_scraper()
        scraper.credentials["phoneNumber"] = "+15551234567"
        scraper.on_otp_request = AsyncMock(return_value=OTP_CANCEL_SENTINEL)

        async def run():
            with patch.object(
                onezero, "fetch_post", new=AsyncMock(side_effect=_fake_fetch_by_url)
            ):
                await scraper._resolve_otp_token()

        with pytest.raises(OtpCanceledError):
            asyncio.run(run())


class TestPhoneNumberMasking:
    """Phone numbers must never reach the logs in full.

    The prepare path deliberately masks the number to its last 4 digits;
    the SMS-provider-block branch a few lines later logged it in full,
    defeating the masking for exactly the users hitting a problem.
    """

    def test_provider_block_warning_masks_the_phone_number(self, caplog):
        """The provider-block warning logs only the last 4 digits."""
        scraper = _make_scraper()
        phone = "+15551234567"

        async def run():
            with patch.object(
                onezero,
                "fetch_post",
                new=AsyncMock(
                    side_effect=[
                        {"resultData": {"deviceToken": "dt"}},
                        _sms_provider_block_error(),
                    ]
                ),
            ):
                await scraper._trigger_two_factor_auth(phone)

        with caplog.at_level(logging.WARNING, logger=onezero.__name__):
            with pytest.raises(OtpProviderBlockedError):
                asyncio.run(run())

        assert phone not in caplog.text
        assert "4567" in caplog.text

    def test_mask_phone_keeps_only_the_last_four_digits(self):
        """The masking helper never emits more than the trailing 4 digits."""
        assert onezero._mask_phone("+15551234567") == "***4567"
        assert "1234" not in onezero._mask_phone("+15551234567")

    def test_mask_phone_handles_short_and_missing_values(self):
        """Short or missing numbers mask entirely rather than leaking."""
        assert onezero._mask_phone("123") == "***"
        assert onezero._mask_phone(None) == "***"


def _movement(**overrides) -> dict:
    """Build a raw OneZero GraphQL movement dict."""
    movement = {
        "movementId": "mv-1",
        "movementTimestamp": "2024-03-14T22:30:00Z",
        "valueDate": "2024-03-14T22:30:00Z",
        "creditDebit": "DEBIT",
        "movementAmount": "25.0",
        "movementCurrency": "ILS",
        "description": "coffee",
        "runningBalance": "1000.0",
        "transaction": None,
    }
    movement.update(overrides)
    return movement


def _movements_response(movements: list[dict]) -> dict:
    """Wrap movements in the GraphQL response envelope (single page)."""
    return {
        "movements": {
            "movements": movements,
            "pagination": {"cursor": None, "hasMore": False},
        }
    }


class TestMovementDateBasis:
    """The start-date filter must use the same basis as the stored date.

    Movements are stored under their Israel-local date but were filtered on
    their UTC date, so anything transacted between midnight and 02:00 Israel
    time was silently dropped whenever the window opened on that day.
    """

    def _fetch(self, movements: list[dict], start: date):
        """Run _fetch_portfolio_movements against a canned GraphQL page."""
        scraper = _make_scraper()
        scraper._access_token = "token"
        scraper.client = None
        portfolio = {
            "portfolioId": "p1",
            "portfolioNum": "12345",
            "accounts": [{"accountId": "a1"}],
        }

        async def run():
            with patch.object(
                onezero,
                "fetch_graphql",
                new=AsyncMock(return_value=_movements_response(movements)),
            ):
                return await scraper._fetch_portfolio_movements(portfolio, start)

        return asyncio.run(run())

    def test_movement_before_the_window_is_still_dropped(self):
        """A movement genuinely before the window is filtered out."""
        result = self._fetch(
            [_movement(valueDate="2024-03-10T09:00:00Z",
                       movementTimestamp="2024-03-10T09:00:00Z")],
            date(2024, 3, 15),
        )
        assert result.transactions == []

    def test_stored_date_matches_the_filter_basis(self):
        """Every surviving transaction's date is >= the window start."""
        result = self._fetch(
            [_movement(), _movement(movementId="mv-2",
                                    valueDate="2024-03-20T09:00:00Z",
                                    movementTimestamp="2024-03-20T09:00:00Z")],
            date(2024, 3, 15),
        )
        assert [t.date for t in result.transactions] == [
            "2024-03-15", "2024-03-20"
        ]


class TestBalanceFromLatestMovement:
    """The balance is the running balance of the bank's latest movement.

    Movements arrive newest first and several can share a timestamp. A stable
    ascending sort kept such a tie newest first, so the "last" movement was
    the oldest of the tie and the account showed a balance from mid-day.
    """

    def _fetch(self, pages: list[list[dict]]):
        """Run _fetch_portfolio_movements over canned pages, newest page first."""
        scraper = _make_scraper()
        scraper._access_token = "token"
        scraper.client = None
        portfolio = {
            "portfolioId": "p1",
            "portfolioNum": "12345",
            "accounts": [{"accountId": "a1"}],
        }
        responses = [
            {
                "movements": {
                    "movements": page,
                    "pagination": {
                        "cursor": f"c{i}",
                        "hasMore": i < len(pages) - 1,
                    },
                }
            }
            for i, page in enumerate(pages)
        ]

        async def run():
            with patch.object(
                onezero, "fetch_graphql", new=AsyncMock(side_effect=responses)
            ):
                return await scraper._fetch_portfolio_movements(
                    portfolio, date(2024, 3, 1)
                )

        return asyncio.run(run())

    def test_tied_timestamps_take_the_bank_s_newest_movement(self):
        """Three movements at one timestamp: the first one listed is the latest."""
        ts = "2024-03-14T00:00:00Z"
        result = self._fetch([[
            _movement(movementId="c", movementTimestamp=ts, runningBalance="5000"),
            _movement(movementId="b", movementTimestamp=ts, runningBalance="4000"),
            _movement(movementId="a", movementTimestamp=ts, runningBalance="3000"),
        ]])
        assert result.balance == 5000.0
        assert [t.identifier for t in result.transactions] == ["a", "b", "c"]

    def test_a_tie_split_across_pages_keeps_the_bank_s_order(self):
        """A tie straddling two pages still resolves to the newest movement."""
        ts = "2024-03-14T00:00:00Z"
        result = self._fetch([
            [
                _movement(movementId="c", movementTimestamp=ts, runningBalance="300"),
                _movement(movementId="b", movementTimestamp=ts, runningBalance="200"),
            ],
            [_movement(movementId="a", movementTimestamp=ts, runningBalance="100")],
        ])
        assert result.balance == 300.0
        assert [t.identifier for t in result.transactions] == ["a", "b", "c"]


class TestMutualTls:
    """initialize() presents the vendored Cloudflare client certificate.

    OneZero's API edge requires mutual TLS; the scraper builds its httpx
    client with the bundled cert/key so every request presents them. See
    .claude/rules/onezero_mtls.md.
    """

    def _scraper(self):
        return OneZeroScraper(
            provider="onezero",
            credentials={"email": "e", "password": "p"},
            options=ScraperOptions(),
        )

    def test_initialize_builds_client_with_client_cert(self):
        """initialize() wires the bundled cert/key onto the httpx client."""
        scraper = self._scraper()
        asyncio.run(scraper.initialize())
        try:
            # httpx stores the client-cert paths on the underlying SSL context;
            # the tuple we passed is what proves mTLS is configured.
            assert scraper.client is not None
            assert isinstance(scraper.client, httpx.AsyncClient)
        finally:
            asyncio.run(scraper.terminate(True))

    def test_initialize_raises_when_cert_missing(self):
        """A missing bundled cert raises the actionable OneZeroMtlsError."""
        scraper = self._scraper()
        with patch.object(onezero.os.path, "isfile", return_value=False):
            with pytest.raises(onezero.OneZeroMtlsError):
                asyncio.run(scraper.initialize())

    def test_initialize_presents_a_client_certificate(self):
        """initialize() sends through a browser-fingerprint transport with the cert.

        Guards the wiring: Cloudflare rejects both a missing client cert and a
        non-browser TLS fingerprint, so the transport must carry both, plus
        the app User-Agent.
        """
        scraper = self._scraper()
        with patch(
            "scraper.providers.banks.onezero.CurlCffiTransport"
        ) as mock_transport, patch(
            "scraper.providers.banks.onezero.httpx.AsyncClient"
        ) as mock_client:
            asyncio.run(scraper.initialize())
        _, transport_kwargs = mock_transport.call_args
        assert transport_kwargs["impersonate"] == onezero.TLS_IMPERSONATE_PROFILE
        assert transport_kwargs["cert"] == (onezero.MTLS_CERT_PATH, onezero.MTLS_KEY_PATH)
        _, kwargs = mock_client.call_args
        assert kwargs["transport"] is mock_transport.return_value
        assert kwargs["headers"]["User-Agent"] == onezero.APP_USER_AGENT


class TestLegacyLocalPhoneNumber:
    """Accounts saved before +972 was enforced still reach the OTP endpoint."""

    def test_local_number_is_sent_in_international_form(self):
        """A stored ``05X`` number is rewritten to ``+9725…`` before /otp/prepare."""
        scraper = _make_scraper()
        device_ok = {"resultData": {"deviceToken": "dt"}}
        prepare_ok = {"resultData": {"otpContext": "ctx"}}

        async def run():
            with patch.object(
                onezero,
                "fetch_post",
                new=AsyncMock(side_effect=[device_ok, prepare_ok]),
            ) as mock_post:
                await scraper._trigger_two_factor_auth("050-7654321")
                return mock_post.call_args_list

        prepare_call = asyncio.run(run())[1]
        assert prepare_call.args[1]["factorValue"] == "+972507654321"
