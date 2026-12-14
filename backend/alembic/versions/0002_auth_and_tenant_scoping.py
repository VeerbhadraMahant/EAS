"""auth tokens, session/question tenant scoping, question solution text

Revision ID: 0002_auth_and_tenant_scoping
Revises: 0001_initial_schema
Create Date: 2026-12-15

0001 builds tables from the live model metadata, so on a fresh database it
already contains these changes. Every statement here is therefore idempotent.
"""

from alembic import op

revision = "0002_auth_and_tenant_scoping"
down_revision = "0001_initial_schema"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """CREATE TABLE IF NOT EXISTS auth_token (
            id uuid PRIMARY KEY,
            token_sha256 varchar NOT NULL UNIQUE,
            principal_kind varchar NOT NULL,
            principal_id uuid NOT NULL,
            institute_id uuid NOT NULL REFERENCES institute(id),
            created_at timestamptz NOT NULL,
            expires_at timestamptz NOT NULL,
            revoked_at timestamptz
        )"""
    )
    op.execute("ALTER TABLE question ADD COLUMN IF NOT EXISTS institute_id uuid REFERENCES institute(id)")
    op.execute("ALTER TABLE question ADD COLUMN IF NOT EXISTS solution_text varchar")
    op.execute("ALTER TABLE session ADD COLUMN IF NOT EXISTS institute_id uuid REFERENCES institute(id)")
    op.execute(
        "UPDATE session s SET institute_id = t.institute_id FROM test t "
        "WHERE s.test_id = t.id AND s.institute_id IS NULL"
    )
    op.execute("ALTER TABLE session ALTER COLUMN institute_id SET NOT NULL")
    # session.state is a plain varchar (non-native enum), so 'voided' needs no DDL.


def downgrade() -> None:
    op.execute("ALTER TABLE session DROP COLUMN IF EXISTS institute_id")
    op.execute("ALTER TABLE question DROP COLUMN IF EXISTS solution_text")
    op.execute("ALTER TABLE question DROP COLUMN IF EXISTS institute_id")
    op.execute("DROP TABLE IF EXISTS auth_token")
