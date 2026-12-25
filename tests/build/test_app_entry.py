"""
Unit tests for build/app_entry.py — the PyInstaller-bundled entry point.

These tests exercise the helpers and the CLI dispatch logic without
ever starting uvicorn or opening a browser, so they run in <1s on
any platform.

The full integration verification (does the bundled .app actually
boot? does --smoke-test return 0?) lives in
.github/workflows/build-smoke.yml — that's the only place a real
PyInstaller bundle is launched. These tests cover the unit-testable
branches; the build-smoke workflow covers everything else.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="module")
def app_entry():
    """Import ``build/app_entry.py`` as a module without mutating ``sys.path``.

    It is not a Python package (PyInstaller runs it as a script), so it is
    loaded from its file path here and dropped from ``sys.modules`` again
    when the module's tests are done.
    """
    import importlib.util

    spec = importlib.util.spec_from_file_location(
        "app_entry", ROOT / "build" / "app_entry.py"
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules["app_entry"] = module
    spec.loader.exec_module(module)
    yield module
    sys.modules.pop("app_entry", None)


@pytest.fixture
def tmp_user_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Force ``FAD_USER_DIR`` at a tmp path so tests can't touch real data."""
    monkeypatch.setenv("FAD_USER_DIR", str(tmp_path))
    # Reload app_entry-bound state. ``_setup_env`` reads the env var
    # fresh on each call, so no module reload is needed.
    return tmp_path


# ---------------------------------------------------------------------------
# Helpers.
# ---------------------------------------------------------------------------


class TestResourceRoot:
    """Tests for ``_resource_root``."""

    def test_returns_meipass_when_frozen(self, app_entry, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
        """When ``sys.frozen`` is set, the resource root is ``sys._MEIPASS``."""
        monkeypatch.setattr(sys, "frozen", True, raising=False)
        monkeypatch.setattr(sys, "_MEIPASS", str(tmp_path), raising=False)

        assert app_entry._resource_root() == tmp_path

    def test_returns_repo_root_when_not_frozen(self, app_entry, monkeypatch: pytest.MonkeyPatch) -> None:
        """When not frozen, the resource root is the project root (parent of build/)."""
        monkeypatch.delattr(sys, "frozen", raising=False)
        monkeypatch.delattr(sys, "_MEIPASS", raising=False)

        # ``app_entry.__file__`` is build/app_entry.py; its grandparent is the repo.
        assert app_entry._resource_root() == Path(app_entry.__file__).resolve().parent.parent


class TestSetupEnv:
    """Tests for ``_setup_env``."""

    def test_creates_user_dir_and_logs_subdir(self, app_entry, tmp_user_dir: Path) -> None:
        """``_setup_env`` should create the user-data dir and its logs subdir."""
        # Pre-condition: tmp_user_dir exists (as a tmp_path fixture artifact)
        # but it's empty.
        assert not (tmp_user_dir / "logs").exists()

        result = app_entry._setup_env()

        assert result == tmp_user_dir
        assert (tmp_user_dir / "logs").is_dir()

    def test_does_not_touch_playwright_browsers_path(
        self, app_entry, tmp_user_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """We don't bundle Chromium, so we mustn't touch this env var.

        The scraper uses ``channel="chrome"`` which drives the user's
        installed Chrome — Playwright doesn't read PLAYWRIGHT_BROWSERS_PATH
        in that mode. Setting it here would mislead anyone debugging
        via env dump.
        """
        monkeypatch.delenv("PLAYWRIGHT_BROWSERS_PATH", raising=False)
        app_entry._setup_env()
        assert "PLAYWRIGHT_BROWSERS_PATH" not in os.environ


class TestPickPort:
    """Tests for ``_pick_port``."""

    def test_returns_a_usable_port(self, app_entry) -> None:
        """``_pick_port`` returns a port we can bind to immediately afterwards."""
        import socket

        port = app_entry._pick_port()
        assert 1024 < port < 65536
        # The port should be free; binding right after the picker confirms it.
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.bind(("127.0.0.1", port))


# ---------------------------------------------------------------------------
# CLI dispatch.
# ---------------------------------------------------------------------------


class TestDefaultMode:
    """Verify the packaged app's normal launch."""

    def test_browser_waits_as_long_as_the_smoke_test_allows(
        self, app_entry, tmp_user_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Verify a server that takes a minute to start still gets its browser tab.

        The smoke test allows two minutes for the same startup; giving up after
        ten seconds left a slow first launch running with no window at all.
        """
        clock = {"now": 0.0}
        opened: list[str] = []

        def connect(*_args, **_kwargs):
            if clock["now"] < 60:
                raise OSError("refused")
            return MagicMock()

        fake_time = MagicMock()
        fake_time.time.side_effect = lambda: clock["now"]
        fake_time.sleep.side_effect = lambda _s: clock.update(now=clock["now"] + 5)

        def run_inline(target, daemon):
            return MagicMock(start=target)

        monkeypatch.setattr(app_entry, "time", fake_time)
        monkeypatch.setattr(app_entry, "_configure_file_logging", lambda _user: None)
        monkeypatch.setattr(app_entry, "_pick_port", lambda: 12345)
        monkeypatch.setattr(app_entry, "_build_uvicorn_server", lambda _p: MagicMock())
        monkeypatch.setattr(app_entry.socket, "create_connection", connect)
        monkeypatch.setattr(app_entry.threading, "Thread", run_inline)
        monkeypatch.setattr(app_entry.signal, "signal", lambda *_a: None)
        monkeypatch.setattr(
            app_entry.webbrowser, "open", lambda url: opened.append(url) or True
        )

        assert app_entry._run_default_mode() == 0
        assert opened == ["http://127.0.0.1:12345"]


class TestCli:
    """Tests for the ``main`` argv dispatcher."""

    def test_default_runs_default_mode(self, app_entry, monkeypatch: pytest.MonkeyPatch) -> None:
        """No flags → ``_run_default_mode``."""
        spy = MagicMock(return_value=0)
        monkeypatch.setattr(app_entry, "_run_default_mode", spy)

        assert app_entry.main([]) == 0
        spy.assert_called_once()

    def test_smoke_test_runs_smoke_mode(self, app_entry, monkeypatch: pytest.MonkeyPatch) -> None:
        """``--smoke-test`` → ``_run_smoke_test``."""
        spy = MagicMock(return_value=0)
        monkeypatch.setattr(app_entry, "_run_smoke_test", spy)

        assert app_entry.main(["--smoke-test"]) == 0
        spy.assert_called_once()

    @pytest.mark.parametrize(
        "flag,wipe_data",
        [("--wipe", True), ("--keep-data", False)],
    )
    def test_uninstall_cleanup_forwards_the_wipe_choice(
        self, app_entry, monkeypatch: pytest.MonkeyPatch, flag: str, wipe_data: bool
    ) -> None:
        """``--uninstall-cleanup --wipe|--keep-data`` → cleanup with the matching wipe_data."""
        spy = MagicMock(return_value=0)
        monkeypatch.setattr(app_entry, "_run_uninstall_cleanup", spy)

        assert app_entry.main(["--uninstall-cleanup", flag]) == 0
        spy.assert_called_once_with(wipe_data=wipe_data)

    @pytest.mark.parametrize(
        "extra",
        [
            pytest.param([], id="neither-flag"),
            pytest.param(["--wipe", "--keep-data"], id="both-flags"),
        ],
    )
    def test_uninstall_cleanup_requires_exactly_one_data_choice(
        self, app_entry, extra: list[str]
    ) -> None:
        """``--uninstall-cleanup`` needs exactly one of --wipe / --keep-data."""
        with pytest.raises(SystemExit):
            app_entry.main(["--uninstall-cleanup", *extra])


# ---------------------------------------------------------------------------
# --uninstall-cleanup mode delegates to backend.uninstall.cleanup.run.
# ---------------------------------------------------------------------------


class TestRunUninstallCleanup:
    """Tests for ``_run_uninstall_cleanup``."""

    def test_delegates_to_cleanup_run_with_wipe_flag(
        self, app_entry, capsys: pytest.CaptureFixture[str], tmp_user_dir: Path
    ) -> None:
        """``_run_uninstall_cleanup(True)`` calls ``cleanup.run(wipe_data=True)``."""
        from backend.uninstall.cleanup import CleanupReport

        fake_report = CleanupReport(
            wipe_data=True,
            user_dir=str(tmp_user_dir),
            user_dir_existed=True,
            user_dir_removed=True,
            keyring_entries_deleted=4,
            keyring_entries_attempted=4,
        )
        with patch(
            "backend.uninstall.cleanup.run", return_value=fake_report
        ) as run_spy:
            rc = app_entry._run_uninstall_cleanup(wipe_data=True)

        run_spy.assert_called_once_with(wipe_data=True)
        assert rc == 0
        # JSON report goes to stdout so NSIS can capture it.
        captured = capsys.readouterr()
        import json

        body = json.loads(captured.out)
        assert body["wipe_data"] is True
        assert body["user_dir_removed"] is True

    def test_returns_1_on_cleanup_errors(
        self, app_entry, capsys: pytest.CaptureFixture[str], tmp_user_dir: Path
    ) -> None:
        """A non-empty ``errors`` list flips the exit code to 1."""
        from backend.uninstall.cleanup import CleanupReport

        fake_report = CleanupReport(
            wipe_data=False,
            user_dir=str(tmp_user_dir),
            user_dir_existed=False,
            user_dir_removed=False,
            keyring_entries_deleted=0,
            keyring_entries_attempted=0,
            errors=["keychain locked"],
        )
        with patch("backend.uninstall.cleanup.run", return_value=fake_report):
            rc = app_entry._run_uninstall_cleanup(wipe_data=False)

        assert rc == 1
