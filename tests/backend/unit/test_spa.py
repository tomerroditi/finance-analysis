"""Tests for serving the production frontend build from the API process."""

from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend import spa


@pytest.fixture
def client(tmp_path, monkeypatch) -> TestClient:
    """Serve a one-page build from a temporary directory."""
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("the app", encoding="utf-8")
    (dist / "manifest.txt").write_text("a real file", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("not served", encoding="utf-8")
    monkeypatch.setattr(spa, "resolve_frontend_dist", lambda: dist)
    app = FastAPI()
    spa.mount_frontend(app)
    return TestClient(app)


class TestSpaFallback:
    """What an address that matches no route is answered with."""

    @pytest.mark.parametrize("path", ["/", "/budget", "/no-such-file.png"])
    def test_client_side_routes_get_the_app(self, client, path):
        """The browser's router takes over from ``index.html``."""
        response = client.get(path)

        assert response.status_code == 200
        assert response.text == "the app"

    def test_a_file_of_the_build_is_served(self, client):
        """Files beside ``index.html`` are served as themselves."""
        assert client.get("/manifest.txt").text == "a real file"

    def test_an_unknown_api_address_stays_a_json_404(self, client):
        """An API client must not be handed a web page."""
        response = client.get("/api/no-such-route")

        assert response.status_code == 404
        assert response.json() == {"detail": "Not Found"}

    def test_a_path_out_of_the_build_gets_the_app(self, client):
        """Climbing out of the build directory reads nothing there."""
        assert client.get("/%2E%2E/secret.txt").text == "the app"

    @pytest.mark.parametrize(
        "path",
        [
            "/%5C%5Cattacker.invalid%5Cshare%5Cx.png",
            "/C:/x.png",
            "/C%3A/x.png",
            "/a%00x.png",
        ],
        ids=["network-share", "drive", "encoded-drive", "nul"],
    )
    def test_a_name_no_build_file_has_is_never_looked_up(
        self, client, monkeypatch, path
    ):
        """The app is served without asking the file system about the path.

        On Windows, resolving a ``\\\\server\\share`` path sends the machine's
        sign-in to that server, and a NUL made the request fail with a 500.
        """
        looked_up: list[str] = []
        resolve = Path.resolve

        def recording_resolve(self: Path, strict: bool = False) -> Path:
            """Note the path before resolving it."""
            looked_up.append(str(self))
            return resolve(self, strict)

        monkeypatch.setattr(Path, "resolve", recording_resolve)

        response = client.get(path)

        assert response.status_code == 200
        assert response.text == "the app"
        assert not any("x.png" in name for name in looked_up)
