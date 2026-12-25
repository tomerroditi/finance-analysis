"""
Unit tests for ScrapingHistoryRepository operations.
"""

from datetime import date

from sqlalchemy.orm import Session

from backend.models.scraping import ScrapingHistory
from backend.repositories.scraping_history_repository import ScrapingHistoryRepository


class TestScrapingHistoryRepository:
    """Tests for ScrapingHistoryRepository operations."""

    def test_record_scrape_start(self, db_session: Session):
        """Verify recording a scrape start returns an ID."""
        repo = ScrapingHistoryRepository(db_session)
        scrape_id = repo.record_scrape_start(
            service_name="credit_cards",
            provider_name="isracard",
            account_name="Main Card",
            start_date=date(2024, 1, 15),
        )

        assert isinstance(scrape_id, int)
        assert scrape_id > 0

    def test_record_scrape_end_success(self, db_session: Session):
        """Verify recording scrape end with success status."""
        repo = ScrapingHistoryRepository(db_session)
        scrape_id = repo.record_scrape_start(
            service_name="credit_cards",
            provider_name="isracard",
            account_name="Main Card",
            start_date=date(2024, 1, 15),
        )

        repo.record_scrape_end(scrape_id, status=repo.SUCCESS)

        status = repo.get_scraping_status(scrape_id)
        assert status == "success"

    def test_record_scrape_end_failed(self, db_session: Session):
        """Verify recording scrape end with failed status and error message."""
        repo = ScrapingHistoryRepository(db_session)
        scrape_id = repo.record_scrape_start(
            service_name="banks",
            provider_name="hapoalim",
            account_name="Checking",
            start_date=date(2024, 1, 15),
        )

        repo.record_scrape_end(
            scrape_id,
            status=repo.FAILED,
            error_message="Connection timeout",
        )

        status = repo.get_scraping_status(scrape_id)
        assert status == "failed"
        message, _error_type = repo.get_error(scrape_id)
        assert message == "Connection timeout"

    def test_get_scraping_status(self, db_session: Session):
        """Verify getting status by scrape ID."""
        repo = ScrapingHistoryRepository(db_session)
        scrape_id = repo.record_scrape_start(
            service_name="credit_cards",
            provider_name="isracard",
            account_name="Main Card",
            start_date=date(2024, 1, 15),
        )

        status = repo.get_scraping_status(scrape_id)
        assert status == "in_progress"

    def test_get_scraping_status_not_found(self, db_session: Session):
        """Verify None returned for non-existent scrape ID."""
        repo = ScrapingHistoryRepository(db_session)
        status = repo.get_scraping_status(999)
        assert status is None

    def test_get_error_returns_detail_and_category(self, db_session: Session):
        """Verify get_error returns both halves of a failure in one query."""
        repo = ScrapingHistoryRepository(db_session)
        scrape_id = repo.record_scrape_start(
            service_name="banks",
            provider_name="onezero",
            account_name="Main",
            start_date=date(2024, 1, 15),
        )

        repo.record_scrape_end(
            scrape_id,
            repo.FAILED,
            error_message="login unknown_error: HTTP 503 — body: blocked",
            error_type="GENERAL_ERROR",
        )

        message, error_type = repo.get_error(scrape_id)
        assert message == "login unknown_error: HTTP 503 — body: blocked"
        assert error_type == "GENERAL_ERROR"

    def test_get_error_for_missing_record(self, db_session: Session):
        """Verify get_error returns a pair of Nones rather than raising."""
        repo = ScrapingHistoryRepository(db_session)
        assert repo.get_error(999) == (None, None)

    def test_get_error_type_defaults_to_none_when_not_supplied(
        self, db_session: Session
    ):
        """Verify a caller that omits error_type leaves it NULL.

        Rows written this way mean "category unknown"; the client falls back to
        showing the stored message, which is how pre-existing history behaves.
        """
        repo = ScrapingHistoryRepository(db_session)
        scrape_id = repo.record_scrape_start(
            service_name="banks",
            provider_name="hapoalim",
            account_name="Checking",
            start_date=date(2024, 1, 15),
        )

        repo.record_scrape_end(scrape_id, repo.FAILED, "something went wrong")
        assert repo.get_error(scrape_id) == ("something went wrong", None)

    def test_get_last_successful_scrape_date(self, db_session: Session):
        """The newest success counts, not an older one or a later failure."""
        repo = ScrapingHistoryRepository(db_session)
        db_session.add_all(
            ScrapingHistory(
                service_name="credit_cards", provider_name="isracard",
                account_name="Main Card", date=scraped_at, status=status,
            )
            for scraped_at, status in (
                ("2024-01-15T09:00:00", repo.SUCCESS),
                ("2024-01-10T09:00:00", repo.SUCCESS),
                ("2024-01-20T09:00:00", repo.FAILED),
            )
        )
        db_session.commit()

        assert (
            repo.get_last_successful_scrape_date(
                "credit_cards", "isracard", "Main Card"
            )
            == "2024-01-15T09:00:00"
        )

    def test_get_last_successful_scrape_date_none(self, db_session: Session):
        """Verify None returned when no successful scrapes exist."""
        repo = ScrapingHistoryRepository(db_session)

        # Only failed scrapes
        id1 = repo.record_scrape_start(
            "credit_cards", "isracard", "Main Card", date(2024, 1, 10)
        )
        repo.record_scrape_end(id1, repo.FAILED, "Error")

        result = repo.get_last_successful_scrape_date(
            "credit_cards", "isracard", "Main Card"
        )
        assert result is None


class TestScrapingHistoryRepositoryUpdateStatus:
    """Tests for update_status method."""

    def test_update_status_changes_status(self, db_session: Session):
        """Verify update_status transitions a record from one status to another."""
        repo = ScrapingHistoryRepository(db_session)
        scrape_id = repo.record_scrape_start(
            "banks", "hapoalim", "Checking", date(2024, 3, 1),
            status=repo.WAITING_FOR_2FA,
        )

        assert repo.get_scraping_status(scrape_id) == "waiting_for_2fa"

        repo.update_status(scrape_id, repo.IN_PROGRESS)

        assert repo.get_scraping_status(scrape_id) == "in_progress"
