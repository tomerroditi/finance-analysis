"""
Unit tests for .claude/scripts/prod_server.py — the prod supervisor behind
``./start.sh prod``.

Covered here are the decisions that are easy to get subtly wrong: what a
commit range requires of a redeploy, how the tailnet share is chosen from
``tailscale status``, when auto-pull must stand down, and when a live server
that stopped answering is restarted. Nothing starts uvicorn, runs a build or
calls Tailscale.
"""

from __future__ import annotations

import http.server
import importlib.util
import itertools
import json
import socket
import subprocess
import sys
import threading
import time
import types
from pathlib import Path
from typing import ClassVar

import pytest

ROOT = Path(__file__).resolve().parents[2]
_SPEC = importlib.util.spec_from_file_location(
    "prod_server", ROOT / ".claude" / "scripts" / "prod_server.py"
)
prod = importlib.util.module_from_spec(_SPEC)
sys.modules["prod_server"] = prod
_SPEC.loader.exec_module(prod)


class TestPlanRedeploy:
    """Tests for plan_redeploy()."""

    def test_backend_only_change_skips_frontend_and_deps(self):
        """Verify a backend-only commit just restarts the server."""
        plan = prod.plan_redeploy(["backend/main.py", "scraper/base.py"])
        assert plan == prod.RedeployPlan(False, False, False)

    def test_frontend_source_change_rebuilds_without_npm_ci(self):
        """Verify a frontend source change rebuilds but keeps node_modules."""
        plan = prod.plan_redeploy(["frontend/src/App.tsx"])
        assert plan.build_frontend is True
        assert plan.install_frontend_deps is False

    def test_lockfile_changes_trigger_dependency_installs(self):
        """Verify both lock files trigger their installers."""
        plan = prod.plan_redeploy(["frontend/package-lock.json", "poetry.lock"])
        assert plan == prod.RedeployPlan(True, True, True)

    def test_nested_poetry_lock_is_not_the_root_lock(self):
        """Verify only the repo-root poetry.lock re-syncs the venv."""
        assert prod.plan_redeploy(["tools/poetry.lock"]).sync_python_deps is False

    def test_version_only_manifests_cost_nothing_but_a_restart(self):
        """Verify a Commitizen bump commit is a bare restart.

        Its whole frontend diff is the version string in package.json and
        package-lock.json, which the bundle never reads.
        """
        plan = prod.plan_redeploy(
            [
                "CHANGELOG.md",
                "build/installer_script.nsi",
                "frontend/package.json",
                "frontend/package-lock.json",
                "pyproject.toml",
            ],
            version_only_paths=[
                "frontend/package.json",
                "frontend/package-lock.json",
            ],
        )
        assert plan == prod.RedeployPlan(False, False, False)

    def test_a_real_dependency_change_still_installs(self):
        """Verify subtracting version-only paths can't mask a real npm install."""
        plan = prod.plan_redeploy(
            ["frontend/package.json", "frontend/package-lock.json"],
            version_only_paths=["frontend/package.json"],
        )
        assert plan == prod.RedeployPlan(True, True, False)


class TestVersionOnlyManifests:
    """Tests for version_only_manifests() against this repository's history."""

    @staticmethod
    def _bump_commit() -> tuple[str, str]:
        """Find a real ``bump:`` commit and its parent, or skip."""
        found = prod.git(
            "log", "--format=%H", "--grep=^bump: version", "-n", "1", check=False
        )
        sha = found.stdout.strip()
        if found.returncode != 0 or not sha:
            pytest.skip("no bump commit in this checkout's history")
        parent = prod.git("rev-parse", f"{sha}^", check=False)
        if parent.returncode != 0:
            pytest.skip("bump commit has no parent in this checkout")
        return parent.stdout.strip(), sha

    def test_a_release_bump_is_recognised_as_version_only(self):
        """Verify a real bump commit's npm manifests are both version-only.

        This is the whole point: judged by path they look like a dependency
        change, so every release used to pay a full `npm ci` plus bundle
        build for two rewritten lines.
        """
        parent, sha = self._bump_commit()
        paths = prod.changed_paths_between(parent, sha)

        assert prod.version_only_manifests(parent, sha, paths) == {
            "frontend/package.json",
            "frontend/package-lock.json",
        }
        assert prod.plan_redeploy(
            paths, prod.version_only_manifests(parent, sha, paths)
        ) == prod.RedeployPlan(False, False, False)

    def test_a_range_carrying_real_frontend_work_still_builds(self):
        """Verify the merge a bump releases is unaffected by the subtraction."""
        parent, sha = self._bump_commit()
        grandparent = prod.git("rev-parse", f"{parent}^", check=False)
        if grandparent.returncode != 0:
            pytest.skip("not enough history in this checkout")
        old = grandparent.stdout.strip()
        paths = prod.changed_paths_between(old, sha)
        if not any(p.startswith("frontend/src/") for p in paths):
            pytest.skip("the released merge did not touch frontend sources")

        plan = prod.plan_redeploy(paths, prod.version_only_manifests(old, sha, paths))
        assert plan.build_frontend is True

    def test_an_unreadable_commit_is_treated_as_a_real_change(self):
        """Verify a range we can't inspect subtracts nothing."""
        assert (
            prod.version_only_manifests(
                "0" * 40, "HEAD", ["frontend/package-lock.json"]
            )
            == set()
        )

    def test_untouched_manifests_are_never_considered(self):
        """Verify only paths actually in the range can be subtracted."""
        assert prod.version_only_manifests("HEAD", "HEAD", ["backend/main.py"]) == set()


class TestChangedPathsBetween:
    """Tests for changed_paths_between()."""

    def test_unknown_commit_falls_back_to_a_full_redeploy(self, monkeypatch):
        """Verify a failed diff (e.g. history rewritten) plans every step."""
        failed = subprocess.CompletedProcess([], 128, stdout="", stderr="bad revision")
        monkeypatch.setattr(prod, "git", lambda *a, **k: failed)
        plan = prod.plan_redeploy(prod.changed_paths_between("aaa", "bbb"))
        assert plan == prod.RedeployPlan(True, True, True)


class TestTailnetShareFromStatus:
    """Tests for tailnet_share_from_status()."""

    RUNNING: ClassVar[dict] = {
        "BackendState": "Running",
        "Self": {"DNSName": "laptop.tail1234.ts.net."},
    }

    def test_https_when_certificates_are_enabled(self):
        """Verify a tailnet with cert domains is shared over HTTPS."""
        share, note = prod.tailnet_share_from_status(
            {**self.RUNNING, "CertDomains": ["laptop.tail1234.ts.net"]}
        )
        assert share == prod.TailnetShare(
            "laptop.tail1234.ts.net", "https://laptop.tail1234.ts.net", "--https=443"
        )
        assert note == ""

    def test_owner_login_is_read_from_the_user_map(self):
        """Verify the machine owner's login comes from Self.UserID -> User."""
        share, _ = prod.tailnet_share_from_status(
            {
                "BackendState": "Running",
                "Self": {"DNSName": "laptop.tail1234.ts.net.", "UserID": 42},
                "User": {"42": {"LoginName": "me@example.com"}},
                "CertDomains": ["laptop.tail1234.ts.net"],
            }
        )
        assert share.owner_login == "me@example.com"

    def test_http_fallback_without_certificates(self):
        """Verify a tailnet without certs falls back to HTTP and says why."""
        share, note = prod.tailnet_share_from_status(
            {**self.RUNNING, "CertDomains": None}
        )
        assert share.url == "http://laptop.tail1234.ts.net"
        assert share.serve_flag == "--http=80"
        assert "HTTPS Certificates" in note

    @pytest.mark.parametrize(
        "status",
        [
            {},
            {"BackendState": "Stopped", "Self": {"DNSName": "laptop.tail1234.ts.net."}},
            {"BackendState": "Running", "Self": {"DNSName": ""}},
        ],
    )
    def test_no_share_when_disconnected_or_nameless(self, status):
        """Verify nothing is shared when Tailscale can't give a tailnet URL."""
        share, note = prod.tailnet_share_from_status(status)
        assert share is None
        assert note


class TestWaitForTailscale:
    """Tests for wait_for_tailscale() and its PROD_TAILSCALE_WAIT_SECONDS knob."""

    @staticmethod
    def _scripted_status(monkeypatch, states, tick_seconds=1):
        """Answer tailscale_status() with ``states`` in turn, then the last one.

        Each read of the clock moves it ``tick_seconds`` forward.
        """
        calls = []

        def fake(_ts_bin):
            state = states[min(len(calls), len(states) - 1)]
            calls.append(state)
            return {"BackendState": state}

        # A stand-in clock for this module only: patching the real ``time``
        # would move it for every other thread of the test worker.
        ticks = itertools.count(0, tick_seconds)
        clock = types.SimpleNamespace(
            sleep=lambda _seconds: None, monotonic=lambda: next(ticks)
        )
        monkeypatch.setattr(prod, "tailscale_status", fake)
        monkeypatch.setattr(prod, "time", clock)
        monkeypatch.setattr(prod, "log", lambda _message: None)
        return calls

    def test_no_wait_by_default(self, monkeypatch):
        """Verify a disconnected Tailscale is probed once when no wait is asked for."""
        calls = self._scripted_status(monkeypatch, ["Stopped", "Running"])
        status = prod.wait_for_tailscale("tailscale", 0)
        assert status == {"BackendState": "Stopped"}
        assert len(calls) == 1

    def test_connected_tailscale_is_not_waited_for(self, monkeypatch):
        """Verify an already-connected Tailscale returns at once."""
        calls = self._scripted_status(monkeypatch, ["Running"])
        assert prod.wait_for_tailscale("tailscale", 180)["BackendState"] == "Running"
        assert len(calls) == 1

    def test_waits_until_tailscale_connects(self, monkeypatch):
        """Verify a boot-time start polls until Tailscale reports Running."""
        calls = self._scripted_status(
            monkeypatch, ["NoState", "Starting", "Starting", "Running"]
        )
        assert prod.wait_for_tailscale("tailscale", 180)["BackendState"] == "Running"
        assert len(calls) == 4

    def test_gives_up_when_the_wait_runs_out(self, monkeypatch):
        """Verify a Tailscale that never connects stops being waited for."""
        calls = self._scripted_status(monkeypatch, ["Stopped"], tick_seconds=60)
        assert prod.wait_for_tailscale("tailscale", 180)["BackendState"] == "Stopped"
        assert 1 < len(calls) < 6

    @pytest.mark.parametrize(
        ("environ", "expected"),
        [({}, 0), ({"PROD_TAILSCALE_WAIT_SECONDS": "180"}, 180)],
    )
    def test_wait_seconds_come_from_the_environment(self, environ, expected):
        """Verify the wait is off unless PROD_TAILSCALE_WAIT_SECONDS sets it."""
        assert prod.tailscale_wait_seconds(environ) == expected

    def test_a_malformed_wait_is_no_wait(self):
        """Verify a non-numeric PROD_TAILSCALE_WAIT_SECONDS is ignored."""
        assert prod.tailscale_wait_seconds({"PROD_TAILSCALE_WAIT_SECONDS": "soon"}) == 0


class TestPullLatest:
    """Tests for pull_latest()'s guards."""

    @staticmethod
    def _fake_git(responses):
        """Build a git() stub answering by subcommand, recording the calls."""
        calls = []

        def fake(*args, check=True):
            calls.append(args[0])
            code, out = responses.get(args[0], (0, ""))
            return subprocess.CompletedProcess(args, code, stdout=out, stderr="")

        return fake, calls

    def test_no_upstream_skips_without_fetching(self, monkeypatch):
        """Verify a branch with no upstream is never fetched."""
        fake, calls = self._fake_git({"rev-parse": (128, "")})
        monkeypatch.setattr(prod, "git", fake)
        assert "no upstream" in prod.pull_latest()
        assert "fetch" not in calls

    def test_dirty_checkout_is_left_alone(self, monkeypatch):
        """Verify uncommitted tracked changes block the pull."""
        fake, calls = self._fake_git({"status": (0, " M backend/main.py")})
        monkeypatch.setattr(prod, "git", fake)
        assert "uncommitted" in prod.pull_latest()
        assert "merge" not in calls

    def test_diverged_branch_reports_instead_of_merging(self, monkeypatch):
        """Verify a non-fast-forward is reported, never forced."""
        fake, _ = self._fake_git({"merge": (128, "")})
        monkeypatch.setattr(prod, "git", fake)
        assert "diverged" in prod.pull_latest()

    def test_clean_fast_forward_succeeds(self, monkeypatch):
        """Verify a clean checkout with an upstream fetches and fast-forwards."""
        fake, calls = self._fake_git({})
        monkeypatch.setattr(prod, "git", fake)
        assert prod.pull_latest() is None
        assert calls[-2:] == ["fetch", "merge"]


class TestServeConfigActive:
    """Tests for serve_config_active()."""

    def test_empty_config_is_free(self):
        """Verify an empty JSON config (or no output) means no share exists."""
        assert prod.serve_config_active("{}") is False
        assert prod.serve_config_active("") is False

    def test_foreground_share_counts_as_active(self):
        """Verify another process's foreground share is detected.

        The plain-text status prints "No serve config" for it, which is why
        the JSON form is read.
        """
        raw = '{"Foreground": {"abc": {"TCP": {"80": {"HTTP": true}}}}}'
        assert prod.serve_config_active(raw) is True

    def test_unparseable_output_is_treated_as_active(self):
        """Verify an unexpected answer leaves any existing share alone."""
        assert prod.serve_config_active("permission denied") is True


class _ScriptedServer:
    """A Server stand-in whose /health answers follow a script."""

    def __init__(self, answers):
        self.answers = list(answers)
        self.stops = 0
        self.starts = 0

    def healthy(self, timeout=None):
        return self.answers.pop(0)

    def stop(self):
        self.stops += 1

    def start(self):
        self.starts += 1
        return True


class TestSupervisorCheckHealth:
    """Tests for Supervisor.check_health() — restarting a live but deaf server."""

    @staticmethod
    def _supervisor(monkeypatch, answers):
        """Build a Supervisor around a scripted server, without touching git."""
        monkeypatch.setattr(prod, "head_commit", lambda: "abc123")
        supervisor = prod.Supervisor("127.0.0.1", 8080, 60, auto_pull=False)
        supervisor.server = _ScriptedServer(answers)
        return supervisor

    def test_isolated_misses_are_tolerated(self, monkeypatch):
        """Verify a success between misses resets the count, so no restart happens."""
        misses = prod.HEALTH_FAILURES_BEFORE_RESTART - 1
        answers = ([False] * misses + [True]) * 2
        supervisor = self._supervisor(monkeypatch, answers)
        restarts = [supervisor.check_health() for _ in answers]
        assert not any(restarts)
        assert supervisor.server.stops == 0

    def test_consecutive_misses_restart_the_server(self, monkeypatch):
        """Verify the Nth consecutive miss stops and restarts the server once."""
        n = prod.HEALTH_FAILURES_BEFORE_RESTART
        supervisor = self._supervisor(monkeypatch, [False] * n)
        restarts = [supervisor.check_health() for _ in range(n)]
        assert restarts == [False] * (n - 1) + [True]
        assert (supervisor.server.stops, supervisor.server.starts) == (1, 1)
        assert supervisor.health_failures == 0


class TestServerHealthy:
    """Tests for Server.healthy() against a real local HTTP listener."""

    def test_answers_true_while_health_responds(self):
        """Verify a 200 from /health counts as healthy."""

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200 if self.path == "/health" else 404)
                self.end_headers()

            def log_message(self, *args):
                pass

        httpd = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            assert prod.Server("127.0.0.1", httpd.server_address[1]).healthy(timeout=5)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_answers_false_when_nothing_listens(self):
        """Verify a closed port — what a Proactor loop leaves after a failed accept — is unhealthy."""
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        assert prod.Server("127.0.0.1", port).healthy(timeout=2) is False

    def test_probes_the_address_the_server_is_bound_to(self, monkeypatch):
        """Verify a server bound to one address is probed there, under an allowlisted Host.

        Probing loopback instead never gets an answer, so the watchdog would
        restart a working server for ever.
        """
        requests = []

        def refuse(request, timeout):
            requests.append(request)
            raise OSError("refused")

        monkeypatch.setattr(prod.urllib.request, "urlopen", refuse)
        prod.Server("192.168.1.5", 8080).healthy()
        assert requests[0].full_url == "http://192.168.1.5:8080/health"
        assert requests[0].get_header("Host") == "127.0.0.1:8080"

    @pytest.mark.parametrize(
        ("bind_host", "expected"),
        [
            ("127.0.0.1", "127.0.0.1"),
            ("localhost", "127.0.0.1"),
            ("0.0.0.0", "127.0.0.1"),
            ("::", "127.0.0.1"),
            ("", "127.0.0.1"),
            ("fd7a::1", "[fd7a::1]"),
        ],
    )
    def test_probe_host(self, bind_host, expected):
        """Verify a wildcard bind is probed on loopback and IPv6 is bracketed."""
        assert prod.probe_host(bind_host) == expected


class TestBuildEnv:
    """Tests for build_env()."""

    BOOTLOADER = "/home/u/.vscode/extensions/ms-vscode.js-debug/src/bootloader.js"

    def test_strips_vscode_auto_attach(self):
        """Verify the js-debug bootloader and its inspector options are dropped."""
        env = prod.build_env(
            {
                "NODE_OPTIONS": f"--require {self.BOOTLOADER}",
                "VSCODE_INSPECTOR_OPTIONS": '{"inspectorIpc":"x"}',
                "PATH": "/usr/bin",
            }
        )
        assert env == {"PATH": "/usr/bin"}

    def test_keeps_other_node_options(self):
        """Verify unrelated NODE_OPTIONS flags survive the strip."""
        env = prod.build_env(
            {"NODE_OPTIONS": f"--max-old-space-size=4096 -r {self.BOOTLOADER}"}
        )
        assert env["NODE_OPTIONS"] == "--max-old-space-size=4096"

    def test_keeps_unrelated_require(self):
        """Verify a --require that is not the debugger is left alone."""
        env = prod.build_env({"NODE_OPTIONS": "--require ./instrument.js"})
        assert env["NODE_OPTIONS"] == "--require ./instrument.js"

    def test_does_not_mutate_input(self):
        """Verify the caller's environment mapping is left unchanged."""
        environ = {"NODE_OPTIONS": f"--require={self.BOOTLOADER}"}
        env = prod.build_env(environ)
        assert "NODE_OPTIONS" not in env
        assert environ == {"NODE_OPTIONS": f"--require={self.BOOTLOADER}"}


def _recording_popen(started: list):
    """Stand in for Popen: record argv and return a process that stays up."""

    class _Running:
        def poll(self):
            return None

    def popen(argv, **_):
        started.append(argv)
        return _Running()

    return popen


class TestTailnetIngress:
    """Tests for the loopback port reserved for ``tailscale serve``."""

    def test_server_opens_the_ingress_listener_when_sharing(self, monkeypatch):
        """Verify uvicorn is asked for the tailnet listener once one is reserved."""
        monkeypatch.setenv("TAILNET_INGRESS_PORT", "18081")
        started = []
        monkeypatch.setattr(prod.subprocess, "Popen", _recording_popen(started))
        monkeypatch.setattr(prod.Server, "healthy", lambda self, timeout=5: True)
        prod.Server("127.0.0.1", 8080).start()
        assert started[0][-2:] == ["--tailnet-port", "18081"]

    def test_server_opens_no_ingress_without_a_share(self, monkeypatch):
        """Verify nothing listens for tailnet traffic when not sharing."""
        monkeypatch.delenv("TAILNET_INGRESS_PORT", raising=False)
        started = []
        monkeypatch.setattr(prod.subprocess, "Popen", _recording_popen(started))
        monkeypatch.setattr(prod.Server, "healthy", lambda self, timeout=5: True)
        prod.Server("127.0.0.1", 8080).start()
        assert "--tailnet-port" not in started[0]

    def test_free_loopback_port_is_bindable(self):
        """Verify the reserved port is free for uvicorn to bind."""
        port = prod.free_loopback_port()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", port))


class TestFrontendDepsStamp:
    """Tests for knowing whether node_modules is a completed install."""

    @pytest.fixture
    def frontend(self, tmp_path, monkeypatch):
        """A frontend directory whose ``npm ci`` succeeds without running."""
        (tmp_path / "node_modules").mkdir()
        self._write_lock(tmp_path, version="1.0.0", react="19.0.0")
        monkeypatch.setattr(prod, "FRONTEND", tmp_path)
        self.installs = []
        monkeypatch.setattr(
            prod, "run_step", lambda argv, cwd, *_: self.installs.append(argv) or True
        )
        return tmp_path

    @staticmethod
    def _write_lock(frontend, version, react):
        """Write a lockfile pinning one dependency."""
        lock = {
            "version": version,
            "packages": {"": {"version": version}, "react": {"version": react}},
        }
        (frontend / "package-lock.json").write_text(json.dumps(lock), encoding="utf-8")

    def test_existing_directory_without_a_stamp_is_reinstalled(self, frontend):
        """An interrupted ``npm ci`` leaves a directory that must not be trusted."""
        assert prod.frontend_deps_current() is False

    def test_completed_install_is_current(self, frontend):
        """A finished install is recorded, so the next start skips it."""
        assert prod.install_frontend_deps("npm") is True
        assert prod.frontend_deps_current() is True

    def test_release_bump_does_not_reinstall(self, frontend):
        """The app's own version in the lockfile pins nothing."""
        prod.install_frontend_deps("npm")
        self._write_lock(frontend, version="1.0.1", react="19.0.0")
        assert prod.frontend_deps_current() is True

    def test_changed_dependency_reinstalls(self, frontend):
        """A lockfile pulled while prod was down is installed on the next start."""
        prod.install_frontend_deps("npm")
        self._write_lock(frontend, version="1.0.0", react="19.1.0")
        assert prod.frontend_deps_current() is False

    def test_failed_install_is_not_recorded(self, frontend, monkeypatch):
        """A failed ``npm ci`` is tried again next time."""
        monkeypatch.setattr(prod, "run_step", lambda argv, cwd, *_: False)
        assert prod.install_frontend_deps("npm") is False
        assert prod.frontend_deps_current() is False


class TestSupervisorCheckShare:
    """Tests for Supervisor.check_share() — keeping the tailnet URL alive."""

    class _Share:
        """A ``tailscale serve`` child that is running or has exited."""

        def __init__(self, exit_code=None):
            self.exit_code = exit_code

        def poll(self):
            """Return the exit code, or None while running."""
            return self.exit_code

    def _supervisor(self, monkeypatch, serve_proc):
        """Build a sharing Supervisor whose start_share only counts calls."""
        monkeypatch.setattr(prod, "head_commit", lambda: "abc123")
        supervisor = prod.Supervisor("127.0.0.1", 8080, 60, auto_pull=False)
        supervisor.share = prod.TailnetShare("h", "https://h", "--https=443")
        supervisor.serve_proc = serve_proc
        self.starts = 0

        def start_share():
            self.starts += 1
            supervisor.next_share_check = prod.time.monotonic() + 60
            supervisor.serve_proc = None

        monkeypatch.setattr(supervisor, "start_share", start_share)
        return supervisor

    def test_running_share_is_left_alone(self, monkeypatch):
        """Nothing is restarted while the child runs."""
        self._supervisor(monkeypatch, self._Share()).check_share()
        assert self.starts == 0

    def test_ended_share_is_restarted(self, monkeypatch):
        """A child that exited is started again."""
        self._supervisor(monkeypatch, self._Share(exit_code=1)).check_share()
        assert self.starts == 1

    def test_failed_restart_waits_before_the_next(self, monkeypatch):
        """A share that will not start is retried on a delay, not every second."""
        supervisor = self._supervisor(monkeypatch, self._Share(exit_code=1))
        supervisor.check_share()
        supervisor.check_share()
        assert self.starts == 1

    def test_unshared_server_never_starts_one(self, monkeypatch):
        """A machine that was not sharing does not begin to."""
        supervisor = self._supervisor(monkeypatch, None)
        supervisor.share = None
        supervisor.check_share()
        assert self.starts == 0


class TestRunStep:
    """Tests for run_step() — a build step that may fail or hang."""

    @pytest.mark.parametrize(("code", "expected"), [(0, True), (3, False)])
    def test_reports_the_exit_code(self, tmp_path, code, expected):
        """Verify success is exit code zero and nothing else."""
        argv = [sys.executable, "-c", f"raise SystemExit({code})"]
        assert prod.run_step(argv, tmp_path) is expected

    def test_a_hung_step_is_ended_with_its_children(self, tmp_path):
        """Verify the timeout ends the grandchild that is really stuck."""
        beat = tmp_path / "beat"
        child = (
            "import pathlib, time\n"
            "while True:\n"
            f"    pathlib.Path({str(beat)!r}).write_text(str(time.time()))\n"
            "    time.sleep(0.1)\n"
        )
        parent = (
            f"import subprocess, sys; subprocess.run([sys.executable, '-c', {child!r}])"
        )
        waits = []

        def wait_for_child():
            waits.append(1)
            deadline = time.monotonic() + 30
            while not beat.exists() and time.monotonic() < deadline:
                time.sleep(0.1)

        with pytest.raises(prod.StepTimedOutError):
            prod.run_step(
                [sys.executable, "-c", parent], tmp_path, wait_for_child, timeout=2
            )

        assert waits
        assert beat.exists()
        time.sleep(0.5)
        last = beat.read_text()
        time.sleep(1)
        assert beat.read_text() == last


class TestSupervisorTimedOutBuild:
    """Tests for Supervisor.redeploy() when the frontend build hangs or fails."""

    @staticmethod
    def _supervisor(monkeypatch, build):
        """Return a supervisor on ``old`` whose frontend build is ``build``."""
        monkeypatch.setattr(prod, "head_commit", lambda: "old")
        monkeypatch.setattr(prod, "log", lambda _message: None)
        monkeypatch.setattr(
            prod, "changed_paths_between", lambda old, new: ["frontend/src/App.tsx"]
        )
        monkeypatch.setattr(prod, "version_only_manifests", lambda *_: frozenset())
        monkeypatch.setattr(prod, "build_frontend", build)
        supervisor = prod.Supervisor("127.0.0.1", 8080, 15, auto_pull=True)
        supervisor.server = _ScriptedServer([])
        return supervisor

    def test_timed_out_commit_is_retried_later(self, monkeypatch):
        """Verify a hung build keeps the old version and is tried again."""

        def hang(_while_waiting):
            raise prod.StepTimedOutError("stuck")

        supervisor = self._supervisor(monkeypatch, hang)
        supervisor.redeploy("new")

        assert supervisor.deployed == "old"
        assert supervisor.should_deploy("new") is False
        assert supervisor.should_deploy("newer") is True
        supervisor.retry_failed_at = time.monotonic() - 1
        assert supervisor.should_deploy("new") is True

    def test_broken_commit_is_not_retried(self, monkeypatch):
        """Verify a build that really failed waits for the next commit."""
        supervisor = self._supervisor(monkeypatch, lambda _while_waiting: False)
        supervisor.redeploy("new")

        assert supervisor.should_deploy("new") is False
        assert supervisor.retry_failed_at is None
        assert supervisor.should_deploy("newer") is True

    def test_server_is_looked_after_during_the_build(self, monkeypatch):
        """Verify the build is handed the supervisor's own health check."""
        handed = []
        supervisor = self._supervisor(
            monkeypatch, lambda while_waiting: handed.append(while_waiting) or False
        )
        supervisor.redeploy("new")

        assert handed == [supervisor.keep_serving]
