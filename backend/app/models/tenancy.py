import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import Uuid

from app.db import Base
from app.models.common import CreatedAt, UUIDPk


class Institute(Base, UUIDPk, CreatedAt):
    __tablename__ = "institute"

    name: Mapped[str] = mapped_column(String, nullable=False)


class Branch(Base, UUIDPk):
    __tablename__ = "branch"

    institute_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("institute.id"), nullable=False
    )
    name: Mapped[str] = mapped_column(String, nullable=False)


class Batch(Base, UUIDPk):
    __tablename__ = "batch"

    institute_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("institute.id"), nullable=False
    )
    branch_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("branch.id"), nullable=True
    )
    name: Mapped[str] = mapped_column(String, nullable=False)


class AdminUser(Base, UUIDPk, CreatedAt):
    __tablename__ = "admin_user"

    institute_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("institute.id"), nullable=False
    )
    branch_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("branch.id"), nullable=True
    )
    role: Mapped[str] = mapped_column(String, nullable=False)
    email: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(String, nullable=False)


class Student(Base, UUIDPk, CreatedAt):
    __tablename__ = "student"

    institute_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("institute.id"), nullable=False
    )
    branch_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("branch.id"), nullable=True
    )
    batch_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("batch.id"), nullable=True
    )
    roll_number: Mapped[str] = mapped_column(String, nullable=False)
    name: Mapped[str] = mapped_column(String, nullable=False)
    username: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(String, nullable=False)


class AuthToken(Base, UUIDPk, CreatedAt):
    """Opaque bearer token; only its sha256 is stored. principal_id points at
    student.id or admin_user.id depending on principal_kind (no FK, polymorphic)."""

    __tablename__ = "auth_token"

    token_sha256: Mapped[str] = mapped_column(String, nullable=False, unique=True)
    principal_kind: Mapped[str] = mapped_column(String, nullable=False)  # 'student' | 'teacher'
    principal_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), nullable=False)
    institute_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("institute.id"), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
