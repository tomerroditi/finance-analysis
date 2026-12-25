"""add imported accounts

Revision ID: a7c3e9f1b5d8
Revises: 9d3f5b7a1c42
Create Date: 2026-12-25 12:00:00.000000

One row per account fed by uploaded files: which account it is and how to read
its columns. ``create_all`` already builds the table on a fresh database, so
this only creates it where it is missing.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a7c3e9f1b5d8"
down_revision: str | Sequence[str] | None = "9d3f5b7a1c42"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create ``imported_accounts`` if it does not exist yet."""
    if "imported_accounts" in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        "imported_accounts",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("service", sa.String(), nullable=False),
        sa.Column("provider", sa.String(), nullable=False),
        sa.Column("account_name", sa.String(), nullable=False),
        sa.Column("mapping_json", sa.JSON(), nullable=False),
        sa.Column("last_import_date", sa.String(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint(
            "service", "provider", "account_name", name="uq_imported_account"
        ),
    )


def downgrade() -> None:
    """Drop the imported accounts."""
    op.drop_table("imported_accounts")
