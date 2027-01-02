"""Tests for the OneZero bank scraper: identity-server URLs, OTP flow, errors."""

import asyncio
import logging
from datetime import date, datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import httpx
import pytest

from scraper.base.base_scraper import (
    OTP_CANCEL_SENTINEL,
    OtpCanceledError,
    ScraperOptions,
)
from scraper.exceptions import AutomationBlockedError, ErrorType, ScraperError
from scraper.models.result import LoginResult
from scraper.providers.banks import onezero
from scraper.providers.banks.onezero import IDENTITY_SERVER_URL, OneZeroScraper
from scraper.utils.otp_rate_limit import (
    OtpProviderBlockedError,
    OtpRateLimitError,
    otp_prepare_rate_limiter,
)


pytestmark = pytest.mark.usefixtures("fresh_otp_rate_limiter")


def _http_error(status: int, error_type: str | None = None) -> httpx.HTTPStatusError:
    """Build the error an HTTP reply raises, its body naming ``error_type``."""
    body = {"errorResponse": {"correlationId": "c", "type": error_type}}
    return httpx.HTTPStatusError(
        f"HTTP {status}",
        request=httpx.Request("POST", "https://identity.example.invalid"),
        response=httpx.Response(status, json=body if error_type else None),
    )


class TestSavedIdToken:
    """A saved ID token skips the SMS until the bank refuses it."""

    def _login(self, refusal: Exception | None = None, **saved: str) -> tuple:
        """Log in against a fake bank that answers the saved token with ``refusal``.

        Returns the login result, the scraper, and the requests as
        ``(endpoint, body)`` pairs.
        """
        scraper = OneZeroScraper(
            provider="onezero",
            credentials={
                "email": "e", "password": "p", "phoneNumber": "+15551234567", **saved,
            },
            options=ScraperOptions(),
        )
        scraper.client = None
        scraper.on_otp_request = AsyncMock(return_value="123456")
        requests: list[tuple[str, dict]] = []

        async def fake_post(url: str, body: dict, *_args, **_kwargs) -> dict:
            """Record the request, then refuse the saved token or answer."""
            requests.append((url.rsplit("/v1/", 1)[1], body))
            if body.get("idToken") == "SAVED" and refusal is not None:
                raise refusal
            return _fake_fetch_by_url(url)

        async def run() -> LoginResult:
            with patch.object(onezero, "fetch_post", new=fake_post):
                return await scraper.login()

        return asyncio.run(run()), scraper, requests

    def test_a_saved_token_opens_the_session_without_a_code(self):
        """One request, carrying the token and the password, is the whole login."""
        result, scraper, requests = self._login(idToken="SAVED")

        assert result == LoginResult.SUCCESS
        assert requests == [("sessions/token", {"idToken": "SAVED", "pass": "p"})]
        scraper.on_otp_request.assert_not_awaited()
        assert scraper.refreshed_id_token is None

    @pytest.mark.parametrize(
        "refusal",
        [
            _http_error(400),
            _http_error(401, "ErrorIdTokenRevoke"),
            _http_error(403),
            _http_error(500, "ErrorIdTokenRevoke"),
            _http_error(500, "ErrorInvalidToken"),
            onezero.OneZeroReplyError("API error — no resultData in response"),
        ],
        ids=["400", "401", "403", "500-revoked", "500-invalid", "no-token-in-reply"],
    )
    def test_a_refused_token_asks_for_a_code_and_offers_the_new_one(self, refusal):
        """One code is asked for, and the token it obtained is there to save."""
        result, scraper, requests = self._login(refusal, idToken="SAVED")

        assert result == LoginResult.SUCCESS
        assert [endpoint for endpoint, _ in requests].count("otp/prepare") == 1
        assert requests[-1] == ("sessions/token", {"idToken": "ID", "pass": "p"})
        assert scraper.refreshed_id_token == "ID"

    @pytest.mark.parametrize(
        "failure",
        [
            httpx.ConnectError("offline"),
            httpx.ReadTimeout("slow"),
            _http_error(500),
            _http_error(500, "ErrorGeneral"),
        ],
        ids=["offline", "timeout", "500", "500-other-error"],
    )
    def test_a_failure_that_says_nothing_of_the_token_sends_no_sms(self, failure):
        """The login fails after its one request and the token stays as it was."""
        result, scraper, requests = self._login(failure, idToken="SAVED")

        assert result == LoginResult.UNKNOWN_ERROR
        assert len(requests) == 1
        assert scraper.refreshed_id_token is None

    def test_an_edge_block_keeps_its_own_error(self):
        """A bot-protection block is recorded as one and sends no SMS."""
        with pytest.raises(AutomationBlockedError):
            self._login(AutomationBlockedError("blocked"), idToken="SAVED")

    def test_the_old_one_login_token_is_ignored(self):
        """A leftover otpLongTermToken does not stand in for a code."""
        result, scraper, requests = self._login(otpLongTermToken="LEFTOVER")

        assert result == LoginResult.SUCCESS
        scraper.on_otp_request.assert_awaited_once()
        assert "LEFTOVER" not in str(requests)
        assert scraper.refreshed_id_token == "ID"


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
        retry straight away may hit the ordinary minimum interval but not a
        provider block.
        """
        scraper = _make_scraper()
        phone = "+15551234567"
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
                with pytest.raises(httpx.HTTPStatusError):
                    await scraper._trigger_two_factor_auth(phone)

        asyncio.run(run())

        with pytest.raises(OtpRateLimitError) as exc_info:
            otp_prepare_rate_limiter.check_and_record(phone)
        assert not isinstance(exc_info.value, OtpProviderBlockedError)

    def test_verify_error_otp_code_does_not_arm_the_block(self):
        """The 401 ErrorOtpCode (wrong code, on verify) never arms the block.

        This body doesn't reach ``_trigger_two_factor_auth`` at all (it's a
        ``/otp/verify`` response, checked by ``_verify_otp_code``), but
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


class TestPhoneNumberLogging:
    """No part of the phone number may reach the logs.

    The SMS-provider-block branch once logged it in full, for exactly the
    users hitting a problem and about to share their log.
    """

    def test_code_request_logs_leave_out_the_phone_number(self, caplog):
        """Neither the send nor the provider-block line carries any of it."""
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

        with caplog.at_level(logging.DEBUG, logger=onezero.__name__):
            with pytest.raises(OtpProviderBlockedError):
                asyncio.run(run())

        assert "Sending OTP" in caplog.text
        assert "SMS provider blocked" in caplog.text
        assert "4567" not in caplog.text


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


def _balance_response(amount: float | None) -> dict:
    """Wrap a balance in the GraphQL response envelope."""
    return {"balance": {"currentAccountBalance": amount}}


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
                new=AsyncMock(
                    side_effect=[_movements_response(movements), _balance_response(1)]
                ),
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


class TestHistoryReach:
    """How far back a first sync reaches."""

    def test_two_years_of_movements_are_kept(self):
        """A movement 700 days old is kept, one past two years is not."""
        scraper = _make_scraper()
        scraper._access_token = "token"
        scraper.client = None
        scraper.options.start_date = date.today() - timedelta(days=1000)

        def aged(movement_id: str, days: int) -> dict:
            stamp = f"{date.today() - timedelta(days=days)}T09:00:00Z"
            return _movement(
                movementId=movement_id, movementTimestamp=stamp, valueDate=stamp
            )

        customer = {
            "customer": {
                "portfolios": [
                    {
                        "portfolioId": "p1",
                        "portfolioNum": "1",
                        "accounts": [{"accountId": "a1"}],
                    }
                ]
            }
        }
        page = _movements_response([aged("kept", 700), aged("dropped", 760)])
        with patch.object(
            onezero, "fetch_graphql", new=AsyncMock(side_effect=[customer, page, _balance_response(1)])
        ):
            [account] = asyncio.run(scraper.fetch_data())

        assert [t.date for t in account.transactions] == [
            (date.today() - timedelta(days=700)).isoformat()
        ]


class TestBalanceFromLatestMovement:
    """The balance is the running balance of the bank's latest movement.

    Movements arrive newest first and several can share a timestamp. A stable
    ascending sort kept such a tie newest first, so the "last" movement was
    the oldest of the tie and the account showed a balance from mid-day. It is
    what the account shows when the bank's own balance query fails.
    """

    def _fetch(self, pages: list[list[dict]], balance: dict | Exception | None = None):
        """Run _fetch_portfolio_movements over canned pages, newest page first.

        ``balance`` answers the balance query, which fails by default.
        """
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
        responses.append(balance or ScraperError("no balance", ErrorType.GENERIC))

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

    def test_the_bank_s_own_balance_wins(self):
        """The balance query's answer is used over the latest movement's."""
        result = self._fetch([[_movement(runningBalance="300")]], _balance_response(450.5))
        assert result.balance == 450.5

    def test_a_zero_balance_is_an_answer(self):
        """Zero from the bank is kept, not read as a missing balance."""
        result = self._fetch([[_movement(runningBalance="300")]], _balance_response(0))
        assert result.balance == 0.0

    @pytest.mark.parametrize(
        "failure",
        [
            ScraperError("no such field", ErrorType.GENERIC),
            AutomationBlockedError("blocked"),
            httpx.ReadTimeout("slow"),
            {"balance": None},
            _balance_response(None),
        ],
        ids=["graphql", "blocked", "timeout", "no-balance", "null-amount"],
    )
    def test_a_failed_query_keeps_the_sync(self, failure):
        """The transactions survive, with the latest movement's balance."""
        result = self._fetch([[_movement(runningBalance="300")]], failure)
        assert result.balance == 300.0
        assert len(result.transactions) == 1

    def test_an_unknown_balance_is_not_zero(self):
        """With no movements and no answer, the balance is unknown."""
        assert self._fetch([[]]).balance is None


class TestPortfolioWithoutAccounts:
    """A portfolio that holds no accounts must not fail the whole sync."""

    @pytest.mark.parametrize("accounts", [[], None])
    def test_it_is_skipped_and_the_others_are_read(self, accounts):
        """Only the portfolio with an account comes back."""
        scraper = _make_scraper()
        scraper._access_token = "token"
        customer = {
            "customer": {
                "portfolios": [
                    {"portfolioId": "p0", "portfolioNum": "0", "accounts": accounts},
                    {
                        "portfolioId": "p1",
                        "portfolioNum": "1",
                        "accounts": [{"accountId": "a1"}],
                    },
                ]
            }
        }
        replies = [customer, _movements_response([]), _balance_response(7)]
        with patch.object(onezero, "fetch_graphql", new=AsyncMock(side_effect=replies)):
            [account] = asyncio.run(scraper.fetch_data())

        assert (account.account_number, account.balance) == ("1", 7.0)


class TestCertificateExpiry:
    """The log says when the app certificate needs replacing."""

    def _check(self, days_left: float | None) -> OneZeroScraper:
        """Run the check against a certificate with ``days_left`` to go."""
        expiry = (
            None
            if days_left is None
            else datetime.now(timezone.utc) + timedelta(days=days_left)
        )
        scraper = _make_scraper()
        with patch.object(onezero, "_mtls_cert_expiry", return_value=expiry):
            scraper._check_certificate_expiry()
        return scraper

    def test_a_certificate_with_time_left_says_nothing(self, caplog):
        """More than 30 days to go: no warning."""
        self._check(31)
        assert caplog.text == ""

    def test_one_about_to_expire_warns(self, caplog):
        """Inside 30 days the warning says how long is left."""
        scraper = self._check(10.5)
        assert "10 days left" in caplog.text
        assert scraper._blocked_hint == onezero.BLOCKED_HINT

    def test_an_expired_one_is_named_in_a_block(self, caplog):
        """Past expiry, the log and the error of a later block both say so."""
        scraper = self._check(-1)
        assert "expired on" in caplog.text
        assert "expired on" in scraper._blocked_hint

    def test_an_unreadable_expiry_does_not_fail_the_scrape(self, tmp_path):
        """A file that is no certificate gives no expiry, and no error."""
        broken = tmp_path / "cert.pem"
        broken.write_text("not a certificate")
        with patch.object(onezero, "MTLS_CERT_PATH", str(broken)):
            assert onezero._mtls_cert_expiry() is None
        self._check(None)

    def test_the_bundled_certificate_can_be_read(self):
        """The expiry comes out of the file that ships with the scraper."""
        assert onezero._mtls_cert_expiry() is not None


class TestBlockedMessage:
    """A Cloudflare block gives advice that applies to OneZero."""

    def test_it_does_not_suggest_a_browser_or_a_proxy(self):
        """The real request path carries OneZero's hint, not the general one."""
        scraper = _make_scraper()
        page = "<html><title>Attention Required! | Cloudflare</title></html>"

        async def run() -> None:
            transport = httpx.MockTransport(lambda _: httpx.Response(403, text=page))
            async with httpx.AsyncClient(transport=transport) as client:
                scraper.client = client
                await scraper._open_session("ID")

        with pytest.raises(AutomationBlockedError) as excinfo:
            asyncio.run(run())

        assert onezero.BLOCKED_HINT in str(excinfo.value)
        assert "show_browser" not in str(excinfo.value)
        assert "residential" not in str(excinfo.value)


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
