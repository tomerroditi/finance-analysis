"""Unit tests for the small developer scripts under .claude/scripts/."""

from __future__ import annotations

import importlib.util
import os
import re
import subprocess
import sys
import types
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / ".claude" / "scripts"


def _load(name: str) -> types.ModuleType:
    """Load a script by path (``.claude`` is not an importable package)."""
    spec = importlib.util.spec_from_file_location(name, SCRIPTS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


with_server = _load("with_server")
scaffold = _load("scaffold_feature")


class TestResolveArgv:
    """Tests for launching a program by its bare name without a shell."""

    def test_a_script_on_path_is_launched_by_its_bare_name(self, monkeypatch, tmp_path):
        """A Windows ``.cmd`` (what ``npm`` really is) or a POSIX script starts."""
        if sys.platform == "win32":
            (tmp_path / "fad-tool.cmd").write_text("@echo started %1\n")
        else:
            tool = tmp_path / "fad-tool"
            tool.write_text('#!/bin/sh\necho "started $1"\n')
            tool.chmod(0o755)
        monkeypatch.setenv("PATH", str(tmp_path), prepend=os.pathsep)

        done = subprocess.run(
            with_server.resolve_argv(["fad-tool", "now"]),
            capture_output=True,
            text=True,
            check=True,
        )

        assert done.stdout.strip() == "started now"

    def test_an_unknown_program_is_left_alone(self):
        """The launch itself reports what is missing."""
        argv = ["fad-no-such-program", "run"]
        assert with_server.resolve_argv(argv) == argv


class TestScaffoldNames:
    """Tests for the names the scaffold derives from a feature."""

    @pytest.mark.parametrize(
        ("feature", "singular"),
        [
            ("invoice_items", "invoice_item"),
            ("business", "business"),
            ("address", "address"),
            ("status", "status"),
            ("budget", "budget"),
        ],
    )
    def test_only_a_plural_s_is_dropped(self, feature, singular):
        """A word that ends in "s" anyway is not cut short."""
        assert scaffold.generate_names(feature).singular == singular


class TestDesktopAuditPages:
    """Tests for the desktop screenshot sweep's page list."""

    def test_every_page_of_the_app_is_listed(self):
        """A route missing here would be skipped without a word."""
        app = (ROOT / "frontend" / "src" / "App.tsx").read_text(encoding="utf-8")
        audit = (SCRIPTS / "desktop_audit.cjs").read_text(encoding="utf-8")
        inside_layout = app.split('<Route path="/" element={<Layout />}>')[1]
        routes = set(re.findall(r'path="([a-z-]+)"', inside_layout))
        # Redirects to /early-retirement and /data-sources.
        routes -= {"fire-calculator", "data-flow"}

        assert "wealth" in routes
        assert {r for r in routes if f'"/{r}"' not in audit} == set()
