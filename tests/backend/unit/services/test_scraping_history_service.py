"""Tests for ScrapingHistoryService."""

from unittest.mock import MagicMock

from backend.services.scraping_history_service import ScrapingHistoryService


class TestGetLastScrapeDates:
    """The scrape-history read that the hosted demo depends on.

    This logic lives outside ``ScrapingService`` on purpose: that module
    imports the scraper adapter, and therefore Playwright, which serverless
    deployments do not install. Anything asserted here has to hold without
    the scraper stack.
    """

    @staticmethod
    def _service(accounts, dates, by_status=()):
        """Build a service over stubbed repositories."""
        svc = ScrapingHistoryService(MagicMock())
        svc.credentials_repo = MagicMock()
        svc.credentials_repo.list_accounts.return_value = [
            {"storage_mode": "all", **account} for account in accounts
        ]
        svc.scraping_history_repo = MagicMock()
        svc.scraping_history_repo.get_last_successful_scrape_date.side_effect = (
            lambda s, p, a: dates.get((s, p, a))
        )
        svc.scraping_history_repo.get_last_scrape_dates_by_status.return_value = list(
            by_status
        )
        svc.schedule_repo = MagicMock()
        svc.schedule_repo.get_default.return_value = (7, 9)
        svc.schedule_repo.get_all.return_value = {}
        return svc

    def test_reports_the_schedule_each_account_follows(self):
        """An account's own schedule wins; one that asks at each sync has none."""
        accounts = [
            {"service": "banks", "provider": "hapoalim", "account_name": "Main"},
            {"service": "banks", "provider": "leumi", "account_name": "Main"},
            {
                "service": "banks",
                "provider": "yahav",
                "account_name": "Asks",
                "storage_mode": "no_password",
            },
        ]
        svc = self._service(accounts, {})
        svc.schedule_repo.get_default.return_value = (30, 9)
        svc.schedule_repo.get_all.return_value = {
            ("banks", "leumi", "Main"): MagicMock(interval_days=3)
        }

        result = svc.get_last_scrape_dates()

        assert [r["sync_interval_days"] for r in result] == [30, 3, 0]

    def test_pairs_each_configured_account_with_its_last_success(self):
        """Every configured account gets one row carrying its watermark."""
        accounts = [
            {"service": "banks", "provider": "hapoalim", "account_name": "Main"},
            {"service": "credit_cards", "provider": "max", "account_name": "Family"},
        ]
        dates = {
            ("banks", "hapoalim", "Main"): "2026-09-01T08:30:00",
            ("credit_cards", "max", "Family"): "2026-09-02T08:35:00",
        }

        result = self._service(accounts, dates).get_last_scrape_dates()

        assert result == [
            {
                "service": "banks",
                "provider": "hapoalim",
                "account_name": "Main",
                "last_scrape_date": "2026-09-01T08:30:00",
                "last_failed_date": None,
                "sync_interval_days": 7,
            },
            {
                "service": "credit_cards",
                "provider": "max",
                "account_name": "Family",
                "last_scrape_date": "2026-09-02T08:35:00",
                "last_failed_date": None,
                "sync_interval_days": 7,
            },
        ]

    def test_never_scraped_account_is_listed_with_a_null_date(self):
        """An account with no successful scrape still gets a card, not a gap."""
        accounts = [
            {"service": "banks", "provider": "leumi", "account_name": "Savings"}
        ]

        result = self._service(accounts, {}).get_last_scrape_dates()

        assert result == [
            {
                "service": "banks",
                "provider": "leumi",
                "account_name": "Savings",
                "last_scrape_date": None,
                "last_failed_date": None,
                "sync_interval_days": 7,
            }
        ]

    def test_reports_the_last_failure_and_only_failures(self):
        """A failed attempt is dated; a success or an abort is not one."""
        accounts = [
            {"service": "banks", "provider": "hapoalim", "account_name": "Main"},
            {"service": "banks", "provider": "leumi", "account_name": "Main"},
        ]
        by_status = [
            ("banks", "hapoalim", "Main", "failed", "2026-09-03T09:00:00"),
            ("banks", "hapoalim", "Main", "success", "2026-09-01T08:30:00"),
            ("banks", "leumi", "Main", "canceled", "2026-09-04T09:00:00"),
        ]

        result = self._service(accounts, {}, by_status).get_last_scrape_dates()

        assert [r["last_failed_date"] for r in result] == ["2026-09-03T09:00:00", None]

    def test_no_configured_accounts_yields_no_rows(self):
        """Nothing connected is an empty list, not an error."""
        assert self._service([], {}).get_last_scrape_dates() == []

    def test_scrape_history_is_keyed_by_the_full_account_identity(self):
        """Lookups pass service AND provider AND account, never a bare name.

        Two providers can use the same account name, and the history table
        is keyed on all three.
        """
        accounts = [
            {"service": "banks", "provider": "hapoalim", "account_name": "Main"}
        ]
        svc = self._service(accounts, {})

        svc.get_last_scrape_dates()

        svc.scraping_history_repo.get_last_successful_scrape_date.assert_called_once_with(
            "banks", "hapoalim", "Main"
        )
