"""Tests for LiabilitiesService using real in-memory SQLite database."""

from datetime import date
from unittest.mock import patch

import pandas as pd
import pytest
from sqlalchemy import select

from backend.errors import ValidationException
from backend.models.liability import Liability, LiabilityTransaction
from backend.models.transaction import BankTransaction
from backend.services.liabilities_service import LiabilitiesService, _optional_number


class _FakeDate(date):
    """Date subclass that overrides today() for testing."""

    _today = date(2023, 12, 15)

    @classmethod
    def today(cls):
        return cls._today


class TestLiabilitiesService:
    """Tests for LiabilitiesService covering amortization, enrichment, and analysis."""

    def test_calculate_amortization_schedule(self):
        """Verify standard amortization: 12000 at 6% for 12 months produces correct schedule."""
        schedule = LiabilitiesService.calculate_amortization_schedule(
            principal=12000.0,
            annual_rate=6.0,
            term_months=12,
            start_date=date(2024, 1, 1),
        )

        assert len(schedule) == 12
        # Monthly payment ≈ 1032.80 (standard annuity formula)
        assert abs(schedule[0]["payment"] - 1032.80) < 0.01
        # First interest ≈ 12000 * 0.005 = 60.0
        assert abs(schedule[0]["interest_portion"] - 60.0) < 0.01
        # Last remaining balance ≈ 0
        assert abs(schedule[-1]["remaining_balance"]) < 0.01

    def test_calculate_amortization_zero_rate(self):
        """Verify zero-interest amortization: equal payments with no interest."""
        schedule = LiabilitiesService.calculate_amortization_schedule(
            principal=12000.0,
            annual_rate=0.0,
            term_months=12,
            start_date=date(2024, 1, 1),
        )

        assert len(schedule) == 12
        assert abs(schedule[0]["payment"] - 1000.0) < 0.01
        assert schedule[0]["interest_portion"] == 0.0
        assert abs(schedule[-1]["remaining_balance"]) < 0.01

    def test_get_all_liabilities_with_metrics(self, db_session, seed_liabilities):
        """Verify get_all_liabilities returns enriched records with only active entries by default."""
        service = LiabilitiesService(db_session)
        liabilities = service.get_all_liabilities(include_paid_off=False)

        assert len(liabilities) == 1
        record = liabilities[0]
        assert record["name"] == "Car Loan"

        # Enriched calculated fields must be present
        assert "monthly_payment" in record
        assert "total_interest" in record
        assert "remaining_balance" in record
        assert "total_paid" in record
        assert "percent_paid" in record

        # 3 payments of 1150 each
        assert abs(record["total_paid"] - 3450.0) < 0.01
        assert record["percent_paid"] > 0

    def test_get_liability_analysis(self, db_session, seed_liabilities):
        """Verify get_liability_analysis returns schedule, transactions, and summary."""
        service = LiabilitiesService(db_session)
        car_loan = seed_liabilities["liabilities"][0]
        analysis = service.get_liability_analysis(car_loan.id)

        assert "schedule" in analysis
        assert "transactions" in analysis
        assert "actual_vs_expected" in analysis
        assert "summary" in analysis

        # 48-month loan → 48 schedule entries
        assert len(analysis["schedule"]) == 48

        # 4 transactions: 1 disbursement + 3 payments
        assert len(analysis["transactions"]) == 4

        summary = analysis["summary"]
        assert summary["payments_made"] == 3
        assert abs(summary["total_payments"] - 3450.0) < 0.01
        assert abs(summary["total_receipts"] - 50000.0) < 0.01
        # Remaining balance is read off the schedule after 3 payments —
        # interest portions are NOT counted as principal reduction.
        expected_balance = analysis["schedule"][2]["remaining_balance"]
        assert abs(summary["remaining_balance"] - expected_balance) < 0.01
        # Strictly greater than the naive principal - payments figure
        assert summary["remaining_balance"] > 50000.0 - 3450.0

    def test_analysis_interest_paid_from_actual_payments(self, db_session, seed_liabilities):
        """Verify interest_paid is based on first N schedule entries matching payment count."""
        service = LiabilitiesService(db_session)
        car_loan = seed_liabilities["liabilities"][0]
        analysis = service.get_liability_analysis(car_loan.id)
        summary = analysis["summary"]
        schedule = analysis["schedule"]

        # 3 payments made → interest_paid = sum of first 3 schedule interest portions
        expected_interest_paid = sum(
            e["interest_portion"] for e in schedule[:3]
        )
        # ≈ 187.50 + 183.93 + 180.34 = 551.77
        assert abs(summary["interest_paid"] - expected_interest_paid) < 0.01
        assert abs(summary["interest_paid"] - 551.77) < 1.0

    def test_analysis_interest_remaining_from_future_schedule(self, db_session, seed_liabilities):
        """Verify interest_remaining is sum of schedule entries after payments made."""
        service = LiabilitiesService(db_session)
        car_loan = seed_liabilities["liabilities"][0]
        analysis = service.get_liability_analysis(car_loan.id)
        summary = analysis["summary"]
        schedule = analysis["schedule"]

        # Remaining = sum of entries 4..48
        expected_remaining = sum(
            e["interest_portion"] for e in schedule[3:]
        )
        assert abs(summary["interest_remaining"] - expected_remaining) < 0.01
        assert abs(summary["interest_remaining"] - 4176.60) < 1.0

    def test_get_liability_transactions(self, db_session, seed_liabilities):
        """Verify get_liability_transactions returns 4 matched transactions with disbursement first."""
        service = LiabilitiesService(db_session)
        car_loan = seed_liabilities["liabilities"][0]
        transactions = service.get_liability_transactions(car_loan.id)

        assert len(transactions) == 4

        # First transaction is the disbursement (positive amount)
        first = transactions[0]
        assert first["amount"] > 0
        assert first["tag"] == "Car Loan"
        assert first["category"] == "Liabilities"

    def test_detect_tag_transactions_with_receipt(self, db_session, seed_liabilities):
        """Verify detect_tag_transactions finds receipt and payments for an existing tag."""
        service = LiabilitiesService(db_session)
        result = service.detect_tag_transactions("Car Loan")

        assert result["has_receipt"] is True
        assert result["receipt"] is not None
        assert result["receipt"]["amount"] == 50000.0
        assert result["receipt"]["date"] == "2023-06-01"
        assert len(result["payments"]) == 3

    def test_detect_tag_transactions_no_match(self, db_session, seed_liabilities):
        """Verify detect_tag_transactions returns empty when tag has no transactions."""
        service = LiabilitiesService(db_session)
        result = service.detect_tag_transactions("Nonexistent Tag")

        assert result["has_receipt"] is False
        assert result["receipt"] is None
        assert len(result["payments"]) == 0

    def test_detect_tag_transactions_payments_only(self, db_session, seed_liabilities):
        """Verify detect_tag_transactions returns no receipt when only payments exist."""
        from backend.models.transaction import BankTransaction

        # Add payments-only tag (no positive disbursement)
        txn = BankTransaction(
            id="bank_orphan_payment",
            date="2024-01-01",
            provider="leumi",
            account_name="Checking",
            description="Orphan Payment",
            amount=-500.0,
            category="Liabilities",
            tag="Orphan Loan",
            source="bank_transactions",
            type="normal",
            status="completed",
        )
        db_session.add(txn)
        db_session.commit()

        service = LiabilitiesService(db_session)
        result = service.detect_tag_transactions("Orphan Loan")

        assert result["has_receipt"] is False
        assert result["receipt"] is None
        assert len(result["payments"]) == 1

    @patch("backend.services.liabilities_service.date", _FakeDate)
    def test_generate_missing_transactions(self, db_session, seed_liabilities):
        """Verify generate_missing_transactions fills months without payments, and only once."""
        # Car Loan: start 2023-06-01, payments exist for Jul/Aug/Sep 2023
        # _FakeDate.today() returns 2023-12-15 so months Oct/Nov/Dec should be generated
        _FakeDate._today = date(2023, 12, 15)

        service = LiabilitiesService(db_session)
        car_loan = seed_liabilities["liabilities"][0]

        created = service.generate_missing_transactions(car_loan.id)
        assert created == 3  # Oct, Nov, Dec

        # Verify transactions were inserted
        gen_txns = db_session.execute(
            select(LiabilityTransaction).where(
                LiabilityTransaction.liability_id == car_loan.id
            )
        ).scalars().all()
        assert len(gen_txns) == 3
        assert all(t.amount < 0 for t in gen_txns)
        assert {t.payment_number for t in gen_txns} == {4, 5, 6}

        assert service.generate_missing_transactions(car_loan.id) == 0

    @patch("backend.services.liabilities_service.date", _FakeDate)
    @pytest.mark.parametrize(
        ("paid_off_date", "expected_dates"),
        [
            ("2023-11-01", ["2023-10-01", "2023-11-01"]),
            ("2023-11-20", ["2023-10-01", "2023-11-01"]),
            ("2023-10-31", ["2023-10-01"]),
            ("2023-09-15", []),
        ],
    )
    def test_generate_stops_when_the_loan_was_paid_off(
        self, db_session, seed_liabilities, paid_off_date, expected_dates
    ):
        """Verify a paid-off loan gets no payment dated after it was settled."""
        _FakeDate._today = date(2024, 6, 15)
        service = LiabilitiesService(db_session)
        car_loan = seed_liabilities["liabilities"][0]
        service.mark_paid_off(car_loan.id, paid_off_date)

        assert service.generate_missing_transactions(car_loan.id) == len(expected_dates)

        generated = service.liabilities_repo.get_liability_transactions(car_loan.id)
        assert [t.date for t in generated] == expected_dates

    def test_rows_of_both_kinds_carry_no_nan(self, db_session, seed_liabilities):
        """Verify a column only one kind of row fills reads None in the other."""
        service = LiabilitiesService(db_session)
        car_loan = seed_liabilities["liabilities"][0]
        service.liabilities_repo.add_liability_transaction(
            liability_id=car_loan.id, date="2023-10-01", amount=-1140.0,
            payment_number=4, description="Payment #4",
        )
        service.liabilities_repo.commit()

        transactions = service.get_liability_transactions(car_loan.id)

        assert [t["payment_number"] for t in transactions] == [None] * 4 + [4]
        assert transactions[-1]["unique_id"] is None
        assert not any(value != value for t in transactions for value in t.values())

    @pytest.mark.parametrize(
        "fields", [{"interest_rate": -1.0}, {"interest_rate": None}, {"name": None}]
    )
    def test_update_rejects_what_would_break_the_loan(
        self, db_session, seed_liabilities, fields
    ):
        """Verify a negative rate and a cleared name or rate leave the loan as it was."""
        service = LiabilitiesService(db_session)
        car_loan = seed_liabilities["liabilities"][0]

        with pytest.raises(ValidationException):
            service.update_liability(car_loan.id, **fields)

        record = service.get_liability(car_loan.id)
        assert (record["name"], record["interest_rate"]) == ("Car Loan", 4.5)

    @patch("backend.services.liabilities_service.date", _FakeDate)
    def test_get_liability_transactions_includes_generated(self, db_session, seed_liabilities):
        """Verify get_liability_transactions merges real and generated transactions."""
        _FakeDate._today = date(2023, 11, 15)

        service = LiabilitiesService(db_session)
        car_loan = seed_liabilities["liabilities"][0]

        # Generate 2 missing months (Oct, Nov)
        service.generate_missing_transactions(car_loan.id)

        transactions = service.get_liability_transactions(car_loan.id)
        # 4 real (1 disbursement + 3 payments) + 2 generated
        assert len(transactions) == 6

        # Verify generated ones have the liability_transactions source
        generated = [t for t in transactions if t.get("source") == "liability_transactions"]
        assert len(generated) == 2


class TestAmortizationStrategies:
    """Tests for the equal-principal and balloon amortization methods."""

    def test_equal_principal_constant_principal_portion(self):
        """Verify equal-principal schedules keep a constant principal portion with declining interest."""
        schedule = LiabilitiesService.calculate_amortization_schedule(
            principal=12000.0,
            annual_rate=6.0,
            term_months=12,
            start_date=date(2024, 1, 1),
            amortization_method="equal_principal",
        )

        assert len(schedule) == 12
        assert all(abs(e["principal_portion"] - 1000.0) < 0.01 for e in schedule)
        # First interest: 12000 * 0.5% = 60; declines every month
        assert abs(schedule[0]["interest_portion"] - 60.0) < 0.01
        assert schedule[0]["interest_portion"] > schedule[1]["interest_portion"]
        # Payments decline over time; balance amortizes to zero
        assert schedule[0]["payment"] > schedule[-1]["payment"]
        assert abs(schedule[-1]["remaining_balance"]) < 0.01

    def test_balloon_interest_only_until_final_payment(self):
        """Verify balloon schedules pay interest only, with principal due at maturity."""
        schedule = LiabilitiesService.calculate_amortization_schedule(
            principal=12000.0,
            annual_rate=6.0,
            term_months=12,
            start_date=date(2024, 1, 1),
            amortization_method="balloon",
        )

        assert len(schedule) == 12
        # All but the last: interest only, balance untouched
        for entry in schedule[:-1]:
            assert entry["principal_portion"] == 0.0
            assert abs(entry["payment"] - 60.0) < 0.01
            assert abs(entry["remaining_balance"] - 12000.0) < 0.01
        # Final payment repays the full principal plus its interest
        assert abs(schedule[-1]["principal_portion"] - 12000.0) < 0.01
        assert abs(schedule[-1]["payment"] - 12060.0) < 0.01
        assert abs(schedule[-1]["remaining_balance"]) < 0.01

    def test_shpitzer_reamortizes_on_rate_step(self):
        """Verify a rate hike mid-loan raises the Shpitzer payment from that month on."""
        rate_steps = [
            {"date": "2024-01-01", "value": 3.0},
            {"date": "2024-07-15", "value": 6.0},
        ]
        schedule = LiabilitiesService.calculate_amortization_schedule(
            principal=100000.0,
            annual_rate=3.0,
            term_months=24,
            start_date=date(2024, 1, 1),
            amortization_method="shpitzer",
            rate_steps=rate_steps,
        )

        # Rate applies from the first payment whose interest period starts
        # on/after the step: payment #8 (period Aug 1 → Sep 1) is the first
        # fully priced at 6% (the Jul 15 step lands mid-period of #7).
        assert all(e["annual_rate"] == 3.0 for e in schedule[:7])
        assert all(e["annual_rate"] == 6.0 for e in schedule[7:])
        # Payment is constant within each rate regime and jumps at the step
        assert abs(schedule[0]["payment"] - schedule[6]["payment"]) < 0.01
        assert schedule[7]["payment"] > schedule[6]["payment"]
        assert abs(schedule[7]["payment"] - schedule[-1]["payment"]) < 0.02
        # Still amortizes to zero
        assert abs(schedule[-1]["remaining_balance"]) < 0.01

    def test_flat_rate_ignores_missing_steps(self):
        """Verify passing no rate_steps produces the classic flat-rate annuity."""
        flat = LiabilitiesService.calculate_amortization_schedule(
            principal=12000.0,
            annual_rate=6.0,
            term_months=12,
            start_date=date(2024, 1, 1),
        )
        stepped = LiabilitiesService.calculate_amortization_schedule(
            principal=12000.0,
            annual_rate=0.0,
            term_months=12,
            start_date=date(2024, 1, 1),
            rate_steps=[{"date": "2024-01-01", "value": 6.0}],
        )
        for a, b in zip(flat, stepped):
            assert abs(a["payment"] - b["payment"]) < 0.01
            assert abs(a["remaining_balance"] - b["remaining_balance"]) < 0.01


class TestPrimeBasedLoans:
    """Tests for prime-linked and variable loan types backed by the rate series."""

    @staticmethod
    def _seed_rates(db_session, points):
        """Insert BoI rate points directly into the series table."""
        from backend.repositories.interest_rates_repository import (
            InterestRatesRepository,
        )

        InterestRatesRepository(db_session).upsert_points(
            "boi_rate", points, source="seed"
        )

    @pytest.mark.parametrize(
        "loan_kwargs",
        [
            pytest.param({"loan_type": "prime_linked"}, id="prime_linked_without_spread"),
            pytest.param(
                {"loan_type": "variable_unlinked", "rate_spread": 1.0},
                id="variable_without_reset_months",
            ),
            pytest.param({}, id="fixed_without_interest_rate"),
        ],
    )
    def test_create_missing_rate_input_raises(self, db_session, loan_kwargs):
        """Verify each loan type rejects creation without the rate input it needs."""
        service = LiabilitiesService(db_session)
        with pytest.raises(ValidationException):
            service.create_liability(
                name="Loan",
                tag="Mortgage",
                principal_amount=100000.0,
                term_months=120,
                start_date="2024-01-01",
                **loan_kwargs,
            )

    def test_create_rejects_a_term_past_the_cap(self, db_session):
        """Verify an absurd term is refused before it can break every list read.

        A term of ~96,000 months puts a payment date past year 9999, so a
        stored one would make ``GET /liabilities`` fail until deleted.
        """
        from backend.services.liabilities_service import MAX_TERM_MONTHS

        service = LiabilitiesService(db_session)
        with pytest.raises(ValidationException):
            service.create_liability(
                name="Forever Loan",
                tag="Forever",
                principal_amount=1000.0,
                term_months=MAX_TERM_MONTHS + 1,
                start_date="2024-01-01",
                interest_rate=3.0,
            )

    def test_prime_linked_derives_rate_and_tracks_steps(self, db_session):
        """Verify a prime-linked loan derives its rate from prime + spread and follows rate changes."""
        self._seed_rates(
            db_session,
            [
                {"date": "2023-01-01", "value": 3.0},   # prime 4.5
                {"date": "2024-06-10", "value": 4.0},   # prime 5.5
            ],
        )
        service = LiabilitiesService(db_session)
        service.create_liability(
            name="Prime Mortgage",
            tag="Mortgage",
            principal_amount=100000.0,
            term_months=24,
            start_date="2024-01-01",
            loan_type="prime_linked",
            rate_spread=-0.5,
        )

        records = service.get_all_liabilities()
        record = records[0]
        # Derived creation rate: prime at start (4.5) - 0.5 = 4.0
        assert abs(record["interest_rate"] - 4.0) < 0.001
        assert record["loan_type"] == "prime_linked"

        analysis = service.get_liability_analysis(record["id"])
        schedule = analysis["schedule"]
        # Payments before the June 2024 hike run at 4.0%, after at 5.0%
        assert schedule[0]["annual_rate"] == 4.0
        assert schedule[-1]["annual_rate"] == 5.0
        rates = {e["annual_rate"] for e in schedule}
        assert rates == {4.0, 5.0}

    def test_a_fixed_loan_can_be_switched_to_follow_prime(self, db_session):
        """Verify the switch re-prices the loan and reports the rate in force today."""
        self._seed_rates(
            db_session,
            [
                {"date": "2023-01-01", "value": 3.0},  # prime 4.5
                {"date": "2024-06-10", "value": 4.0},  # prime 5.5
            ],
        )
        service = LiabilitiesService(db_session)
        service.create_liability(
            name="Loan",
            tag="Mortgage",
            principal_amount=100000.0,
            term_months=1200,
            start_date="2024-01-01",
            interest_rate=7.0,
        )
        loan_id = service.get_all_liabilities()[0]["id"]

        service.update_liability(loan_id, loan_type="prime_linked", rate_spread=0.5)

        loan = service.get_liability(loan_id)
        assert loan["current_rate"] == 6.0
        schedule = service.get_liability_analysis(loan_id)["schedule"]
        assert {e["annual_rate"] for e in schedule} == {5.0, 6.0}

    @pytest.mark.parametrize(
        "fields",
        [
            {"loan_type": "prime_linked"},
            {"loan_type": "variable_unlinked", "rate_spread": 1.0},
            {"loan_type": "prime_linked", "rate_spread": -50.0},
            {"loan_type": "nonsense"},
            {"loan_type": None},
        ],
    )
    def test_switching_type_needs_its_rate_terms(self, db_session, fields):
        """Verify a type change without usable rate terms is refused."""
        service = LiabilitiesService(db_session)
        service.create_liability(
            name="Loan",
            tag="Mortgage",
            principal_amount=1000.0,
            term_months=1200,
            start_date="2024-01-01",
            interest_rate=7.0,
        )
        loan_id = service.get_all_liabilities()[0]["id"]
        with pytest.raises(ValidationException):
            service.update_liability(loan_id, **fields)

    def test_variable_rate_locks_between_resets(self, db_session):
        """Verify a variable loan only picks up prime changes at its reset dates."""
        self._seed_rates(
            db_session,
            [
                {"date": "2023-01-01", "value": 3.0},   # prime 4.5
                {"date": "2024-03-10", "value": 4.5},   # prime 6.0 (mid first year)
            ],
        )
        service = LiabilitiesService(db_session)
        service.create_liability(
            name="Variable Loan",
            tag="Mortgage",
            principal_amount=100000.0,
            term_months=24,
            start_date="2024-01-01",
            loan_type="variable_unlinked",
            rate_spread=0.5,
            rate_reset_months=12,
        )

        record = service.get_all_liabilities()[0]
        analysis = service.get_liability_analysis(record["id"])
        schedule = analysis["schedule"]

        # Year 1 locked at origination rate (prime 4.5 + 0.5 = 5.0) even
        # though prime rose mid-year; year 2 resets to 6.0 + 0.5 = 6.5.
        assert all(e["annual_rate"] == 5.0 for e in schedule[:12])
        assert all(e["annual_rate"] == 6.5 for e in schedule[12:])

    def test_prime_linked_falls_back_to_flat_rate_without_series(self, db_session):
        """Verify a prime-linked loan with an empty rate series falls back to its stored rate."""
        from unittest.mock import patch as mock_patch

        service = LiabilitiesService(db_session)
        # Avoid the bundled seed so the series is genuinely empty
        with mock_patch.object(service.rates_service, "ensure_seeded"):
            service.create_liability(
                name="Prime No Series",
                tag="Mortgage",
                principal_amount=100000.0,
                term_months=12,
                start_date="2024-01-01",
                loan_type="prime_linked",
                rate_spread=0.0,
                interest_rate=5.0,
            )
            record = service.get_all_liabilities()[0]
            # Flat fallback: every entry runs at the stored 5.0%
            analysis = service.get_liability_analysis(record["id"])
            assert all(e["annual_rate"] == 5.0 for e in analysis["schedule"])


class TestOptionalNumber:
    """Tests for the NaN-tolerant ``_optional_number`` coercion helper."""

    @pytest.mark.parametrize(
        ("value", "expected"),
        [
            pytest.param(None, None, id="none"),
            pytest.param(float("nan"), None, id="float_nan"),
            pytest.param(pd.NA, None, id="pd_na"),
            pytest.param(0, 0.0, id="zero_is_a_value"),
            pytest.param(7, 7.0, id="int"),
            pytest.param(2.5, 2.5, id="float"),
            pytest.param("4.5", 4.5, id="numeric_string"),
        ],
    )
    def test_coercion(self, value, expected):
        """Missing values (None, NaN, NA) become None; numbers, zero included, become floats."""
        result = _optional_number(value)
        if expected is None:
            assert result is None
        else:
            assert result == expected
            assert isinstance(result, float)


def _seed_short_loan(db_session, payment_dates, **fields):
    """Add a two-payment, interest-free loan and one payment per given date."""
    loan = Liability(
        **{
            "name": "Short Loan",
            "category": "Liabilities",
            "tag": "Short Loan",
            "principal_amount": 1000.0,
            "interest_rate": 0.0,
            "term_months": 2,
            "start_date": "2024-01-01",
            "is_paid_off": 0,
            "created_date": "2024-01-01",
            **fields,
        }
    )
    db_session.add(loan)
    for i, d in enumerate(payment_dates):
        db_session.add(
            BankTransaction(
                id=f"short_{i}",
                date=d,
                provider="leumi",
                account_name="Checking",
                description="payment",
                amount=-500.0,
                category="Liabilities",
                tag="Short Loan",
                source="bank_transactions",
                type="normal",
                status="completed",
            )
        )
    db_session.commit()
    return loan


class TestPaidOffByPayments:
    """A loan whose payments bring its balance to zero is paid off by itself."""

    def test_reads_as_paid_off_on_its_last_payment(self, db_session):
        """The last payment closes the loan on its own date, storing nothing."""
        loan = _seed_short_loan(db_session, ["2024-02-01", "2024-03-05"])
        service = LiabilitiesService(db_session)

        [record] = service.get_all_liabilities(include_paid_off=True)

        assert record["remaining_balance"] == 0
        assert record["is_paid_off"] == 1
        assert record["fully_repaid"] is True
        assert record["paid_off_date"] == "2024-03-05"
        assert service.get_all_liabilities(include_paid_off=False) == []
        db_session.refresh(loan)
        assert loan.is_paid_off == 0

    def test_stays_open_while_a_payment_is_left(self, db_session):
        """One payment short, the loan is open and reports its last payment."""
        _seed_short_loan(db_session, ["2024-02-01"])

        [record] = LiabilitiesService(db_session).get_all_liabilities()

        assert not record["is_paid_off"]
        assert record["fully_repaid"] is False
        assert record["last_payment_date"] == "2024-02-01"

    def test_no_payments_report_no_last_payment(self, db_session):
        """A loan never paid on has no last payment date."""
        _seed_short_loan(db_session, [])

        [record] = LiabilitiesService(db_session).get_all_liabilities()

        assert record["last_payment_date"] is None

    def test_the_date_the_user_closed_it_on_wins(self, db_session):
        """A loan closed by hand keeps its own paid-off date."""
        _seed_short_loan(
            db_session,
            ["2024-02-01", "2024-03-01"],
            is_paid_off=1,
            paid_off_date="2024-04-10",
        )

        [record] = LiabilitiesService(db_session).get_all_liabilities(
            include_paid_off=True
        )

        assert record["paid_off_date"] == "2024-04-10"

    def test_a_pension_policy_loan_waits_for_its_provider(self, db_session):
        """The clearing house reports that loan's balance, so payments don't close it."""
        _seed_short_loan(
            db_session,
            ["2024-02-01", "2024-03-01"],
            insurance_loan_key="policy:2024-01-01",
        )

        [record] = LiabilitiesService(db_session).get_all_liabilities()

        assert not record["is_paid_off"]


class TestDebtOverTime:
    """Tests for ``get_debt_over_time`` using actual payment transactions."""

    def test_empty_when_no_active_liabilities(self, db_session):
        """No liabilities at all yields empty series and total."""
        service = LiabilitiesService(db_session)
        assert service.get_debt_over_time() == {"series": [], "total": []}

    def test_paid_off_liabilities_are_excluded(self, db_session, seed_liabilities):
        """Only the active Car Loan appears; the paid-off Student Loan is skipped."""
        service = LiabilitiesService(db_session)
        result = service.get_debt_over_time()

        assert [s["name"] for s in result["series"]] == ["Car Loan"]

    def test_balance_follows_the_schedule_after_each_payment(self, db_session, seed_liabilities):
        """Each negative payment moves the balance to the schedule's next remaining balance."""
        service = LiabilitiesService(db_session)
        result = service.get_debt_over_time()
        points = result["series"][0]["points"]
        schedule = service.calculate_amortization_schedule(
            principal=50000.0, annual_rate=4.5, term_months=48, start_date=date(2023, 6, 1)
        )

        # Start point + 3 payments; the positive disbursement is not a payment.
        assert points[0] == {"date": "2023-06-01", "balance": 50000.0}
        assert [p["date"] for p in points[1:]] == ["2023-07-01", "2023-08-01", "2023-09-01"]
        for k, point in enumerate(points[1:], start=1):
            assert point["balance"] == schedule[k - 1]["remaining_balance"]
        balances = [p["balance"] for p in points]
        assert balances == sorted(balances, reverse=True)

    def test_a_loan_its_payments_cleared_is_left_out(self, db_session):
        """A loan with every payment made is paid off, so it draws no debt line."""
        _seed_short_loan(db_session, ["2024-02-01", "2024-03-01"])

        assert LiabilitiesService(db_session).get_debt_over_time() == {
            "series": [],
            "total": [],
        }

    def test_total_line_sums_last_known_balance_per_liability(self, db_session, seed_liabilities):
        """The total at each date is the sum of each liability's most recent balance."""
        db_session.add(
            Liability(
                name="Second Loan",
                category="Liabilities",
                tag="Second Loan",
                principal_amount=10000.0,
                interest_rate=0.0,
                term_months=10,
                start_date="2023-08-01",
                is_paid_off=0,
                created_date="2023-08-01",
            )
        )
        db_session.commit()

        result = LiabilitiesService(db_session).get_debt_over_time()
        total_by_date = {t["date"]: t["balance"] for t in result["total"]}
        car = {p["date"]: p["balance"] for p in next(s for s in result["series"] if s["name"] == "Car Loan")["points"]}

        # Before the second loan starts only the car loan contributes.
        assert total_by_date["2023-06-01"] == 50000.0
        assert total_by_date["2023-07-01"] == round(car["2023-07-01"], 2)
        # From its start date the second loan's principal is added on top.
        assert total_by_date["2023-08-01"] == round(car["2023-08-01"] + 10000.0, 2)
        assert total_by_date["2023-09-01"] == round(car["2023-09-01"] + 10000.0, 2)
        assert [t["date"] for t in result["total"]] == sorted(total_by_date)

    def test_liability_without_payments_has_only_its_start_point(self, db_session):
        """A loan with no transactions yet is a flat line at its principal."""
        db_session.add(
            Liability(
                name="Fresh Loan",
                category="Liabilities",
                tag="Fresh Loan",
                principal_amount=8000.0,
                interest_rate=3.0,
                term_months=12,
                start_date="2024-05-01",
                is_paid_off=0,
                created_date="2024-05-01",
            )
        )
        db_session.commit()

        result = LiabilitiesService(db_session).get_debt_over_time()

        assert result["series"][0]["points"] == [{"date": "2024-05-01", "balance": 8000.0}]
        assert result["total"] == [{"date": "2024-05-01", "balance": 8000.0}]

    def test_payment_before_start_date_moves_the_start_point_back(self, db_session):
        """A payment dated before the loan's start keeps the series in date order and the total non-zero."""
        db_session.add(
            Liability(
                name="Early Loan",
                category="Liabilities",
                tag="Early Loan",
                principal_amount=2000.0,
                interest_rate=0.0,
                term_months=4,
                start_date="2024-01-10",
                is_paid_off=0,
                created_date="2024-01-10",
            )
        )
        for i, d in enumerate(["2024-01-05", "2024-02-05"]):
            db_session.add(
                BankTransaction(
                    id=f"early_{i}",
                    date=d,
                    provider="leumi",
                    account_name="Checking",
                    description="payment",
                    amount=-500.0,
                    category="Liabilities",
                    tag="Early Loan",
                    source="bank_transactions",
                    type="normal",
                    status="completed",
                )
            )
        db_session.commit()

        result = LiabilitiesService(db_session).get_debt_over_time()
        points = result["series"][0]["points"]

        assert [p["date"] for p in points] == ["2024-01-05", "2024-01-05", "2024-02-05"]
        assert [round(p["balance"], 2) for p in points] == [2000.0, 1500.0, 1000.0]
        assert [(t["date"], t["balance"]) for t in result["total"]] == [
            ("2024-01-05", 1500.0),
            ("2024-02-05", 1000.0),
        ]
