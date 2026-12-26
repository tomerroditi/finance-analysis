"""Integration test: the scrape-launch route works through the real threadpool.

``POST /api/scraping/start`` is a synchronous FastAPI route, so Starlette runs
it in a threadpool worker thread with no running event loop. Launching the
scraper there with ``asyncio.create_task`` raised ``RuntimeError: no running
event loop`` and silently dropped the scrape (the ``coroutine 'ScraperAdapter.
run' was never awaited`` RuntimeWarning seen on a real OneZero scrape).

Unlike ``test_scraping_routes.py`` — which mocks ``ScrapingService`` wholesale
and so never exercises the launch — this test drives the real route and the
real ``ScrapingService.start_scraping_single`` through the ASGI stack, mocking
only the deep dependencies, and asserts the adapter's ``run()`` coroutine
actually executes on the scraper event loop.
"""

import asyncio
import threading
from contextlib import contextmanager
from unittest.mock import MagicMock, patch

import pytest

import backend.services.scraping_service as ss


@pytest.fixture
def scraper_loop():
    """Start the real scraper loop and stop it after the test.

    Route tests don't run the FastAPI lifespan, whose shutdown normally stops
    the loop, so the fixture does it.
    """
    yield ss.get_scraper_loop()
    asyncio.run(ss.shutdown_scraper_loop())


class TestScrapeLaunchRouteThroughThreadpool:
    """The synchronous launch route must schedule the scraper on the scraper loop."""

    def test_post_start_launches_scraper_from_sync_route(self, test_client, scraper_loop):
        """POST /api/scraping/start runs adapter.run() on the scraper loop."""
        ran = threading.Event()
        observed = {}

        async def fake_run():
            observed["loop"] = asyncio.get_running_loop()
            ran.set()

        mock_adapter = MagicMock()
        mock_adapter.process_id = 42
        mock_adapter.run = fake_run

        mock_creds_repo = MagicMock()
        mock_creds_repo.get_credentials.return_value = {"user": "x"}

        mock_history_repo = MagicMock()
        mock_history_repo.IN_PROGRESS = "in_progress"
        mock_history_repo.get_last_successful_scrape_date.return_value = None
        mock_history_repo.count_failures_reaching_back.return_value = 0
        mock_history_repo.record_scrape_start.return_value = 42

        @contextmanager
        def fake_db_context():
            yield MagicMock()

        with patch(
            "backend.services.scraping_service.CredentialsRepository",
            return_value=mock_creds_repo,
        ), patch(
            "backend.services.scraping_service.ScrapingHistoryRepository",
            return_value=mock_history_repo,
        ), patch(
            "backend.services.scraping_service.ScraperAdapter",
            return_value=mock_adapter,
        ), patch(
            "backend.services.scraping_service.is_2fa_required",
            return_value=False,
        ), patch(
            "backend.services.scraping_service.get_db_context",
            side_effect=fake_db_context,
        ):
            response = test_client.post(
                "/api/scraping/start",
                json={
                    "service": "banks",
                    "provider": "onezero",
                    "account": "Acc",
                },
            )

        assert response.status_code == 200
        assert response.json() == 42
        assert ran.wait(timeout=5), "adapter.run() never executed via the route"
        assert observed["loop"] is scraper_loop


class TestTypedCredentials:
    """Login details typed for one scrape."""

    def test_start_forwards_typed_credentials(self, test_client):
        """POST /api/scraping/start hands the typed details to the service."""
        service = MagicMock()
        service.start_scraping_single.return_value = 7
        with patch("backend.routes.scraping.ScrapingService", lambda db: service):
            response = test_client.post(
                "/api/scraping/start",
                json={
                    "service": "banks",
                    "provider": "leumi",
                    "account": "Acc",
                    "credentials": {"password": "typed"},
                },
            )

        assert response.json() == 7
        assert service.start_scraping_single.call_args.kwargs["credentials"] == {
            "password": "typed"
        }
