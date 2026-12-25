"""Fixtures shared by the scraper tests."""

from collections.abc import Generator

import pytest

from scraper.utils.otp_rate_limit import otp_prepare_rate_limiter


@pytest.fixture
def fresh_otp_rate_limiter() -> Generator[None, None, None]:
    """Empty the process-wide code-request limiter before and after a test."""
    otp_prepare_rate_limiter.reset()
    yield
    otp_prepare_rate_limiter.reset()
