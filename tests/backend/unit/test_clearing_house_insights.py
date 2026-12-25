"""Tests for what the app derives from the pension clearing house's data.

Covers the mirroring of loans taken against a pension/Keren Hishtalmut policy
onto the Liabilities page.
"""

import json

from sqlalchemy import select

from backend.data_fixes import run_pending_data_fixes
from backend.models.insurance_account import InsuranceAccount
from backend.models.liability import Liability
from backend.models.transaction import BankTransaction
from backend.services.liabilities_service import LiabilitiesService
from backend.services.tagging_service import CategoriesTagsService

LOAN = {
    "amount": 30000.0,
    "balance": 18000.0,
    "interest_pct": 3.5,
    "monthly_payment": 670.0,
    "payments_months": 48,
    "received": "2025-01-15",
    "ends": "2029-01-15",
}


def _liabilities(db_session) -> list[Liability]:
    """Every stored liability."""
    return list(db_session.execute(select(Liability)).scalars().all())


class TestSyncInsuranceLoans:
    """``LiabilitiesService.sync_insurance_loans``."""

    def test_a_loan_becomes_a_tagged_liability(self, db_session):
        """Verify the liability, its terms and its Liabilities tag."""
        LiabilitiesService(db_session).sync_insurance_loans(
            "7-925-053655", "Keren Hishtalmut", "Some Fund Ltd", [LOAN]
        )

        [liability] = _liabilities(db_session)
        assert liability.tag == "Pension Loan 7-925-053655"
        assert (liability.principal_amount, liability.interest_rate) == (30000.0, 3.5)
        assert (liability.term_months, liability.start_date) == (48, "2025-01-15")
        assert liability.lender == "Some Fund Ltd"
        assert not liability.is_paid_off
        tags = CategoriesTagsService(db_session).categories_and_tags["Liabilities"]
        assert "Pension Loan 7-925-053655" in tags

    def test_a_rescrape_updates_rather_than_duplicates(self, db_session):
        """Verify the loan key keeps one liability per loan."""
        service = LiabilitiesService(db_session)
        service.sync_insurance_loans("7-925-053655", "KH", None, [LOAN])

        service.sync_insurance_loans(
            "007-925-053655", "KH", None, [{**LOAN, "interest_pct": 3.9}]
        )

        [liability] = _liabilities(db_session)
        assert liability.interest_rate == 3.9

    def test_a_repaid_loan_is_marked_paid_off(self, db_session):
        """Verify a zero balance closes the liability on the loan's end date."""
        service = LiabilitiesService(db_session)
        service.sync_insurance_loans("7-925-053655", "KH", None, [LOAN])

        service.sync_insurance_loans(
            "7-925-053655", "KH", None, [{**LOAN, "balance": 0}], as_of="2029-01-31"
        )

        [liability] = _liabilities(db_session)
        assert liability.is_paid_off
        assert liability.paid_off_date == "2029-01-15"

    def test_a_loan_repaid_early_is_not_closed_in_the_future(self, db_session):
        """Verify it closes on the date of the zero balance, not its scheduled end."""
        service = LiabilitiesService(db_session)
        service.sync_insurance_loans("7-925-053655", "KH", None, [LOAN])

        service.sync_insurance_loans(
            "7-925-053655", "KH", None, [{**LOAN, "balance": 0}], as_of="2026-05-31"
        )

        [liability] = _liabilities(db_session)
        assert liability.paid_off_date == "2026-05-31"

    def test_a_later_loan_on_the_policy_gets_its_own_tag(self, db_session):
        """Verify a new loan does not collide with the repaid one before it."""
        service = LiabilitiesService(db_session)
        service.sync_insurance_loans("7-925-053655", "KH", None, [{**LOAN, "balance": 0}])

        created = service.sync_insurance_loans(
            "7-925-053655", "KH", None, [{**LOAN, "received": "2026-02-01"}]
        )

        assert created == 1
        assert {(loan.tag, bool(loan.is_paid_off)) for loan in _liabilities(db_session)} == {
            ("Pension Loan 7-925-053655", True),
            ("Pension Loan 7-925-053655 2026-02-01", False),
        }

    def test_loans_without_an_amount_or_start_are_ignored(self, db_session):
        """Verify incomplete loan rows never create a liability."""
        LiabilitiesService(db_session).sync_insurance_loans(
            "7-925-053655", "KH", None, [{**LOAN, "amount": 0}, {**LOAN, "received": None}]
        )

        assert _liabilities(db_session) == []


def _payment(db_session, day: str, amount: float) -> None:
    """Store one bank payment tagged to the synced loan."""
    db_session.add(
        BankTransaction(
            id=f"pay_{day}", date=day, provider="leumi", account_name="Checking",
            description="loan payment", amount=-amount, category="Liabilities",
            tag="Pension Loan 7-925-053655", source="bank_transactions",
            type="normal", status="completed",
        )
    )
    db_session.commit()


class TestReportedLoanBalance:
    """The balance the provider reports is the one the app shows."""

    @staticmethod
    def _sync(db_session, balance: float | None, as_of: str) -> LiabilitiesService:
        """Sync the loan with a reported balance and return the service."""
        service = LiabilitiesService(db_session)
        service.sync_insurance_loans(
            "7-925-053655", "KH", None, [{**LOAN, "balance": balance}], as_of
        )
        return service

    def test_the_reported_balance_is_shown_everywhere(self, db_session):
        """Verify card, analysis and debt line all follow the report."""
        service = self._sync(db_session, 18000.0, "2026-08-31")

        [loan] = service.get_all_liabilities()
        assert loan["remaining_balance"] == 18000.0
        assert loan["payments_made"] == 0
        # 30,000 at 3.5% over 48 months is down to 18,000 after 20 payments.
        assert loan["schedule_position"] == 20
        assert loan["percent_paid"] == 41.67
        summary = service.get_liability_analysis(loan["id"])["summary"]
        assert summary["remaining_balance"] == 18000.0
        assert summary["percent_paid"] == 41.67
        assert service.get_debt_over_time()["total"] == [
            {"date": "2025-01-15", "balance": 30000.0},
            {"date": "2026-08-31", "balance": 18000.0},
        ]

    def test_only_payments_after_the_report_are_taken_off(self, db_session):
        """Verify an earlier payment is not counted twice and a later one is."""
        service = self._sync(db_session, 18000.0, "2026-08-31")
        _payment(db_session, "2026-08-15", 670.0)
        _payment(db_session, "2026-09-15", 670.0)

        [loan] = service.get_all_liabilities()

        # 18,000 plus a month at 3.5% (52.50), less the September payment.
        assert loan["remaining_balance"] == 17382.5
        assert service.get_debt_over_time()["series"][0]["points"][-2:] == [
            {"date": "2026-08-31", "balance": 18000.0},
            {"date": "2026-09-15", "balance": 17382.5},
        ]

    def test_an_older_or_missing_balance_changes_nothing(self, db_session):
        """Verify the newest report wins and a report without a figure is ignored."""
        self._sync(db_session, 18000.0, "2026-08-31")
        self._sync(db_session, 18600.0, "2026-07-31")
        service = self._sync(db_session, None, "2026-09-30")

        [loan] = service.get_all_liabilities()
        assert loan["remaining_balance"] == 18000.0
        assert loan["reported_balance_date"] == "2026-08-31"

    def test_a_balance_above_the_principal_is_shown_as_nothing_repaid(self, db_session):
        """Verify accrued interest on top of the loan reads as 0% paid."""
        service = self._sync(db_session, 30500.0, "2026-08-31")

        [loan] = service.get_all_liabilities()
        assert (loan["remaining_balance"], loan["percent_paid"]) == (30500.0, 0.0)

    def test_a_loan_synced_earlier_gets_the_balance_on_file(self, db_session):
        """Verify the startup fix fills in the balance stored with the policy."""
        service = self._sync(db_session, None, "2026-08-31")
        db_session.add(
            InsuranceAccount(
                provider="mislaka", policy_id="007-925-053655",
                policy_type="hishtalmut", account_name="KH",
                details=json.dumps({"source_date": "2026-08-31", "loans": [LOAN]}),
            )
        )
        db_session.commit()
        assert service.get_all_liabilities()[0]["remaining_balance"] == 30000.0

        run_pending_data_fixes(db_session)

        [loan] = service.get_all_liabilities()
        assert loan["remaining_balance"] == 18000.0
        assert loan["reported_balance_date"] == "2026-08-31"


class TestScrapeMirrorsLoans:
    """A clearing-house scrape carrying a loan puts it on the Liabilities page."""

    def test_post_save_syncs_loans_from_details(self, db_session):
        """Verify the ingestion hands each policy's loans to the liability sync."""
        from contextlib import contextmanager
        from datetime import date
        from types import SimpleNamespace
        from unittest.mock import patch

        from backend.services.scrape_ingestion import InsuranceIngestion

        ingestion = InsuranceIngestion(
            "insurances", "mislaka", "Clearing house", date(2026, 1, 1), "test"
        )
        meta = {
            "provider": "mislaka",
            "policy_id": "7-925-053655",
            "policy_type": "hishtalmut",
            "account_name": "Keren Hishtalmut",
            "balance": 12000.0,
            "balance_date": "2026-08-31",
            "details": json.dumps(
                {
                    "manufacturer": "Some Fund Ltd",
                    "source_date": "2026-08-31",
                    "loans": [LOAN],
                }
            ),
        }

        @contextmanager
        def db_context():
            yield db_session

        with patch(
            "backend.services.scrape_ingestion.get_db_context", side_effect=db_context
        ):
            ingestion.after_save(
                SimpleNamespace(accounts=[SimpleNamespace(metadata=meta)], extras={})
            )

        [liability] = _liabilities(db_session)
        assert liability.name == "Keren Hishtalmut — loan"
        assert liability.reported_balance == 18000.0
        assert liability.reported_balance_date == "2026-08-31"
        assert liability.lender == "Some Fund Ltd"
