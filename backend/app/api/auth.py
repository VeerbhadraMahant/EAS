from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import DUMMY_HASH, current_token, issue_token, verify_password
from app.db import get_db
from app.models.common import utcnow
from app.models.tenancy import AdminUser, AuthToken, Batch, Institute, Student

router = APIRouter(prefix="/auth")


class LoginIn(BaseModel):
    role: Literal["student", "teacher"]
    username: str
    password: str


def user_payload(db: Session, kind: str, principal_id, institute_id) -> dict:
    institute = db.get(Institute, institute_id)
    if kind == "student":
        s = db.get(Student, principal_id)
        batch = db.get(Batch, s.batch_id) if s.batch_id else None
        return {
            "id": s.id, "role": "student", "name": s.name, "institute_name": institute.name,
            "batch_name": batch.name if batch else None, "roll_number": s.roll_number, "email": None,
        }
    a = db.get(AdminUser, principal_id)
    return {
        "id": a.id, "role": "teacher", "name": a.email.split("@")[0].title(), "institute_name": institute.name,
        "batch_name": None, "roll_number": None, "email": a.email,
    }


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)) -> dict:
    if body.role == "student":
        user = db.execute(select(Student).where(Student.username == body.username)).scalar_one_or_none()
    else:
        user = db.execute(select(AdminUser).where(AdminUser.email == body.username)).scalar_one_or_none()
    if not verify_password(body.password, user.password_hash if user else DUMMY_HASH) or user is None:
        raise HTTPException(401, "wrong username or password")
    token = issue_token(db, body.role, user.id, user.institute_id)
    db.commit()
    return {"token": token, "user": user_payload(db, body.role, user.id, user.institute_id)}


@router.post("/logout")
def logout(token: AuthToken = Depends(current_token), db: Session = Depends(get_db)) -> dict:
    token.revoked_at = utcnow()
    db.commit()
    return {"ok": True}


@router.get("/me")
def me(token: AuthToken = Depends(current_token), db: Session = Depends(get_db)) -> dict:
    return user_payload(db, token.principal_kind, token.principal_id, token.institute_id)
