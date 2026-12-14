"""Password hashing, opaque bearer tokens, and the role dependencies.

Tenant (institute) always comes from the token row, never from a request.
"""

import hashlib
import hmac
import secrets
from datetime import timedelta

from fastapi import Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_db
from app.models.common import utcnow
from app.models.tenancy import AdminUser, AuthToken, Student

TOKEN_TTL = timedelta(days=7)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt_hex, hash_hex = stored.split("$")
        digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt_hex), n=2**14, r=8, p=1)
    except ValueError:
        return False
    return hmac.compare_digest(digest.hex(), hash_hex)


DUMMY_HASH = hash_password("dummy")  # verified against when the user is unknown, so timing does not leak it


def _sha(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_token(db: Session, kind: str, principal_id, institute_id) -> str:
    token = secrets.token_urlsafe(32)
    db.add(
        AuthToken(
            token_sha256=_sha(token),
            principal_kind=kind,
            principal_id=principal_id,
            institute_id=institute_id,
            expires_at=utcnow() + TOKEN_TTL,
        )
    )
    return token


def _bearer(authorization: str | None) -> str:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(401, "missing bearer token")
    return token


def current_token(
    authorization: str | None = Header(default=None), db: Session = Depends(get_db)
) -> AuthToken:
    row = db.execute(
        select(AuthToken).where(AuthToken.token_sha256 == _sha(_bearer(authorization)))
    ).scalar_one_or_none()
    if row is None or row.revoked_at is not None or row.expires_at <= utcnow():
        raise HTTPException(401, "invalid or expired token")
    return row


def _principal(model, kind: str, token: AuthToken, db: Session):
    if token.principal_kind != kind:
        raise HTTPException(403, f"{kind} token required")
    row = db.get(model, token.principal_id)
    if row is None or row.institute_id != token.institute_id:
        raise HTTPException(401, "invalid or expired token")
    return row


def current_student(token: AuthToken = Depends(current_token), db: Session = Depends(get_db)) -> Student:
    return _principal(Student, "student", token, db)


def current_teacher(token: AuthToken = Depends(current_token), db: Session = Depends(get_db)) -> AdminUser:
    return _principal(AdminUser, "teacher", token, db)
