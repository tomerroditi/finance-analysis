"""Update-availability check against GitHub Releases.

Periodically asks the GitHub Releases API whether a newer Finance
Analysis version has been published, caches the answer to disk so we
don't hammer the unauthenticated GitHub API (60 requests / hour / IP),
and returns a structured ``UpdateInfo`` the frontend can render as a
toast or an "About" panel.

Design choices:

- **Cache lives on the backend, not in the browser.** The PWA persists
  React Query results to IndexedDB; if the cache lived there each
  user-agent reload would re-hit GitHub. A backend file cache is
  shared by all open windows on the machine.
- **Failures never raise.** Any error (offline, 5xx, rate-limited,
  malformed JSON) collapses to ``UpdateInfo(error="unavailable")`` so
  the frontend can fall back to "couldn't check" copy without trying
  to interpret HTTP status codes.
- **Asset selection is OS-aware.** Windows users get a direct ``.exe``
  link. macOS and Linux fall through to ``html_url`` (the release page)
  since we don't ship downloadable artifacts for those platforms —
  macOS users build from source (Tahoe blocks every unsigned download
  path), Linux has no shipping artifact.
"""

from __future__ import annotations

import json
import logging
import sys
import time
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx

from backend.config import AppConfig
from backend.utils.version import get_app_version

logger = logging.getLogger(__name__)

GITHUB_RELEASES_URL = (
    "https://api.github.com/repos/tomerroditi/finance-analysis/releases/latest"
)
RELEASES_HTML_URL = "https://github.com/tomerroditi/finance-analysis/releases"
CACHE_TTL_SECONDS = 24 * 60 * 60
HTTP_TIMEOUT_SECONDS = 5.0


@dataclass
class UpdateInfo:
    """Result of an update check.

    ``error`` is set to ``"unavailable"`` when the check failed
    (offline, GitHub 5xx, rate-limited). The other fields are
    best-effort — ``current`` is always populated, the rest may be
    ``None`` on error.
    """

    current: str
    latest: str | None = None
    is_outdated: bool = False
    asset_url: str | None = None
    html_url: str | None = None
    checked_at: str | None = None
    error: str | None = None

    def as_dict(self) -> dict[str, Any]:
        """Return the result as a JSON-serializable dict."""
        return asdict(self)


def _cache_path() -> Path:
    """Return the on-disk cache location.

    Always uses the *base* user dir (not the demo one), so a single
    cache is shared between production and demo modes — the available
    update is a property of the binary, not of the active database.
    """
    base = Path(AppConfig()._base_user_dir)
    base.mkdir(parents=True, exist_ok=True)
    return base / ".update_cache.json"


def _parse_semver(version: str) -> tuple[int, ...]:
    """Lenient semver tuple parse for comparison.

    Accepts a leading ``v`` and trailing pre-release/build segments. We
    only need to decide ``current < latest``, so a tuple compare on the
    first three numeric segments is enough; anything that doesn't parse
    is treated as ``(0, 0, 0)`` so a malformed tag never fakes an
    update.
    """
    cleaned = version.lstrip("vV").split("-", 1)[0].split("+", 1)[0]
    parts = cleaned.split(".")
    out: list[int] = []
    for p in parts[:3]:
        try:
            out.append(int(p))
        except ValueError:
            return (0, 0, 0)
    while len(out) < 3:
        out.append(0)
    return tuple(out)


def _safe_github_url(url: str | None) -> str | None:
    """Return ``url`` only when it is an HTTPS GitHub URL, else ``None``.

    Both URLs this module returns are rendered as clickable links in the
    update toast and About panel. They come straight out of the GitHub API
    response, so a hostile or malformed payload could otherwise hand the UI
    a ``javascript:`` or ``data:`` href. Pinning scheme and host keeps the
    link inert if the response is ever not what we expect.
    """
    if not url:
        return None
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    host = (parts.hostname or "").lower()
    if parts.scheme != "https":
        return None
    if host != "github.com" and not host.endswith(".github.com"):
        return None
    return url


def _pick_asset_url(assets: list[dict[str, Any]]) -> str | None:
    """Pick the OS-matching release asset download URL.

    Only Windows ships a downloadable artifact (``FinanceAppInstaller.exe``).
    macOS no longer ships a release artifact — Apple's Tahoe Gatekeeper
    blocks every unsigned download path (.app/.pkg/.command all hit the
    dead-end "cannot verify" dialog), so macOS users build from source.
    Returns ``None`` for macOS / Linux; the in-app update toast falls
    back to linking to the release page itself.

    We don't inspect ``content_type`` because GitHub returns
    ``application/octet-stream`` for all binaries.
    """
    suffix_by_platform = {
        "win32": ".exe",
    }
    suffix = suffix_by_platform.get(sys.platform)
    if suffix is None:
        return None
    for asset in assets:
        if asset.get("name", "").lower().endswith(suffix):
            return _safe_github_url(asset.get("browser_download_url"))
    return None


class UpdateService:
    """Coordinates GitHub probing + on-disk caching of the result.

    Parameters
    ----------
    cache_path : Path, optional
        Cache file location; defaults to the base user dir.
    cache_ttl_seconds : int
        Age after which a cached result is refetched.
    http_client : httpx.Client, optional
        Injected client (tests); a short-lived one is created per probe
        otherwise.
    """

    def __init__(
        self,
        *,
        cache_path: Path | None = None,
        cache_ttl_seconds: int = CACHE_TTL_SECONDS,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._cache_path = cache_path or _cache_path()
        self._cache_ttl = cache_ttl_seconds
        self._http = http_client

    def check(self, *, force: bool = False) -> UpdateInfo:
        """Return cached result, or refresh when stale / forced.

        Always returns a populated :class:`UpdateInfo`. Network errors
        propagate as ``error="unavailable"``; the caller (route or
        frontend) treats that as "no toast, show muted copy on the
        About panel".
        """
        current = get_app_version()
        if not force:
            cached = self._read_cache()
            if cached is not None:
                # Re-evaluate is_outdated against the *current* version —
                # the cached snapshot might be from before a self-upgrade.
                cached.current = current
                cached.is_outdated = self._is_outdated(current, cached.latest)
                return cached

        info = self._probe_github(current=current)
        # Only persist successful probes; cached errors would suppress
        # retries during the TTL window for no reason.
        if info.error is None:
            self._write_cache(info)
        return info

    def _is_outdated(self, current: str, latest: str | None) -> bool:
        """Return whether ``latest`` is a newer semver than ``current``."""
        if not latest:
            return False
        return _parse_semver(current) < _parse_semver(latest)

    def _probe_github(self, *, current: str) -> UpdateInfo:
        """Fetch the latest release from GitHub; any failure is ``unavailable``."""
        client = self._http or httpx.Client(timeout=HTTP_TIMEOUT_SECONDS)
        owns_client = self._http is None
        try:
            resp = client.get(
                GITHUB_RELEASES_URL,
                headers={"Accept": "application/vnd.github+json"},
            )
            if resp.status_code != 200:
                logger.info("GitHub releases probe returned %s", resp.status_code)
                return UpdateInfo(current=current, error="unavailable")
            payload = resp.json()
            tag = payload.get("tag_name") or ""
            latest = tag.lstrip("vV") or None
            asset_url = _pick_asset_url(payload.get("assets") or [])
            return UpdateInfo(
                current=current,
                latest=latest,
                is_outdated=self._is_outdated(current, latest),
                asset_url=asset_url,
                html_url=_safe_github_url(payload.get("html_url")) or RELEASES_HTML_URL,
                checked_at=datetime.now(tz=UTC).isoformat(),
            )
        except Exception as exc:
            logger.info("GitHub releases probe failed: %s", exc)
            return UpdateInfo(current=current, error="unavailable")
        finally:
            if owns_client:
                client.close()

    def _read_cache(self) -> UpdateInfo | None:
        """Return the cached result, or ``None`` when missing, stale or corrupt."""
        try:
            stat = self._cache_path.stat()
        except FileNotFoundError:
            return None
        if (time.time() - stat.st_mtime) > self._cache_ttl:
            return None
        try:
            data = json.loads(self._cache_path.read_text(encoding="utf-8"))
            return UpdateInfo(**data)
        except Exception as exc:
            logger.debug("Couldn't read update cache: %s", exc)
            return None

    def _write_cache(self, info: UpdateInfo) -> None:
        """Persist ``info`` to the cache file, ignoring write failures."""
        try:
            self._cache_path.write_text(json.dumps(info.as_dict()), encoding="utf-8")
        except Exception as exc:
            logger.debug("Couldn't persist update cache: %s", exc)
