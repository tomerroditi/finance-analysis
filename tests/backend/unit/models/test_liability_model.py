"""
Unit tests for the Liability model.
"""

from sqlalchemy.orm import Session

from backend.models.liability import Liability


class TestLiabilityModel:
    """Tests for Liability ORM model."""

    def test_create_liability_minimal_fields(self, db_session: Session):
        """The optional fields start empty and the loan starts open."""
        liability = Liability(
            name="Personal Loan",
            category="Liabilities",
            tag="Personal",
            principal_amount=10000.0,
            interest_rate=5.0,
            term_months=24,
            start_date="2024-06-01",
            created_date="2024-06-01",
        )
        db_session.add(liability)
        db_session.commit()

        result = db_session.query(Liability).first()
        assert result.lender is None
        assert result.notes is None
        assert result.paid_off_date is None
        assert result.is_paid_off == 0
