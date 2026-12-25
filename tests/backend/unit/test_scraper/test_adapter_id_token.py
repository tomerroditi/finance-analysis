"""Tests for saving OneZero's ID token once a scrape ends."""

import asyncio
import logging
from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from backend.errors import EntityNotFoundException
from backend.scraper.adapter import ScraperAdapter


def _adapter() -> ScraperAdapter:
    """Build an adapter with representative OneZero credentials."""
    return ScraperAdapter(
        "banks", "onezero", "Acc",
        {"email": "e", "password": "p", "phoneNumber": "+1"},
        date.today(), 1,
    )


def _save(repo: MagicMock, token: str | None) -> None:
    """Hand the adapter a scraper holding ``token``, saving through ``repo``."""
    with patch(
        "backend.scraper.adapter.CredentialsRepository", return_value=repo
    ), patch("backend.scraper.adapter.get_db_context") as mock_ctx:
        mock_ctx.return_value.__exit__.return_value = False
        _adapter()._save_id_token(SimpleNamespace(refreshed_id_token=token))


class TestSaveIdToken:
    """The token an SMS login obtained is saved for the next one."""

    def test_saves_the_token_with_the_login_it_belongs_to(self, caplog):
        """The repository gets both, and the log never shows the token."""
        repo = MagicMock()
        with caplog.at_level(logging.DEBUG):
            _save(repo, "SECRET-TOKEN")

        repo.save_id_token.assert_called_once_with(
            "banks", "onezero", "Acc", "SECRET-TOKEN", email="e"
        )
        assert "SECRET-TOKEN" not in caplog.text

    def test_nothing_new_writes_nothing(self):
        """A login that used the saved token leaves it alone."""
        repo = MagicMock()
        _save(repo, None)
        repo.save_id_token.assert_not_called()

    @pytest.mark.parametrize(
        "error", [EntityNotFoundException("gone"), RuntimeError("keyring locked")]
    )
    def test_a_failed_save_does_not_fail_the_scrape(self, error):
        """A disconnected account or a keyring error is only logged."""
        repo = MagicMock()
        repo.save_id_token.side_effect = error
        _save(repo, "TOKEN")
        repo.save_id_token.assert_called_once()

    @pytest.mark.parametrize(
        "outcome",
        [
            {"return_value": SimpleNamespace(
                success=False, error_type="GENERIC", error_message="HTTP 500"
            )},
            {"side_effect": RuntimeError("the page closed")},
        ],
        ids=["reported-failure", "raised-error"],
    )
    def test_a_failed_scrape_still_saves_the_token(self, outcome):
        """Reading the account can fail after a login that cost an SMS."""
        adapter = _adapter()
        scraper = SimpleNamespace(
            scrape=AsyncMock(**outcome), refreshed_id_token="TOKEN"
        )
        adapter._create_scraper = lambda *_args: scraper
        with (
            patch.object(adapter, "_save_id_token") as save,
            patch.object(adapter, "_record_scraping_attempt"),
        ):
            asyncio.run(adapter.run())

        save.assert_called_once_with(scraper)
