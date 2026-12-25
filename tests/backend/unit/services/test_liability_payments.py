"""Tests for payments the user records on a loan, and how real ones replace them."""

from datetime import date
from unittest.mock import patch

import pytest

from backend.errors import EntityNotFoundException, ValidationException
from backend.models.liability import Liability
from backend.models.transaction import BankTransaction
from backend.services.analysis import AnalysisService
from backend.services.liabilities_service import LiabilitiesService
from backend.services.liability_payments import pair_by_date, superseded_payments
from backend.services.transactions_service import TransactionsService


class _FakeDate(date):
    """A date class whose today is 2024-05-10."""

    @classmethod
    def today(cls):
        """Return the frozen day."""
        return cls(2024, 5, 10)


@pytest.fixture(autouse=True)
def _frozen_today():
    """Freeze the service's clock on 2024-05-10."""
    with patch("backend.services.liabilities_service.date", _FakeDate):
        yield


@pytest.fixture
def service(db_session) -> LiabilitiesService:
    """The service on the test database."""
    return LiabilitiesService(db_session)


def _loan(db_session, **fields) -> int:
    """A 12-payment, interest-free loan of 1,200 due on the 5th from February."""
    loan = Liability(
        **{
            "name": "Loan",
            "category": "Liabilities",
            "tag": "Loan",
            "principal_amount": 1200.0,
            "interest_rate": 0.0,
            "term_months": 12,
            "start_date": "2024-01-05",
            "is_paid_off": 0,
            "created_date": "2024-01-05",
            **fields,
        }
    )
    db_session.add(loan)
    db_session.commit()
    return loan.id


def _pay(db_session, day: str, amount: float = 100.0) -> BankTransaction:
    """A real bank payment tagged to the loan."""
    row = BankTransaction(
        id=f"pay_{day}_{amount}", date=day, provider="leumi",
        account_name="Checking", description="loan", amount=-amount,
        category="Liabilities", tag="Loan", source="bank_transactions",
        type="normal", status="completed",
    )
    db_session.add(row)
    db_session.commit()
    return row


def _missing(service, loan_id: int) -> list[str]:
    """Dates the quick fill offers."""
    return [p["date"] for p in service.get_liability_analysis(loan_id)["missing_payments"]]


def _fill(service, loan_id: int) -> int:
    """Confirm everything the quick fill offers."""
    return service.add_payments(
        loan_id, service.get_liability_analysis(loan_id)["missing_payments"]
    )


class TestPairByDate:
    """One-to-one pairing of due dates with payment dates."""

    @pytest.mark.parametrize(
        ("wanted", "found", "expected"),
        [
            (["2024-02-26"], ["2024-03-01"], {0: 0}),
            (["2024-02-05"], ["2024-02-28"], {0: 0}),
            (["2024-02-05"], ["2024-03-05"], {}),
            (["2024-02-26", "2024-03-26"], ["2024-03-01", "2024-04-01"], {0: 0, 1: 1}),
            (["2024-02-05", "2024-02-20"], ["2024-02-19"], {1: 0}),
        ],
    )
    def test_pairs_the_nearest_dates_once(self, wanted, found, expected):
        """A date slips over a month end, and nobody is paired twice."""
        assert pair_by_date(wanted, found) == expected


class TestSupersededPayments:
    """Which recorded payments give way to a real one."""

    @pytest.mark.parametrize(
        ("recorded", "real", "expected"),
        [
            ([("2024-02-05", -100, 1)], [("2024-02-07", -137)], {0}),
            ([("2024-02-05", -100, 0)], [("2024-02-07", -137)], set()),
            ([("2024-02-05", -100, 0)], [("2024-02-07", -105)], {0}),
            ([("2024-02-05", -100, 1), ("2024-03-05", -100, 2)], [("2024-03-01", -100)], {1}),
            ([("2024-02-05", -100, 1), ("2024-02-09", -100, 0)], [("2024-02-06", -100)], {0}),
        ],
    )
    def test_rule(self, recorded, real, expected):
        """A scheduled one yields to any amount, an extra one to its own amount."""
        assert superseded_payments(recorded, real) == expected


class TestQuickFill:
    """What the plan offers to fill in, and what filling it does."""

    def test_offers_due_payments_without_one_on_file(self, db_session, service):
        """Only months up to today with no payment, at the plan's amount."""
        loan_id = _loan(db_session)
        _pay(db_session, "2024-03-07")

        offered = service.get_liability_analysis(loan_id)["missing_payments"]

        assert offered == [
            {"payment_number": 1, "date": "2024-02-05", "amount": 100.0},
            {"payment_number": 3, "date": "2024-04-05", "amount": 100.0},
            {"payment_number": 4, "date": "2024-05-05", "amount": 100.0},
        ]

    def test_a_payment_that_slipped_a_month_leaves_no_gap(self, db_session, service):
        """Payments due on the 26th and made on the 1st cover every month."""
        loan_id = _loan(db_session, start_date="2024-01-26")
        for day in ("2024-03-01", "2024-04-01", "2024-05-01"):
            _pay(db_session, day)

        analysis = service.get_liability_analysis(loan_id)

        assert analysis["missing_payments"] == []
        assert [r["actual_payment"] for r in analysis["actual_vs_expected"]] == [
            100.0, 100.0, 100.0, 0.0,
        ]

    def test_filling_counts_them_and_leaves_nothing_to_offer(self, db_session, service):
        """Every figure of the loan moves, and a second fill is refused."""
        loan_id = _loan(db_session)
        offered = service.get_liability_analysis(loan_id)["missing_payments"]

        assert service.add_payments(loan_id, offered) == 4

        analysis = service.get_liability_analysis(loan_id)
        assert analysis["missing_payments"] == []
        assert analysis["summary"]["payments_made"] == 4
        assert analysis["summary"]["remaining_balance"] == 800.0
        assert [p["superseded"] for p in analysis["recorded_payments"]] == [False] * 4
        assert [r["recorded_payment"] for r in analysis["actual_vs_expected"]] == [
            100.0
        ] * 4
        [series] = service.get_debt_over_time()["series"]
        assert series["points"][-1] == {"date": "2024-05-05", "balance": 800.0}
        with pytest.raises(ValidationException):
            service.add_payments(loan_id, offered)

    def test_one_bad_row_saves_none(self, db_session, service):
        """The write is all or nothing."""
        loan_id = _loan(db_session)
        offered = service.get_liability_analysis(loan_id)["missing_payments"]
        offered[-1]["amount"] = -5.0

        with pytest.raises(ValidationException):
            service.add_payments(loan_id, offered)

        assert service.get_liability_analysis(loan_id)["recorded_payments"] == []

    @pytest.mark.parametrize("number", [5, 99, 0])
    def test_a_payment_not_due_cannot_be_filled(self, db_session, service, number):
        """Only what is missing by today is a scheduled payment to fill."""
        loan_id = _loan(db_session)

        with pytest.raises(ValidationException):
            service.add_payments(
                loan_id,
                [{"date": "2024-05-05", "amount": 100.0, "payment_number": number}],
            )

    def test_a_paid_off_loan_is_offered_nothing(self, db_session, service):
        """Closing the loan ends the offer, whatever is missing."""
        loan_id = _loan(db_session)
        service.mark_paid_off(loan_id, "2024-05-01")

        assert _missing(service, loan_id) == []


class TestNeverCountedTwice:
    """A real transaction replaces the payment recorded in its place."""

    def test_a_late_transaction_replaces_the_filled_payment(self, db_session, service):
        """Counts stay put, and the real amount is the one that counts."""
        loan_id = _loan(db_session)
        _fill(service, loan_id)

        real = _pay(db_session, "2024-03-07", 108.5)

        analysis = service.get_liability_analysis(loan_id)
        assert analysis["summary"]["payments_made"] == 4
        assert analysis["summary"]["total_payments"] == 408.5
        assert [
            p["date"] for p in analysis["recorded_payments"] if p["superseded"]
        ] == ["2024-03-05"]
        assert service.get_liability(loan_id)["payments_made"] == 4
        [series] = service.get_debt_over_time()["series"]
        assert len(series["points"]) == 5

        real.tag = "Something Else"
        db_session.commit()
        assert service.get_liability(loan_id)["total_paid"] == 400.0

    def test_a_payment_added_by_hand_takes_the_gap_near_it(self, db_session, service):
        """It fills the month's gap, so any real amount replaces it later."""
        loan_id = _loan(db_session)
        service.add_payments(loan_id, [{"date": "2024-02-17", "amount": 90.0}])
        assert _missing(service, loan_id) == ["2024-03-05", "2024-04-05", "2024-05-05"]

        _pay(db_session, "2024-02-05", 130.0)

        assert service.get_liability(loan_id)["total_paid"] == 130.0

    def test_an_early_repayment_is_kept_beside_the_regular_one(
        self, db_session, service
    ):
        """A hand-added extra counts until its own transaction arrives."""
        loan_id = _loan(db_session)
        _pay(db_session, "2024-02-05")
        service.add_payments(loan_id, [{"date": "2024-02-10", "amount": 500.0}])
        assert service.get_liability(loan_id)["total_paid"] == 600.0

        _pay(db_session, "2024-02-12", 500.0)
        assert service.get_liability(loan_id)["total_paid"] == 600.0


class TestEditingARecordedPayment:
    """Changing or removing what was recorded."""

    def test_a_new_date_moves_it_to_another_month(self, db_session, service):
        """The month it left is offered again; the one it joined is not."""
        loan_id = _loan(db_session)
        service.add_payments(loan_id, [{"date": "2024-02-05", "amount": 100.0}])
        [payment] = service.get_liability_analysis(loan_id)["recorded_payments"]

        service.update_payment(loan_id, payment["id"], "2024-03-05", 110.0)

        assert _missing(service, loan_id) == ["2024-02-05", "2024-04-05", "2024-05-05"]
        _pay(db_session, "2024-03-06", 140.0)
        assert service.get_liability(loan_id)["total_paid"] == 140.0

    def test_removing_it_undoes_it(self, db_session, service):
        """A removed payment is offered again, and cannot be removed twice."""
        loan_id = _loan(db_session)
        service.add_payments(loan_id, [{"date": "2024-02-05", "amount": 100.0}])
        [payment] = service.get_liability_analysis(loan_id)["recorded_payments"]

        service.delete_payment(loan_id, payment["id"])

        assert service.get_liability(loan_id)["payments_made"] == 0
        assert "2024-02-05" in _missing(service, loan_id)
        with pytest.raises(EntityNotFoundException):
            service.delete_payment(loan_id, payment["id"])


class TestPaidOffAndReportedLoans:
    """What recorded payments may and may not conclude."""

    def test_they_can_pay_a_loan_off_and_removing_one_reopens_it(
        self, db_session, service
    ):
        """Each was confirmed by the user, so a full set clears the loan."""
        loan_id = _loan(db_session, term_months=3)
        _fill(service, loan_id)

        record = service.get_liability(loan_id)
        assert (record["is_paid_off"], record["fully_repaid"]) == (1, True)

        [last, *_] = service.get_liability_analysis(loan_id)["recorded_payments"]
        service.delete_payment(loan_id, last["id"])
        assert not service.get_liability(loan_id)["is_paid_off"]

    def test_the_reported_balance_only_moves_with_later_payments(
        self, db_session, service
    ):
        """Up to the report's date they change the count, not the balance."""
        loan_id = _loan(
            db_session,
            term_months=4,
            principal_amount=400.0,
            insurance_loan_key="policy:2024-01-05",
            reported_balance=250.0,
            reported_balance_date="2024-04-30",
        )
        service.add_payments(
            loan_id,
            [{"date": f"2024-0{m}-05", "amount": 100.0} for m in (2, 3, 4)],
        )
        record = service.get_liability(loan_id)
        assert (record["remaining_balance"], record["payments_made"]) == (250.0, 3)

        _fill(service, loan_id)

        record = service.get_liability(loan_id)
        assert (record["remaining_balance"], record["payments_made"]) == (150.0, 4)
        assert not record["is_paid_off"]


class TestRecordOnTheLoanOnly:
    """No figure outside the loan sees a recorded payment."""

    def test_money_figures_do_not_move(self, db_session, service):
        """Transactions, income, spending, debt payments and net worth stay put."""
        loan_id = _loan(db_session)
        _pay(db_session, "2024-02-05")

        def figures() -> list:
            """Everything the dashboard and budget read from."""
            db_session.expire_all()
            analysis = AnalysisService(db_session)
            return [
                analysis.get_overview(),
                analysis.get_net_worth_over_time(),
                analysis.get_debt_payments_over_time(),
                len(TransactionsService(db_session).get_data_for_analysis()),
            ]

        before = figures()
        _fill(service, loan_id)

        assert figures() == before
