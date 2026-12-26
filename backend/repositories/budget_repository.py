"""Budget rule repository (monthly, yearly and project rules)."""

from typing import Any

import pandas as pd
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from backend.constants.budget import (
    IS_INHERITED,
    PERIOD_MONTHLY,
    PERIOD_PROJECT,
    TOTAL_BUDGET,
)
from backend.errors import EntityNotFoundException
from backend.models.budget import BudgetRule
from backend.utils.session_cache import session_cache_get, session_cache_set


class BudgetRepository:
    """Repository for budget rule CRUD operations using ORM."""

    def __init__(self, db: Session) -> None:
        """Initialize the repository.

        Parameters
        ----------
        db : Session
            SQLAlchemy database session.
        """
        self.db = db

    def add(
        self,
        name: str,
        amount: float,
        category: str,
        tags: str,
        month: int | None,
        year: int | None,
        *,
        period_type: str,
        is_inherited: bool = False,
    ) -> None:
        """Create a new budget rule.

        Parameters
        ----------
        name : str
            Human-readable rule name.
        amount : float
            Budget limit.
        category : str
            Category the rule applies to.
        tags : str
            Semicolon-separated tag names within the category.
        month : int or None
            Calendar month (1-12). None for yearly/project rules.
        year : int or None
            Calendar year. None for project rules.
        period_type : str
            One of ``"monthly"``/``"yearly"``/``"project"`` — always explicit,
            never derived from which of ``month``/``year`` are null.
        is_inherited : bool, optional
            Whether the rule was copied in from the month before (see
            :class:`~backend.models.budget.BudgetRule`).
        """
        new_rule = BudgetRule(
            name=name,
            amount=amount,
            category=category,
            tags=tags,
            month=month,
            year=year,
            period_type=period_type,
            is_inherited=int(is_inherited),
        )
        self.db.add(new_rule)
        self.db.commit()

    def read_all(self) -> pd.DataFrame:
        """Read all budget rules from the database.

        Returns
        -------
        pd.DataFrame
            All budget rules with columns: id, name, amount, category, tags,
            month, year, period_type, is_closed, is_inherited, created_at,
            updated_at.
        """
        # Cached for the request: the budget overview asks its rule set a
        # dozen times over while assembling one month (monthly totals, the
        # long envelopes, the yearly envelopes), and every ask re-read the
        # whole table.
        cache_key = ("budget_rules.read_all",)
        cached = session_cache_get(self.db, cache_key)
        if cached is not None:
            return cached

        stmt = select(BudgetRule)
        df = pd.read_sql(stmt, self.db.bind)
        # NULL on rows older than the column; a NaN would not survive JSON.
        df[IS_INHERITED] = df[IS_INHERITED].fillna(0).astype(int)
        session_cache_set(self.db, cache_key, df)
        return df

    def read_project_category_names(self) -> list[str]:
        """List the categories that own project budget rules.

        Reads through the request-cached ``read_all``, so asking repeatedly
        within one request costs one table read.

        Returns
        -------
        list[str]
            Distinct categories of every ``period_type == "project"`` rule,
            closed projects included, in first-seen (table) order.
        """
        rules = self.read_all()
        if rules.empty:
            return []
        return (
            rules.loc[rules["period_type"] == PERIOD_PROJECT, "category"]
            .unique()
            .tolist()
        )

    def update(self, id_: int, **fields: Any) -> None:
        """Update a budget rule by ID.

        Parameters
        ----------
        id_ : int
            Primary key of the budget rule to update.
        **fields
            Keyword arguments mapping column names to their new values.

        Raises
        ------
        EntityNotFoundException
            If no rule with the given ID exists — even when ``fields`` is
            empty, so an empty update never reports success for a missing row.
        """
        if not fields:
            if self.db.get(BudgetRule, id_) is None:
                raise EntityNotFoundException(
                    f"No rule found with ID {id_}. Update failed."
                )
            return

        stmt = update(BudgetRule).where(BudgetRule.id == id_).values(**fields)
        result = self.db.execute(stmt)
        if result.rowcount == 0:
            self.db.rollback()
            raise EntityNotFoundException(
                f"No rule found with ID {id_}. Update failed."
            )
        self.db.commit()

    def delete(self, id_: int) -> None:
        """Delete a budget rule by ID.

        Parameters
        ----------
        id_ : int
            Primary key of the budget rule to delete.

        Raises
        ------
        EntityNotFoundException
            If no budget rule with that ID exists.
        """
        stmt = delete(BudgetRule).where(BudgetRule.id == id_)
        result = self.db.execute(stmt)
        if result.rowcount == 0:
            self.db.rollback()
            raise EntityNotFoundException(f"No rule found with ID {id_}.")
        self.db.commit()

    def delete_by_month(self, year: int, month: int) -> None:
        """Delete budget rules by year and month.

        Parameters
        ----------
        year : int
            Calendar year to match.
        month : int
            Calendar month (1-12) to match.
        """
        stmt = delete(BudgetRule).where(
            BudgetRule.year == year, BudgetRule.month == month
        )
        self.db.execute(stmt)
        self.db.commit()

    def replace_inherited_month(
        self, year: int, month: int, rules: list[dict[str, Any]]
    ) -> None:
        """Swap a month's monthly rules for inherited ones, in one transaction.

        Parameters
        ----------
        year : int
            Calendar year to match.
        month : int
            Calendar month (1-12) to match.
        rules : list[dict[str, Any]]
            The new rules, each with ``name``, ``amount``, ``category`` and
            ``tags`` (semicolon-separated).
        """
        self.db.execute(
            delete(BudgetRule).where(
                BudgetRule.year == year,
                BudgetRule.month == month,
                BudgetRule.period_type == PERIOD_MONTHLY,
            )
        )
        self.db.add_all(
            BudgetRule(
                **rule,
                year=year,
                month=month,
                period_type=PERIOD_MONTHLY,
                is_inherited=1,
            )
            for rule in rules
        )
        self.db.commit()

    def mark_month_own(self, year: int, month: int) -> None:
        """Record that a month's monthly rules no longer follow the month before.

        Parameters
        ----------
        year : int
            Calendar year to match.
        month : int
            Calendar month (1-12) to match.
        """
        self.db.execute(
            update(BudgetRule)
            .where(
                BudgetRule.year == year,
                BudgetRule.month == month,
                BudgetRule.period_type == PERIOD_MONTHLY,
            )
            .values(is_inherited=0)
        )
        self.db.commit()

    def delete_by_category(self, category: str) -> None:
        """Delete budget rules by category (project rules only).

        Parameters
        ----------
        category : str
            Category name to match for deletion.

        Notes
        -----
        Only deletes project rules (``period_type == "project"``).
        """
        stmt = delete(BudgetRule).where(
            BudgetRule.category == category,
            BudgetRule.period_type == PERIOD_PROJECT,
        )
        self.db.execute(stmt)
        self.db.commit()

    def set_closed_by_category(self, category: str, closed: bool) -> None:
        """Flag every project rule of ``category`` as closed or open.

        The flag is set on all of the project's rules rather than only its
        ``all_tags`` anchor: projects that predate the anchor (the demo
        database among them) have no such row, so anchor-only state would
        leave them permanently open.

        Parameters
        ----------
        category : str
            Project category name to flag.
        closed : bool
            ``True`` closes the project, ``False`` reopens it.

        Notes
        -----
        Only touches project rules (``period_type == "project"``).
        """
        stmt = (
            update(BudgetRule)
            .where(
                BudgetRule.category == category,
                BudgetRule.period_type == PERIOD_PROJECT,
            )
            .values(is_closed=1 if closed else 0)
        )
        self.db.execute(stmt)
        self.db.commit()

    def set_closed_by_id(self, id_: int, closed: bool, period_type: str) -> None:
        """Flag a single rule of ``period_type`` as closed or open.

        Scoped by ``period_type`` as well as id so a yearly endpoint can never
        flag a monthly or project row that happens to share the id space.

        Parameters
        ----------
        id_ : int
            Primary key of the budget rule to flag.
        closed : bool
            ``True`` closes the rule, ``False`` reopens it.
        period_type : str
            The kind the rule must be, e.g. ``"yearly"``.

        Raises
        ------
        EntityNotFoundException
            If no rule of that id and period type exists.
        """
        stmt = (
            update(BudgetRule)
            .where(BudgetRule.id == id_, BudgetRule.period_type == period_type)
            .values(is_closed=1 if closed else 0)
        )
        result = self.db.execute(stmt)
        if result.rowcount == 0:
            self.db.rollback()
            raise EntityNotFoundException(f"No rule found with ID {id_}.")
        self.db.commit()

    def rename_category(self, old_name: str, new_name: str) -> None:
        """Rename category across all budget rules."""
        stmt = (
            update(BudgetRule)
            .where(BudgetRule.category == old_name)
            .values(category=new_name)
        )
        self.db.execute(stmt)
        self.db.commit()

    def _rules_naming(self, category: str, tag: str) -> list[BudgetRule]:
        """Return the rules of ``category`` whose tag list names ``tag``.

        ``LIKE`` only narrows the candidates: it also hits substrings
        (``"food"`` inside ``"fastfood"``), which the split rejects.
        """
        candidates = (
            self.db.query(BudgetRule)
            .filter(
                BudgetRule.category == category,
                BudgetRule.tags.isnot(None),
                BudgetRule.tags.like(f"%{tag}%"),
            )
            .all()
        )
        return [rule for rule in candidates if tag in rule.tags.split(";")]

    def rename_tag(self, category: str, old_tag: str, new_tag: str) -> None:
        """Rename a tag in the budget rules of one category.

        Tags are scoped to their category (``Home/Rent`` and ``Other/Rent``
        are different tags), so only rules whose ``category`` matches are
        touched. Budget tags are semicolon-separated strings (``"tag1;tag2"``),
        so a bulk SQL ``REPLACE`` is unsafe: renaming ``"food"`` would also
        hit ``"fastfood"``.
        """
        for rule in self._rules_naming(category, old_tag):
            rule.tags = ";".join(
                new_tag if t == old_tag else t for t in rule.tags.split(";")
            )
        self.db.commit()

    def drop_category(self, category: str) -> None:
        """Delete every rule on a deleted category, whatever its kind.

        A month's Total Budget is stored under its own reserved category name
        and is never a rule on a user's category.

        Parameters
        ----------
        category : str
            Category being deleted.
        """
        if category == TOTAL_BUDGET:
            return
        self.db.execute(delete(BudgetRule).where(BudgetRule.category == category))
        self.db.commit()

    def drop_tag(self, category: str, tag: str) -> None:
        """Remove a deleted tag from every rule on ``category``.

        A rule that budgets only this tag is deleted; one that budgets
        several keeps its amount for the tags it has left.

        Parameters
        ----------
        category : str
            Category the tag belonged to.
        tag : str
            Tag being deleted.
        """
        for rule in self._rules_naming(category, tag):
            remaining = [t for t in rule.tags.split(";") if t != tag]
            if remaining:
                rule.tags = ";".join(remaining)
            else:
                self.db.delete(rule)
        self.db.commit()

    def reallocate_tag(self, old_category: str, new_category: str, tag: str) -> None:
        """Follow a tag that moved from ``old_category`` to ``new_category``.

        A rule that budgets only this tag moves with it (its ``category``
        becomes ``new_category``). A rule that budgets several tags keeps its
        envelope under ``old_category`` and simply drops the moved tag — the
        amount cannot be split between two categories without the user
        deciding how, and leaving a tag the category no longer owns would
        make the rule reference a tag that matches nothing.
        """
        for rule in self._rules_naming(old_category, tag):
            tags = rule.tags.split(";")
            if tags == [tag]:
                rule.category = new_category
            else:
                rule.tags = ";".join(t for t in tags if t != tag)
        self.db.commit()
