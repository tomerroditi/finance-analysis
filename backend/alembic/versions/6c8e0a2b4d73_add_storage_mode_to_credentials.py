"""Let each account choose which of its login details are saved.

``credentials.storage_mode`` is ``all`` (everything, as before),
``no_password`` or ``nothing``. Existing accounts keep saving everything.

Idempotent: a fresh database already has the column from
``Base.metadata.create_all``.

Revision ID: 6c8e0a2b4d73
Revises: 5b7d9e2c4a61
Create Date: 2026-12-25
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "6c8e0a2b4d73"
down_revision: str | Sequence[str] | None = "5b7d9e2c4a61"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add the column, reading every existing account as saving everything."""
    inspector = sa.inspect(op.get_bind())
    if "credentials" not in inspector.get_table_names():
        return
    columns = {c["name"] for c in inspector.get_columns("credentials")}
    if "storage_mode" not in columns:
        op.add_column(
            "credentials",
            sa.Column("storage_mode", sa.String(), nullable=True, server_default="all"),
        )


def downgrade() -> None:
    """Drop the column."""
    with op.batch_alter_table("credentials") as batch_op:
        batch_op.drop_column("storage_mode")
