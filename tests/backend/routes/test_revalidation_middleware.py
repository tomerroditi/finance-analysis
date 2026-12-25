"""Tests for conditional reads (ETag / If-None-Match / 304)."""

import datetime as real_dt
import os
import shutil
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import backend.models  # noqa: F401 — registers every table on Base.metadata
from backend.config import AppConfig
from backend.database import get_engine, reset_engine_for
from backend.main import app
from backend.middleware import revalidation
from backend.models.base import Base
from backend.router_registry import ROUTERS
from backend.services.tagging_service import CategoriesTagsService

TRANSACTIONS = "/api/transactions/"
DEMO = {"X-FAD-Demo": "1"}


def _database_path(demo: bool = False) -> str:
    """Return the per-test database file of real or demo mode."""
    config = AppConfig()
    token = config.set_demo_mode(demo)
    try:
        return config.get_db_path()
    finally:
        config.reset_demo_mode(token)


@pytest.fixture
def client() -> TestClient:
    """Client over real files, one per mode: only a file has a version to tag."""
    for demo in (False, True):
        path = _database_path(demo)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        Base.metadata.create_all(get_engine(path))
    return TestClient(app)


def _spend(client: TestClient, description: str, headers: dict | None = None) -> None:
    """Write one cash transaction through the API."""
    response = client.post(
        TRANSACTIONS,
        headers=headers,
        json={
            "date": "2026-01-05",
            "description": description,
            "amount": -10,
            "account_name": "Wallet",
            "service": "cash",
        },
    )
    assert response.status_code == 200, response.text


def _ask_again(client: TestClient, previous, headers: dict | None = None):
    """Repeat a read the way a browser does, with the tag it was given."""
    return client.get(
        previous.request.url.path,
        headers={**(headers or {}), "If-None-Match": previous.headers["etag"]},
    )


def _descriptions(response) -> list[str]:
    """Descriptions of the listed transactions."""
    return [row["description"] for row in response.json()]


class TestRevalidation:
    """An unchanged read costs nothing; a changed one is never withheld."""

    def test_an_unchanged_read_is_a_bodiless_304(self, client):
        """The second ask carries no body and never reaches the route."""
        _spend(client, "coffee")
        first = client.get(TRANSACTIONS)
        assert _descriptions(first) == ["coffee"]
        assert first.headers["cache-control"] == "private, no-cache"

        again = _ask_again(client, first)

        assert again.status_code == 304
        assert again.content == b""
        assert again.headers["etag"] == first.headers["etag"]
        assert "X-FAD-Demo" in again.headers["vary"]

    def test_a_write_retires_the_tag(self, client):
        """The read after a write returns the written row, under a new tag."""
        _spend(client, "coffee")
        first = client.get(TRANSACTIONS)

        _spend(client, "bread")
        again = _ask_again(client, first)

        assert again.status_code == 200
        assert sorted(_descriptions(again)) == ["bread", "coffee"]
        assert again.headers["etag"] != first.headers["etag"]

    def test_a_read_racing_a_category_write_is_not_kept(self, client, monkeypatch):
        """Categories are held in memory and dropped only after the commit.

        A read in between answers with the old names under the new database
        version; its tag must not outlive the drop.
        """
        url = "/api/tagging/categories"
        client.get(url)
        raced = []
        drop = CategoriesTagsService._invalidate_cache

        def read_then_drop(service: CategoriesTagsService) -> None:
            raced.append(client.get(url))
            drop(service)

        monkeypatch.setattr(CategoriesTagsService, "_invalidate_cache", read_then_drop)
        created = client.post(url, json={"name": "Pottery", "tags": []})
        assert created.status_code == 200, created.text
        assert "Pottery" not in raced[0].json()

        again = _ask_again(client, raced[0])

        assert again.status_code == 200
        assert "Pottery" in again.json()

    def test_demo_and_real_never_share_a_tag(self, client):
        """Toggling Demo Mode must not confirm the other database's rows."""
        _spend(client, "real coffee")
        _spend(client, "demo coffee", DEMO)
        real = client.get(TRANSACTIONS)
        demo = client.get(TRANSACTIONS, headers=DEMO)
        assert real.headers["etag"] != demo.headers["etag"]

        toggled = _ask_again(client, real, DEMO)

        assert toggled.status_code == 200
        assert _descriptions(toggled) == ["demo coffee"]
        assert _ask_again(client, demo, DEMO).status_code == 304
        assert _ask_again(client, real).status_code == 304

    def test_a_new_day_retires_the_tag(self, client, monkeypatch):
        """Forecasts and "this month" move at midnight with no write at all."""
        first = client.get(TRANSACTIONS)
        tomorrow = real_dt.date.today() + real_dt.timedelta(days=1)
        monkeypatch.setattr(
            revalidation,
            "dt",
            SimpleNamespace(date=SimpleNamespace(today=lambda: tomorrow)),
        )

        assert _ask_again(client, first).status_code == 200

    def test_a_restored_database_file_retires_the_tag(self, client, tmp_path):
        """A file swapped in with the same size and mtime is still a new file."""
        _spend(client, "coffee")
        path = _database_path()
        backup = tmp_path / "backup.db"
        shutil.copy2(path, backup)
        first = client.get(TRANSACTIONS)

        reset_engine_for(path)
        shutil.copy2(backup, path)

        assert _ask_again(client, first).status_code == 200

    def test_a_read_that_overlaps_a_write_goes_out_untagged(self, client, monkeypatch):
        """Nobody can say which side of the write such a body is on."""
        tags = iter(['W/"before"', 'W/"after"'])
        monkeypatch.setattr(revalidation, "_entity_tag", lambda: next(tags))

        response = client.get(TRANSACTIONS)

        assert response.status_code == 200
        assert "etag" not in response.headers

    def test_an_error_is_never_tagged(self, client):
        """A 404 must be asked again in full."""
        response = client.get("/api/investments/999")

        assert response.status_code == 404
        assert "etag" not in response.headers

    def test_a_compressed_body_keeps_its_encoding_vary(self, client):
        """Tagging adds to the ``Vary`` compression set, never replaces it."""
        _spend(client, "a long description " * 40)
        response = client.get(TRANSACTIONS, headers={"accept-encoding": "gzip"})

        assert "Accept-Encoding" in response.headers["vary"]
        assert "X-FAD-Demo" in response.headers["vary"]

    def test_visitor_sandboxes_are_left_alone(self, client, monkeypatch):
        """The hosted demo swaps files under a path, so it never revalidates."""
        monkeypatch.setenv("FAD_DEMO_SESSIONS", "1")

        assert "etag" not in client.get(TRANSACTIONS).headers


class TestWhatIsRevalidated:
    """Only reads that the database and the date fully decide may qualify."""

    def test_live_and_sensitive_routers_stay_out(self):
        """Keyring, scrape, clock and process state change with no commit."""
        out = {mount.module for mount in ROUTERS if not mount.revalidates}

        assert out == {
            "backup",
            "onboarding",
            "version",
            "updates",
            "uninstall",
            "credentials",
            "scraping_readonly",
            "scraping",
            "sync_schedules",
            "notifications",
        }

    @pytest.mark.parametrize(
        "url", ["/api/version/", "/api/sync-schedules/", "/health"]
    )
    def test_other_reads_carry_no_tag(self, client, url):
        """A path outside the opted-in routers goes through untouched."""
        assert "etag" not in client.get(url).headers

    def test_no_revalidated_read_looks_past_the_database(self, client, monkeypatch):
        """Asking every opted-in GET touches neither the keyring nor the network.

        Either can change with no commit, and the tag would go on confirming
        the old answer. Routes that name one record are left out: there is
        nothing to name in an empty database.
        """
        _spend(client, "coffee")
        touched = []
        for target in (
            "backend.utils.keyring_store.get_secret",
            "httpx.get",
            "httpx.AsyncClient.send",
        ):
            monkeypatch.setattr(
                target, lambda *args, _target=target, **kwargs: touched.append(_target)
            )
        prefixes = tuple(f"{m.prefix}/" for m in ROUTERS if m.revalidates)
        urls = [
            path.replace("{year}", "2026").replace("{month}", "1")
            for path, operations in app.openapi()["paths"].items()
            if "get" in operations and path.startswith(prefixes)
        ]
        asked = [url for url in urls if "{" not in url]
        assert len(asked) > 40
        query = {"tag": "Loan", "year": 2026, "month": 1}

        for url in asked:
            # The few that require query parameters require one of these.
            assert client.get(url, params=query).status_code == 200, url
            assert touched == [], url
