from datetime import date

import sqlalchemy as sa

from tests.backend.unit.migrations.migration_helpers import run_upgrade

MIGRATION = "b6d8f0a2c4e7_add_is_inherited_to_budget_rules"


class TestIsInheritedMigration:
    """The migration recognises untouched auto-filled future months."""

    def test_only_untouched_future_months_follow(self, tmp_path):
        """Edited, hand-built and past months keep the budget they have."""
        next_year = date.today().year + 1
        first, later = "2026-01-01 10:00:00", "2026-01-01 11:00:00"
        rows = [
            ("auto", next_year, 1, first, first),
            ("auto", next_year, 1, "2026-01-01 10:00:01", "2026-01-01 10:00:01"),
            ("edited", next_year, 2, first, first),
            ("edited", next_year, 2, first, later),
            ("by hand", next_year, 3, first, first),
            ("by hand", next_year, 3, later, later),
            ("past", 2020, 1, first, first),
        ]
        engine = sa.create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
        with engine.begin() as conn:
            conn.execute(
                sa.text(
                    "CREATE TABLE budget_rules ("
                    "id INTEGER PRIMARY KEY, name TEXT, year INTEGER, month INTEGER, "
                    "period_type TEXT, created_at TEXT, updated_at TEXT)"
                )
            )
            for name, year, month, created, updated in rows:
                conn.execute(
                    sa.text(
                        "INSERT INTO budget_rules (name, year, month, period_type, "
                        "created_at, updated_at) "
                        "VALUES (:n, :y, :m, 'monthly', :c, :u)"
                    ),
                    {"n": name, "y": year, "m": month, "c": created, "u": updated},
                )

        with engine.connect() as conn:
            run_upgrade(conn, MIGRATION, times=2)
            flags = conn.execute(
                sa.text("SELECT DISTINCT name, is_inherited FROM budget_rules")
            ).fetchall()
        engine.dispose()

        assert {tuple(row) for row in flags} == {
            ("auto", 1),
            ("edited", 0),
            ("by hand", 0),
            ("past", 0),
        }
