"""How much net worth grew each calendar year, against the target set for it.

Provides ``YearlyGrowthMixin``, mixed into ``SavingsGoalService`` (see
``core.py``). Growth itself is measured by the analysis layer
(``AnalysisService.get_net_worth_growth_by_year``), on the Net Worth card's
own series; this module adds what only the goals know: the yearly target, the
pace toward it, and how much of this year's growth is already spoken for.

**What the goals hold of this year's growth.** Money set aside in a goal is
still in the bank, so it is part of the growth — but it is waiting to be spent
on that goal. ``in_goals`` is the part of this year's growth in that position
and ``left_after_goals`` is the growth without it: what remains once the goals
are paid for. Two things keep it honest:

- **Money a goal already spent is not subtracted again.** A bill paid out of a
  goal (its spending rule or a link) has left the bank, so growth is already
  lower by it. Only what the goal still holds counts.
- **Money set aside in earlier years is not this year's growth.** A goal
  counts for at most what went into it this year, and its bills use the older
  money first.
"""

from datetime import date
from typing import Any

from backend.errors import ValidationException
from backend.services.analysis import AnalysisService
from backend.services.savings_goals.ledger import GoalState


class YearlyGrowthMixin:
    """Yearly net worth growth and its targets for ``SavingsGoalService``."""

    def get_yearly_growth(self) -> dict[str, Any]:
        """Return what each year added to net worth, its target and this year's pace.

        Returns
        -------
        dict
            ``current_year``; ``years`` (oldest first), each with ``year``,
            ``growth``, ``put_aside``, ``investment_growth``, ``target``
            (``None`` when unset) and ``is_current``; ``in_goals`` and
            ``left_after_goals`` for the current year (see the module
            docstring); and ``pace`` for the current year — ``None`` without a
            target, else ``expected_by_today``, ``ahead_by`` (negative when
            behind), ``needed_per_month`` and ``months_left``.
        """
        today = date.today()
        targets = self.repo.get_yearly_targets()
        by_year = {
            row["year"]: row
            for row in AnalysisService(self.db).get_net_worth_growth_by_year()
        }
        nothing = {"growth": 0.0, "put_aside": 0.0, "investment_growth": 0.0}
        years = [
            {
                **nothing,
                **by_year.get(year, {}),
                "year": year,
                "target": targets.get(year),
                "is_current": year == today.year,
            }
            for year in sorted({*by_year, *targets, today.year})
            if year <= today.year
        ]
        this_year = years[-1]
        in_goals = self._growth_held_by_goals(today.year)
        return {
            "current_year": today.year,
            "years": years,
            "in_goals": round(in_goals, 2) + 0.0,
            "left_after_goals": round(this_year["growth"] - in_goals, 2) + 0.0,
            "pace": self._pace(this_year["growth"], this_year["target"], today),
        }

    def set_yearly_target(
        self, year: int, target_amount: float | None
    ) -> dict[str, Any]:
        """Set (or, with ``None``, clear) how much net worth should grow in ``year``.

        Raises
        ------
        ValidationException
            If the target is not positive.
        """
        if target_amount is not None and target_amount <= 0:
            raise ValidationException("A yearly growth target must be positive")
        self.repo.set_yearly_target(year, target_amount)
        return self.get_yearly_growth()

    def _growth_held_by_goals(self, year: int) -> float:
        """Return how much of ``year``'s growth the goals still hold.

        Parameters
        ----------
        year : int
            The running calendar year.

        Returns
        -------
        float
            Per goal, what it holds now, but never more than what went into it
            since the year began.
        """
        ledger = self._ledger()
        before = ledger.monthly.get((year - 1, 12), {})
        return sum(
            min(
                state.available,
                max(0.0, state.saved - before.get(goal_id, GoalState()).saved),
            )
            for goal_id, state in ledger.states.items()
        )

    @staticmethod
    def _pace(
        growth: float, target: float | None, today: date
    ) -> dict[str, Any] | None:
        """Where an even pace toward ``target`` would stand today."""
        if not target:
            return None
        start = date(today.year, 1, 1)
        days_in_year = (date(today.year + 1, 1, 1) - start).days
        elapsed = (today - start).days + 1
        expected = target * elapsed / days_in_year
        months_left = 12 - today.month + 1
        return {
            "expected_by_today": round(expected, 2),
            "ahead_by": round(growth - expected, 2) + 0.0,
            "needed_per_month": round(max(0.0, target - growth) / months_left, 2) + 0.0,
            "months_left": months_left,
        }
