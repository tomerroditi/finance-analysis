import logging
import os
import re
from datetime import date, datetime, timedelta, timezone
from typing import Optional

import httpx
from cryptography import x509

from backend.utils.phone_numbers import normalize_israeli_mobile
from scraper.base import OTP_CANCEL_SENTINEL, ApiScraper, OtpCanceledError
from scraper.exceptions import InvalidOtpError, ScraperError
from scraper.models.account import AccountResult
from scraper.models.result import LoginResult
from scraper.models.transaction import Transaction, TransactionStatus, TransactionType
from scraper.utils.curl_transport import CurlCffiTransport
from scraper.utils.dates import utc_to_israel_date_str
from scraper.utils.fetch import fetch_graphql, fetch_post
from scraper.utils.otp_rate_limit import (
    OTP_PROVIDER_BLOCKED_MESSAGE,
    OtpProviderBlockedError,
    otp_prepare_rate_limiter,
)

logger = logging.getLogger(__name__)

HEBREW_WORDS_REGEX = re.compile(r"[\u0590-\u05FF][\u0590-\u05FF\"'\-_ /\\]*[\u0590-\u05FF]")

IDENTITY_SERVER_URL = "https://identity.tfd-bank.com/v1"

GRAPHQL_API_URL = "https://mobile.tfd-bank.com/mobile-graph/graphql"

# OneZero's API edge is behind Cloudflare mTLS (see OneZeroScraper's docstring
# and .claude/rules/onezero_mtls.md): without a client certificate every
# request — including the pre-login device-token call — is 403'd by Cloudflare
# before it reaches OneZero. The certificate is bundled in the OneZero app and
# shared across all installs, so it is extracted once and vendored here beside
# this module. These are the two extracted PEM files.
_MTLS_DIR = os.path.join(os.path.dirname(__file__), "onezero_mtls")
MTLS_CERT_PATH = os.path.join(_MTLS_DIR, "mtls_cert.pem")
MTLS_KEY_PATH = os.path.join(_MTLS_DIR, "mtls_key.key")

# Actionable message shown when the bundled certificate is missing. Surfacing
# this instead of the opaque Cloudflare 403 is the difference between
# "re-extract the cert" and a day of head-scratching.
MTLS_MISSING_MESSAGE = (
    "OneZero requires a mutual-TLS client certificate that is not bundled at "
    f"{_MTLS_DIR}. Re-extract it from the OneZero app — see "
    ".claude/rules/onezero_mtls.md."
)

# How long before the certificate expires the log starts to warn.
MTLS_EXPIRY_WARNING_DAYS = 30

BLOCKED_HINT = (
    "Showing the browser or using a proxy does not help: OneZero is reached "
    "without a browser. Try again later. If it keeps failing, the app "
    "certificate, connection fingerprint or app version needs updating — see "
    ".claude/rules/onezero_mtls.md."
)

# Since ~2026-10 Cloudflare also rejects non-browser TLS fingerprints, so a
# plain httpx handshake is 403'd even with the certificate. Measured
# 2026-11-28: the Safari-iOS handshake plus the app-style User-Agent plus the
# client certificate passes; Chrome/Firefox/Edge profiles, and Safari without
# the certificate, do not. Re-measure these if the 403 returns.
TLS_IMPERSONATE_PROFILE = "safari184_ios"
APP_USER_AGENT = "ONEZEROIL/4.4.2(530) Lokalize/1 Pixel MTLS"


class OneZeroMtlsError(Exception):
    """Raised when OneZero's mTLS client certificate is unavailable.

    OneZero cannot be scraped without the Cloudflare-issued client
    certificate; this is raised during ``initialize`` so the failure names
    the real cause and points at the extraction runbook rather than letting
    the scrape proceed into an opaque Cloudflare 403.
    """


class OneZeroReplyError(Exception):
    """The bank answered, but without the value the request was for."""


GET_CUSTOMER = """
query GetCustomer {
  customer {
    __typename
    customerId
    userId
    idType
    idNumber
    hebrewFirstName
    hebrewLastName
    latinFirstName
    latinLastName
    dateOfBirth
    lastLoginDate
    userEmail
    gender
    portfolioRelations {
      __typename
      customerId
      customerRole
      portfolioId
      initiator
      relationToInitiator
      status
    }
    portfolios {
      __typename
      ...Portfolio
    }
    status
  }
}
fragment Portfolio on Portfolio {
  __typename
  accounts {
    __typename
    accountId
    accountType
    closingDate
    currency
    openingDate
    status
    subType
  }
  activationDate
  bank
  baseCurrency
  branch
  club
  clubDescription
  iban
  imageURL
  isJointAccount
  partnerName {
    __typename
    partnerFirstName
    partnerLastName
  }
  portfolioId
  portfolioNum
  portfolioType
  status
  subType
  onboardingCompleted
}
"""

GET_ACCOUNT_BALANCE = """
query GetAccountBalance($portfolioId: String!, $accountId: String!) {
  balance(portfolioId: $portfolioId, accountId: $accountId) {
    currentAccountBalance
  }
}
"""

GET_MOVEMENTS = """query GetMovements(
  $portfolioId: String!
  $accountId: String!
  $pagination: PaginationInput!
  $language: BffLanguage!
) {
  movements(
    portfolioId: $portfolioId
    accountId: $accountId
    pagination: $pagination
    language: $language
  ) {
    __typename
    ...MovementsFragment
  }
}
fragment TransactionInstrumentAmountFragment on TransactionInstrumentAmount {
  __typename
  instrumentAmount
  instrumentSymbol
  instrumentType
}
fragment CounterPartyReferenceFragment on CounterPartyReference {
  __typename
  bankId
  bic
  branchCode
  id
  name
  type
}
fragment BaseTransactionFragment on BaseTransaction {
  __typename
  accountId
  betweenOwnAccounts
  bookDate
  calculatedStatus
  chargeAmount {
    __typename
    ...TransactionInstrumentAmountFragment
  }
  clearingSystem
  counterParty {
    __typename
    ...CounterPartyReferenceFragment
  }
  currentPaymentNumber
  direction
  domainType
  isReversal
  method
  originalAmount {
    __typename
    ...TransactionInstrumentAmountFragment
  }
  portfolioId
  totalPaymentsCount
  transactionId
  transactionType
  valueDate
}
fragment CategoryFragment on Category {
  __typename
  categoryId
  dataSource
  subCategoryId
}
fragment RecurrenceFragment on Recurrence {
  __typename
  dataSource
  isRecurrent
}
fragment TransactionEnrichmentFragment on TransactionEnrichment {
  __typename
  categories {
    __typename
    ...CategoryFragment
  }
  recurrences {
    __typename
    ...RecurrenceFragment
  }
}
fragment TransactionEventMetadataFragment on TransactionEventMetadata {
  __typename
  correlationId
  processingOrder
}
fragment CounterPartyTransferData on CounterPartyTransfer {
  __typename
  accountId
  bank_id
  branch_code
  counter_party_name
}
fragment BankTransferDetailsData on BankTransferDetails {
  __typename
  ... on CashBlockTransfer {
    counterParty {
      __typename
      ...CounterPartyTransferData
    }
    transferDescriptionKey
  }
  ... on RTGSReturnTransfer {
    transferDescriptionKey
  }
  ... on RTGSTransfer {
    transferDescriptionKey
  }
  ... on SwiftReturnTransfer {
    transferConversionRate
    transferDescriptionKey
  }
  ... on SwiftTransfer {
    transferConversionRate
    transferDescriptionKey
  }
  ... on Transfer {
    counterParty {
      __typename
      ...CounterPartyTransferData
    }
    transferDescriptionKey
  }
}
fragment CategoryData on Category {
  __typename
  categoryId
  dataSource
  subCategoryId
}
fragment RecurrenceData on Recurrence {
  __typename
  dataSource
  isRecurrent
}
fragment CardDetailsData on CardDetails {
  __typename
  ... on CardCharge {
    book_date
    cardDescriptionKey
  }
  ... on CardChargeFCY {
    book_date
    cardConversionRate
    cardDescriptionKey
    cardFCYAmount
    cardFCYCurrency
  }
  ... on CardMonthlySettlement {
    cardDescriptionKey
  }
  ... on CardRefund {
    cardDescriptionKey
  }
  ... on CashBlockCardCharge {
    cardDescriptionKey
  }
}
fragment CashDetailsData on CashDetails {
  __typename
  ... on CashWithdrawal {
    cashDescriptionKey
  }
  ... on CashWithdrawalFCY {
    FCYAmount
    FCYCurrency
    cashDescriptionKey
    conversionRate
  }
}
fragment ChequesDetailsData on ChequesDetails {
  __typename
  ... on CashBlockChequeDeposit {
    bookDate
    chequesDescriptionKey
  }
  ... on ChequeDeposit {
    bookDate
    chequesDescriptionKey
  }
  ... on ChequeReturn {
    bookDate
    chequeReturnReason
    chequesDescriptionKey
  }
  ... on ChequeWithdrawal {
    chequesDescriptionKey
  }
}
fragment DefaultDetailsData on DefaultDetails {
  __typename
  ... on DefaultWithTransaction {
    defaultDescriptionKey
  }
  ... on DefaultWithoutTransaction {
    categories {
      __typename
      ...CategoryData
    }
    defaultDescriptionKey
  }
}
fragment FeeDetailsData on FeeDetails {
  __typename
  ... on GeneralFee {
    feeDescriptionKey
  }
}
fragment LoanDetailsData on LoanDetails {
  __typename
  ... on FullPrePayment {
    loanDescriptionKey
  }
  ... on Initiate {
    loanDescriptionKey
  }
  ... on MonthlyPayment {
    loanDescriptionKey
    loanPaymentNumber
    loanTotalPaymentsCount
  }
  ... on PartialPrePayment {
    loanDescriptionKey
  }
}
fragment MandateDetailsData on MandateDetails {
  __typename
  ... on MandatePayment {
    mandateDescriptionKey
  }
  ... on MandateReturnPayment {
    mandateDescriptionKey
  }
}
fragment SavingsDetailsData on SavingsDetails {
  __typename
  ... on FullSavingsWithdrawal {
    savingsDescriptionKey
  }
  ... on MonthlySavingsDeposit {
    savingsDepositNumber
    savingsDescriptionKey
    savingsTotalDepositCount
  }
  ... on PartialSavingsWithdrawal {
    savingsDescriptionKey
  }
  ... on SavingsClosing {
    savingsDescriptionKey
  }
  ... on SavingsDeposit {
    savingsDescriptionKey
  }
  ... on SavingsInterest {
    savingsDescriptionKey
  }
  ... on SavingsPenalty {
    savingsDescriptionKey
  }
  ... on SavingsTax {
    savingsDescriptionKey
  }
}
fragment SubscriptionDetailsData on SubscriptionDetails {
  __typename
  ... on SubscriptionPayment {
    subscriptionDescriptionKey
  }
  ... on SubscriptionReturnPayment {
    subscriptionDescriptionKey
  }
}
fragment TransactionsDetailsData on TransactionDetails {
  __typename
  ... on BankTransfer {
    bank_transfer_details {
      __typename
      ...BankTransferDetailsData
    }
    book_date
    categories {
      __typename
      ...CategoryData
    }
    recurrences {
      __typename
      ...RecurrenceData
    }
    value_date
  }
  ... on Card {
    card_details {
      __typename
      ...CardDetailsData
    }
    categories {
      __typename
      ...CategoryData
    }
    recurrences {
      __typename
      ...RecurrenceData
    }
    value_date
  }
  ... on Cash {
    cash_details {
      __typename
      ...CashDetailsData
    }
    categories {
      __typename
      ...CategoryData
    }
    recurrences {
      __typename
      ...RecurrenceData
    }
    value_date
  }
  ... on Cheques {
    categories {
      __typename
      ...CategoryData
    }
    chequesDetails {
      __typename
      ...ChequesDetailsData
    }
    recurrences {
      __typename
      ...RecurrenceData
    }
    valueDate
    referenceNumber
    frontImageUrl
    backImageUrl
  }
  ... on Default {
    default_details {
      __typename
      ...DefaultDetailsData
    }
    recurrences {
      __typename
      ...RecurrenceData
    }
    value_date
  }
  ... on Fee {
    categories {
      __typename
      ...CategoryData
    }
    fee_details {
      __typename
      ...FeeDetailsData
    }
    value_date
  }
  ... on Loans {
    categories {
      __typename
      ...CategoryData
    }
    loan_details {
      __typename
      ...LoanDetailsData
    }
    recurrences {
      __typename
      ...RecurrenceData
    }
    value_date
  }
  ... on Mandate {
    categories {
      __typename
      ...CategoryData
    }
    mandate_details {
      __typename
      ...MandateDetailsData
    }
    recurrences {
      __typename
      ...RecurrenceData
    }
    value_date
  }
  ... on Savings {
    categories {
      __typename
      ...CategoryData
    }
    recurrences {
      __typename
      ...RecurrenceData
    }
    savings_details {
      __typename
      ...SavingsDetailsData
    }
    value_date
  }
  ... on SubscriptionTransaction {
    categories {
      __typename
      ...CategoryData
    }
    recurrences {
      __typename
      ...RecurrenceData
    }
    subscription_details {
      __typename
      ...SubscriptionDetailsData
    }
    value_date
  }
}
fragment TransactionFragment on Transaction {
  __typename
  baseTransaction {
    __typename
    ...BaseTransactionFragment
  }
  enrichment {
    __typename
    ...TransactionEnrichmentFragment
  }
  metadata {
    __typename
    ...TransactionEventMetadataFragment
  }
  referenceNumber
  transactionDetails {
    __typename
    ...TransactionsDetailsData
  }
}
fragment MovementFragment on Movement {
  __typename
  accountId
  bankCurrencyAmount
  bookingDate
  conversionRate
  creditDebit
  description
  isReversed
  linkTransaction {
    __typename
    ...TransactionFragment
  }
  movementAmount
  movementCurrency
  movementId
  movementReversedId
  movementTimestamp
  movementType
  portfolioId
  runningBalance
  transaction {
    __typename
    ...TransactionFragment
  }
  valueDate
}
fragment PaginationFragment on Pagination {
  __typename
  cursor
  hasMore
}
fragment MovementsFragment on Movements {
  __typename
  isRunningBalanceInSync
  movements {
    __typename
    ...MovementFragment
  }
  pagination {
    __typename
    ...PaginationFragment
  }
}"""


def _mtls_cert_expiry() -> Optional[datetime]:
    """Read when the vendored client certificate expires.

    Returns
    -------
    datetime or None
        The expiry in UTC, or None when the file cannot be read as a
        certificate: the check only warns, so it never fails a scrape.
    """
    try:
        with open(MTLS_CERT_PATH, "rb") as cert_file:
            return x509.load_pem_x509_certificate(cert_file.read()).not_valid_after_utc
    except (OSError, ValueError) as error:
        logger.warning("Could not read the OneZero certificate's expiry: %s", error)
        return None


def _movement_date_str(movement: dict) -> str:
    """Israel-local ``YYYY-MM-DD`` date a movement is recorded under.

    The stored ``Transaction.date`` and the start-date window filter must
    agree on a basis. They didn't: the filter compared UTC calendar dates
    while the stored value was Israel-local, so anything transacted between
    midnight and 02:00/03:00 Israel time carried a UTC date one day earlier
    and was dropped whenever the window opened on that day.

    Parameters
    ----------
    movement : dict
        Raw GraphQL movement record.

    Returns
    -------
    str
        Israel-local date string.
    """
    raw = movement.get("valueDate") or movement["movementTimestamp"]
    return utc_to_israel_date_str(raw)


def _sanitize_hebrew(text: str) -> str:
    """Clean Hebrew strings that use LTR override characters.

    OneZero Hebrew strings are reversed with a unicode control character (U+202D)
    that forces display in LTR order. This function removes the control character
    and reverses Hebrew substrings to restore natural reading order.

    Parameters
    ----------
    text : str
        The raw text that may contain LTR override characters.

    Returns
    -------
    str
        Sanitized text with Hebrew substrings in correct order.
    """
    if "\u202d" not in text:
        return text.strip()

    plain_string = text.replace("\u202d", "").strip()
    hebrew_matches = list(HEBREW_WORDS_REGEX.finditer(plain_string))
    ranges_to_reverse = [
        (m.start(), m.start() + len(m.group())) for m in hebrew_matches
    ]

    out: list[str] = []
    index = 0

    for start, end in ranges_to_reverse:
        out.append(plain_string[index:start])
        index = start
        reversed_segment = plain_string[start:end][::-1]
        out.append(reversed_segment)
        index = end

    out.append(plain_string[index:])

    return "".join(out)


def _extract_result_data(response: dict, key: str) -> any:
    """Extract a value from an API response's ``resultData``.

    Raises a descriptive error when the response indicates failure or
    the expected key is missing, instead of a bare ``KeyError``.

    Parameters
    ----------
    response : dict
        The parsed JSON response from the One Zero API.
    key : str
        The key to extract from ``resultData``.

    Returns
    -------
    any
        The value at ``response["resultData"][key]``.

    Raises
    ------
    OneZeroReplyError
        If the response is missing ``resultData`` or the requested key.
    """
    if not isinstance(response, dict):
        raise OneZeroReplyError(
            f"Unexpected API response type: {type(response).__name__}"
        )

    result_data = response.get("resultData")
    if result_data is None:
        error_msg = response.get("errorMessage") or response.get("message") or ""
        error_code = response.get("errorCode") or response.get("resultCode") or ""
        detail = f" (code={error_code}, message={error_msg})" if error_code or error_msg else ""
        raise OneZeroReplyError(f"API error — no resultData in response{detail}")

    if key not in result_data:
        raise OneZeroReplyError(
            f"Missing '{key}' in resultData (keys: {list(result_data.keys())})"
        )

    return result_data[key]


def _is_token_rejection(error: Exception) -> bool:
    """Tell the bank refusing a saved ID token apart from not reaching the bank.

    Only a refusal is worth an SMS. After a dropped connection, a timeout or
    another server error the token is as good as it was, and a new code would
    go to a login that fails all the same.

    Parameters
    ----------
    error : Exception
        What opening the session raised.

    Returns
    -------
    bool
        True for an HTTP 400, 401 or 403, a body naming a revoked or invalid
        token (seen with HTTP 500 too), or a reply without the access token.
    """
    if isinstance(error, httpx.HTTPStatusError):
        body = error.response.text
        return (
            error.response.status_code in (400, 401, 403)
            or "ErrorIdTokenRevoke" in body
            or "ErrorInvalidToken" in body
        )
    return isinstance(error, OneZeroReplyError)


def _is_sms_provider_block(error: httpx.HTTPStatusError) -> bool:
    """Detect whether an HTTP error is the Twilio SMS-provider block.

    OneZero's identity server returns HTTP 503 with an ``ErrorOtpService``
    marker in the body when the SMS provider (Twilio) has temporarily
    blocked the phone number for too many code requests. This is distinct
    from a wrong-code ``ErrorOtpCode`` (401, on verify) or a generic
    server error (500) — only the ``ErrorOtpService`` marker should arm
    the rate limiter's circuit breaker.

    Parameters
    ----------
    error : httpx.HTTPStatusError
        The error raised by ``fetch_post`` for the ``/otp/prepare`` call.

    Returns
    -------
    bool
        True if the error's response body contains the ``ErrorOtpService``
        marker, False otherwise (including when no response is attached).
    """
    if error.response is None:
        return False
    return "ErrorOtpService" in (error.response.text or "")


def _is_invalid_otp_code(error: httpx.HTTPStatusError) -> bool:
    """Detect whether an HTTP error is OneZero rejecting the typed OTP code.

    ``/otp/verify`` answers a wrong or stale code with HTTP 401 and an
    ``ErrorOtpCode`` marker in the body. That is a user typo, not a broken
    account, so it gets its own category (``INVALID_OTP``) rather than being
    folded into ``GENERAL_ERROR`` alongside parsing bugs and outages.

    Parameters
    ----------
    error : httpx.HTTPStatusError
        The error raised by ``fetch_post`` for the ``/otp/verify`` call.

    Returns
    -------
    bool
        True if the response body carries the ``ErrorOtpCode`` marker.
    """
    if error.response is None:
        return False
    return "ErrorOtpCode" in (error.response.text or "")


class OneZeroScraper(ApiScraper):
    """Scraper for One Zero Bank (https://www.onezerbank.com).

    Uses the One Zero identity server for OTP-based authentication
    and GraphQL API for fetching transaction data.

    Mutual TLS
    ----------
    OneZero's API hosts (``identity.tfd-bank.com`` / ``mobile.tfd-bank.com``)
    sit behind **Cloudflare mTLS**: Cloudflare 403s any request that does not
    present a client certificate issued by its managed CA, *before* the
    request reaches OneZero — so even the pre-login device-token call fails.
    The mobile app ships this certificate bundled in its APK
    (``res/raw/mtls_cert.pem`` + ``res/raw/mtls_key.key``); it is shared
    across all installs (not per-device / per-account — subject is the generic
    ``O=One Zero`` org, carries no personal identifier, and is presented before
    login). We vendor the extracted PEMs beside this module (``onezero_mtls/``)
    and ``initialize`` builds an httpx client that presents them. When they are
    missing, ``initialize`` raises ``OneZeroMtlsError``.

    Full extraction/rotation runbook: ``.claude/rules/onezero_mtls.md``.
    """

    _otp_context: Optional[str] = None
    _access_token: Optional[str] = None
    # The ID token an SMS login obtained; None when a saved one was used. The
    # backend adapter saves it, so the next login needs no code.
    refreshed_id_token: Optional[str] = None
    _blocked_hint: str = BLOCKED_HINT

    async def initialize(self) -> None:
        """Create an mTLS-authenticated HTTP client.

        Builds an httpx client that presents the vendored Cloudflare client
        certificate (``MTLS_CERT_PATH`` / ``MTLS_KEY_PATH``) on every request.
        See the class docstring.

        Raises
        ------
        OneZeroMtlsError
            When the bundled certificate or key is absent — OneZero cannot be
            reached without them.
        """
        if not os.path.isfile(MTLS_CERT_PATH) or not os.path.isfile(MTLS_KEY_PATH):
            raise OneZeroMtlsError(MTLS_MISSING_MESSAGE)
        self._check_certificate_expiry()
        self.client = httpx.AsyncClient(
            transport=CurlCffiTransport(
                impersonate=TLS_IMPERSONATE_PROFILE,
                cert=(MTLS_CERT_PATH, MTLS_KEY_PATH),
            ),
            headers={"User-Agent": APP_USER_AGENT},
            follow_redirects=True,
        )

    def _check_certificate_expiry(self) -> None:
        """Warn when the client certificate has expired or soon will.

        An expired one does not stop the scrape, since the bank decides what
        it accepts, but a block that follows then names it as the likely cause.
        """
        expiry = _mtls_cert_expiry()
        if expiry is None:
            return
        remaining = expiry - datetime.now(timezone.utc)
        if remaining <= timedelta(0):
            expired = f"The OneZero app certificate expired on {expiry.date()}."
            logger.warning("%s Replace it: .claude/rules/onezero_mtls.md", expired)
            self._blocked_hint = f"{expired} {BLOCKED_HINT}"
        elif remaining <= timedelta(days=MTLS_EXPIRY_WARNING_DAYS):
            logger.warning(
                "The OneZero app certificate expires on %s (%d days left). "
                "Replace it before then: .claude/rules/onezero_mtls.md",
                expiry.date(),
                remaining.days,
            )

    async def _trigger_two_factor_auth(self, phone_number: str) -> dict:
        """Trigger OTP SMS to the user's phone number.

        Parameters
        ----------
        phone_number : str
            Full international phone number starting with '+'.

        Returns
        -------
        dict
            Result dict with 'success' key.

        Raises
        ------
        Exception
            If the phone number format is invalid.
        OtpRateLimitError
            If too many prepare requests have been made recently for this
            phone number (see ``scraper.utils.otp_rate_limit``).
        OtpProviderBlockedError
            If this prepare call is itself rejected by the SMS provider
            (Twilio) as blocked, or if a prior call already recorded such
            a block and the cooldown hasn't elapsed yet.
        """
        # Accounts saved before the +972 form was enforced may hold the local
        # 05X form, which the OTP endpoint rejects.
        phone_number = normalize_israeli_mobile(phone_number)
        if not phone_number.startswith("+"):
            raise Exception(
                "A full international phone number starting with + "
                "and a three digit country code is required"
            )

        otp_prepare_rate_limiter.check_and_record(phone_number)

        logger.debug("Fetching device token")
        device_token_response = await fetch_post(
            f"{IDENTITY_SERVER_URL}/devices/token",
            {"extClientId": "mobile", "os": "Android"},
            client=self.client,
            blocked_hint=self._blocked_hint,
        )
        device_token = _extract_result_data(device_token_response, "deviceToken")

        logger.debug("Sending OTP to the account's phone number")
        try:
            otp_prepare_response = await fetch_post(
                f"{IDENTITY_SERVER_URL}/otp/prepare",
                {
                    "factorValue": phone_number,
                    "deviceToken": device_token,
                    "otpChannel": "SMS_OTP",
                },
                client=self.client,
                blocked_hint=self._blocked_hint,
            )
        except httpx.HTTPStatusError as error:
            if not _is_sms_provider_block(error):
                raise
            logger.warning(
                "SMS provider blocked the account's phone number; arming cooldown"
            )
            otp_prepare_rate_limiter.record_provider_block(phone_number)
            raise OtpProviderBlockedError(OTP_PROVIDER_BLOCKED_MESSAGE) from error

        self._otp_context = _extract_result_data(otp_prepare_response, "otpContext")

        return {"success": True}

    async def resend_otp(self) -> None:
        """Re-issue the OTP SMS in place without restarting login.

        Re-runs the ``/otp/prepare`` flow for the credentials' phone number,
        which sends a fresh SMS and replaces ``self._otp_context`` with the
        new context. The subsequent ``/otp/verify`` (done by
        ``_verify_otp_code`` when the user submits the code) reads
        ``self._otp_context`` at call time, so the code the user reads from
        the new SMS matches the context it is verified against.

        This mutates only ``self._otp_context``; it does not touch the
        adapter's OTP event/code, so it is safe to call while the scraper
        coroutine is parked waiting for the user's code. The underlying
        prepare call is rate-limited (see
        ``scraper.utils.otp_rate_limit``), so rapid resends raise
        ``OtpRateLimitError`` instead of firing a burst of SMS messages.

        Raises
        ------
        Exception
            If ``phoneNumber`` is missing from the credentials.
        OtpRateLimitError
            If a prepare was issued for this phone too recently (see
            ``_trigger_two_factor_auth``).
        """
        phone_number = self.credentials.get("phoneNumber")
        if not phone_number:
            raise Exception(
                "phoneNumber is required to resend the verification code"
            )
        await self._trigger_two_factor_auth(phone_number)

    async def _verify_otp_code(self, otp_code: str) -> str:
        """Exchange an OTP code for the token that opens a session.

        Parameters
        ----------
        otp_code : str
            The OTP code received via SMS.

        Returns
        -------
        str
            The OTP token. It is good for one login and expires within the
            hour, so it is never saved.

        Raises
        ------
        Exception
            If triggerTwoFactorAuth was not called first.
        """
        if not self._otp_context:
            raise Exception(
                "triggerTwoFactorAuth was not called before the code was verified"
            )

        logger.debug("Requesting OTP token")
        try:
            otp_verify_response = await fetch_post(
                f"{IDENTITY_SERVER_URL}/otp/verify",
                {
                    "otpContext": self._otp_context,
                    "otpCode": otp_code,
                },
                client=self.client,
                blocked_hint=self._blocked_hint,
            )
        except httpx.HTTPStatusError as error:
            if _is_invalid_otp_code(error):
                raise InvalidOtpError(
                    "the verification code was rejected by the bank"
                ) from error
            raise
        return _extract_result_data(otp_verify_response, "otpToken")

    async def _resolve_otp_token(self) -> str:
        """Get an OTP token by sending a code and asking the user for it.

        Returns
        -------
        str
            The OTP token.

        Raises
        ------
        Exception
            If the phone number or the OTP callback is missing.
        """
        phone_number = self.credentials.get("phoneNumber")
        if not phone_number:
            raise Exception("phoneNumber is required to log in")

        if self.on_otp_request is None:
            raise Exception("on_otp_request callback is required to log in")

        logger.debug("Triggering OTP flow")
        await self._trigger_two_factor_auth(phone_number)

        otp_code = await self.on_otp_request()
        if otp_code == OTP_CANCEL_SENTINEL:
            # User aborted the 2FA prompt — end cleanly instead of POSTing the
            # sentinel to /otp/verify (which would be a wasted, failing call).
            raise OtpCanceledError(
                "Two-factor authentication canceled by the user"
            )

        return await self._verify_otp_code(otp_code)

    async def _request_id_token(self, otp_token: str) -> str:
        """Exchange the OTP token and login for a reusable ID token.

        Parameters
        ----------
        otp_token : str
            The OTP token.

        Returns
        -------
        str
            The ID token. The bank revokes the one it issued before.
        """
        logger.debug("Requesting id token")
        id_token_response = await fetch_post(
            f"{IDENTITY_SERVER_URL}/getIdToken",
            {
                "otpSmsToken": otp_token,
                "email": self.credentials["email"],
                "pass": self.credentials["password"],
                "pinCode": "",
            },
            client=self.client,
            blocked_hint=self._blocked_hint,
        )
        return _extract_result_data(id_token_response, "idToken")

    async def _open_session(self, id_token: str) -> None:
        """Exchange an ID token and the password for a session access token.

        Parameters
        ----------
        id_token : str
            The ID token, saved or just issued.
        """
        logger.debug("Requesting session token")
        session_token_response = await fetch_post(
            f"{IDENTITY_SERVER_URL}/sessions/token",
            {
                "idToken": id_token,
                "pass": self.credentials["password"],
            },
            client=self.client,
            blocked_hint=self._blocked_hint,
        )
        self._access_token = _extract_result_data(session_token_response, "accessToken")

    async def login(self) -> LoginResult:
        """Authenticate with One Zero Bank.

        Opens the session with the saved ID token. Without one, or when the
        bank refuses it, asks for an SMS code and obtains a new one.

        Returns
        -------
        LoginResult
            SUCCESS on successful authentication, UNKNOWN_ERROR on failure.

        Raises
        ------
        InvalidOtpError
            When the bank rejects the typed verification code, so the run is
            recorded as ``INVALID_OTP`` rather than a generic failure.
        AutomationBlockedError
            When the bank's edge refuses the client, whatever the token.
        """
        saved_id_token = self.credentials.get("idToken")
        if saved_id_token:
            try:
                await self._open_session(saved_id_token)
                return LoginResult.SUCCESS
            except ScraperError:
                raise
            except Exception as e:
                if not _is_token_rejection(e):
                    logger.error("Login failed: %s", e)
                    return self._fail_login(LoginResult.UNKNOWN_ERROR, e)
                logger.info("Saved ID token refused; asking for a new code")

        try:
            otp_token = await self._resolve_otp_token()
        except OtpCanceledError:
            logger.info("Login aborted: user canceled two-factor authentication")
            return self._fail_login(
                LoginResult.UNKNOWN_ERROR,
                "two-factor authentication canceled by the user",
            )
        except ScraperError:
            # Already classified (e.g. InvalidOtpError) — let scrape() record
            # its own error_type instead of flattening it to UNKNOWN_ERROR.
            raise
        except Exception as e:
            logger.error("Failed to resolve OTP token: %s", e)
            return self._fail_login(
                LoginResult.UNKNOWN_ERROR, f"could not obtain an OTP token — {e}"
            )

        try:
            # Kept before the session opens: the old token is already revoked.
            self.refreshed_id_token = await self._request_id_token(otp_token)
            await self._open_session(self.refreshed_id_token)
        except ScraperError:
            raise
        except Exception as e:
            logger.error("Login failed: %s", e)
            return self._fail_login(LoginResult.UNKNOWN_ERROR, e)

        return LoginResult.SUCCESS

    async def _fetch_balance(self, portfolio_id: str, account_id: str) -> Optional[float]:
        """Ask the bank for an account's current balance.

        Parameters
        ----------
        portfolio_id : str
            The portfolio holding the account.
        account_id : str
            The account.

        Returns
        -------
        float or None
            The balance, or None when the bank did not give one. That must not
            cost the sync its transactions, so the failure is only logged.
        """
        try:
            result = await fetch_graphql(
                GRAPHQL_API_URL,
                GET_ACCOUNT_BALANCE,
                variables={"portfolioId": portfolio_id, "accountId": account_id},
                extra_headers={"authorization": f"Bearer {self._access_token}"},
                client=self.client,
                blocked_hint=self._blocked_hint,
            )
            return float(result["balance"]["currentAccountBalance"])
        except (ScraperError, httpx.HTTPError, KeyError, TypeError, ValueError) as error:
            logger.warning(
                "Balance query failed (%s); using the latest movement's balance",
                type(error).__name__,
            )
            return None

    async def _fetch_portfolio_movements(
        self, portfolio: dict, start_date: date
    ) -> AccountResult:
        """Fetch movements for a single portfolio via GraphQL.

        Parameters
        ----------
        portfolio : dict
            Portfolio data containing 'portfolioId', 'portfolioNum', and 'accounts'.
        start_date : date
            Earliest date for which to include movements.

        Returns
        -------
        AccountResult
            Account result with transactions and balance.
        """
        account = portfolio["accounts"][0]
        cursor = None
        newest_first: list[dict] = []

        auth_headers = {"authorization": f"Bearer {self._access_token}"}

        # Hard cap: a cursor that never terminates must not spin forever.
        for _page_num in range(200):
            logger.debug(
                "Fetching transactions for account %s...",
                portfolio["portfolioNum"],
            )
            result = await fetch_graphql(
                GRAPHQL_API_URL,
                GET_MOVEMENTS,
                variables={
                    "portfolioId": portfolio["portfolioId"],
                    "accountId": account["accountId"],
                    "language": "HEBREW",
                    "pagination": {
                        "cursor": cursor,
                        "limit": 50,
                    },
                },
                extra_headers=auth_headers,
                client=self.client,
                blocked_hint=self._blocked_hint,
            )

            movements_data = result["movements"]
            newest_first.extend(movements_data["movements"])
            pagination = movements_data["pagination"]
            cursor = pagination["cursor"]

            if not pagination["hasMore"]:
                break

            if newest_first and (
                date.fromisoformat(_movement_date_str(newest_first[-1])) < start_date
            ):
                break

        # The API lists movements newest first, and several can share one
        # timestamp. The bank's own order breaks the tie, so the last
        # movement really is the latest and carries the current balance.
        movements = [
            m
            for _, m in sorted(
                enumerate(newest_first),
                key=lambda im: (
                    datetime.fromisoformat(im[1]["movementTimestamp"]),
                    -im[0],
                ),
            )
        ]

        # Filter to only include movements from start_date onwards, on the
        # same Israel-local basis the transaction date is stored with.
        matching_movements = [
            m
            for m in movements
            if date.fromisoformat(_movement_date_str(m)) >= start_date
        ]

        balance = await self._fetch_balance(
            portfolio["portfolioId"], account["accountId"]
        )
        if movements:
            running_balance = float(movements[-1]["runningBalance"])
            if balance is None:
                balance = running_balance
            elif abs(balance - running_balance) >= 0.01:
                logger.info("The bank's balance differs from its latest movement's")

        transactions = []
        for movement in matching_movements:
            enrichment = (movement.get("transaction") or {}).get("enrichment")
            has_installments = False
            if enrichment:
                recurrences = enrichment.get("recurrences") or []
                has_installments = any(r.get("isRecurrent") for r in recurrences)

            modifier = -1 if movement["creditDebit"] == "DEBIT" else 1
            amount = float(movement["movementAmount"]) * modifier

            transactions.append(
                Transaction(
                    type=(
                        TransactionType.INSTALLMENTS
                        if has_installments
                        else TransactionType.NORMAL
                    ),
                    status=TransactionStatus.COMPLETED,
                    identifier=movement["movementId"],
                    date=_movement_date_str(movement),
                    processed_date=utc_to_israel_date_str(movement["movementTimestamp"]),
                    original_amount=amount,
                    original_currency=movement["movementCurrency"],
                    charged_amount=amount,
                    charged_currency=movement["movementCurrency"],
                    description=_sanitize_hebrew(movement["description"]),
                )
            )

        return AccountResult(
            account_number=portfolio["portfolioNum"],
            transactions=transactions,
            balance=balance,
        )

    async def fetch_data(self) -> list[AccountResult]:
        """Fetch account data and transactions from One Zero Bank.

        Returns
        -------
        list[AccountResult]
            List of accounts with their transactions and balances.

        Raises
        ------
        Exception
            If login() was not called or failed.
        """
        if not self._access_token:
            raise Exception("login() was not called")

        # The query pages newest first and takes no date limit.
        default_start = date.today() - timedelta(days=2 * 365)
        start_date = self.options.start_date
        effective_start = max(default_start, start_date)

        auth_headers = {"authorization": f"Bearer {self._access_token}"}

        logger.debug("Fetching account list")
        result = await fetch_graphql(
            GRAPHQL_API_URL,
            GET_CUSTOMER,
            variables={},
            extra_headers=auth_headers,
            client=self.client,
            blocked_hint=self._blocked_hint,
        )

        # The GET_CUSTOMER query returns a singular `customer` object, but be
        # tolerant of an API that returns a list of customers.
        customer_data = result.get("customer")
        if isinstance(customer_data, list):
            customers = customer_data
        elif customer_data:
            customers = [customer_data]
        else:
            customers = []

        portfolios: list[dict] = []
        for customer in customers:
            customer_portfolios = customer.get("portfolios") or []
            portfolios.extend(customer_portfolios)

        accounts: list[AccountResult] = []
        for portfolio in portfolios:
            if not portfolio.get("accounts"):
                logger.info("Skipping a portfolio that has no accounts")
                continue
            account_result = await self._fetch_portfolio_movements(
                portfolio, effective_start
            )
            accounts.append(account_result)

        return accounts
