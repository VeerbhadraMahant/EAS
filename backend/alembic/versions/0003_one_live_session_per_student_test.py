"""one non-voided session per student+test

Revision ID: 0003_one_live_session
Revises: 0002_auth_and_tenant_scoping
Create Date: 2026-12-15

0001 builds tables from live model metadata, so a fresh database already has the
index; IF NOT EXISTS keeps this idempotent.
"""

from alembic import op

revision = "0003_one_live_session"
down_revision = "0002_auth_and_tenant_scoping"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_session_live_per_student_test "
        "ON session (student_id, test_id) WHERE state <> 'voided'"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_session_live_per_student_test")
