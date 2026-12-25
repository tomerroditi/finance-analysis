"""Read access to the retirement goal the early-retirement plan is seeded from."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.models.retirement_goal import RetirementGoal


class RetirementGoalRepository:
    """Reads the single retirement goal row older versions stored."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def get(self) -> RetirementGoal | None:
        """Get the retirement goal profile (single row)."""
        stmt = select(RetirementGoal)
        return self.db.execute(stmt).scalars().first()
