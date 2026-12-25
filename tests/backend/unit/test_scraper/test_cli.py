"""Tests for the scraper package's command line."""

import logging

import pytest

from scraper import __main__ as cli


class TestCliFlags:
    """Tests for the documented flags."""

    @pytest.mark.parametrize(
        ("argv", "headless"),
        [
            (["hapoalim"], "true"),
            (["hapoalim", "--show-browser"], "false"),
            (["hapoalim", "--headless", "false"], "false"),
        ],
    )
    def test_show_browser_turns_headless_off(self, argv, headless):
        """Both spellings open a visible browser; the default stays headless."""
        assert cli.build_parser().parse_args(argv).headless == headless

    @pytest.mark.parametrize("verbose", [True, False])
    def test_verbose_prints_the_debug_log(self, monkeypatch, capsys, verbose):
        """``--verbose`` sends the scraper's own debug lines to stderr."""

        async def run_scraper(_args) -> int:
            logging.getLogger("scraper.providers.example").debug("a detail")
            return 0

        root, package = logging.getLogger(), logging.getLogger("scraper")
        monkeypatch.setattr(root, "handlers", [])
        monkeypatch.setattr(package, "level", package.level)
        monkeypatch.setattr(cli, "run_scraper", run_scraper)
        monkeypatch.setattr(
            "sys.argv", ["scraper", "hapoalim", *(["--verbose"] if verbose else [])]
        )

        try:
            with pytest.raises(SystemExit) as done:
                cli.main()
        finally:
            package.manager._clear_cache()

        assert done.value.code == 0
        assert ("a detail" in capsys.readouterr().err) is verbose
