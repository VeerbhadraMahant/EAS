"""Server-side sitting rules shared by the student and teacher routers:
per-part clock, lazy auto-submit, part submission, leases, SessionState.
"""

import uuid
from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from app.models.common import utcnow
from app.models.events import Event
from app.models.jobs import Job, JobState
from app.models.question_bank import QuestionOption
from app.models.sessions import (
    ExamSession,
    SessionLease,
    SessionPart,
    SessionPartState,
    SessionState,
)
from app.models.tests import ExamPattern, Test, TestPart, TestQuestion

SERVER = "server"
GRADE_DELAY = timedelta(seconds=45)
LIVE = (SessionState.assigned, SessionState.in_progress)


def pattern_parts(db: Session, test: Test) -> tuple[ExamPattern, dict[int, dict]]:
    pattern = db.get(ExamPattern, test.exam_pattern_id)
    return pattern, {p["ordinal"]: p for p in pattern.part_definitions["parts"]}


def add_server_event(db: Session, session_id, type_: str, payload: dict, part_id=None) -> None:
    # Callers hold the session row lock, so count+1 cannot race.
    seq = db.execute(
        select(func.count()).select_from(Event).where(
            Event.session_id == session_id, Event.client_instance_id == SERVER
        )
    ).scalar_one() + 1
    now = utcnow()
    db.execute(
        pg_insert(Event)
        .values(
            session_id=session_id, client_instance_id=SERVER, client_seq=seq, part_id=part_id,
            type=type_, client_ts=now, server_received_ts=now, payload=payload,
        )
        .on_conflict_do_nothing()
    )


def enqueue_regrade(db: Session, session: ExamSession) -> None:
    """Late answers landed on a sealed session: queue a re-grade (new Report version) unless one is pending."""
    pending = db.execute(
        select(Job.id).where(
            Job.type == "grade_session", Job.state == JobState.pending,
            Job.payload["session_id"].as_string() == str(session.id),
        ).limit(1)
    ).first()
    if pending is None:
        db.add(Job(type="grade_session", payload={"session_id": str(session.id)}, run_after=utcnow()))


def options_by_question(db: Session, question_ids) -> dict:
    out: dict = {}
    for o in db.execute(
        select(QuestionOption).where(QuestionOption.question_id.in_(question_ids)).order_by(QuestionOption.ordinal)
    ).scalars():
        out.setdefault(o.question_id, []).append(o)
    return out


def part_rows(db: Session, session: ExamSession) -> list[tuple[SessionPart, TestPart]]:
    return list(
        db.execute(
            select(SessionPart, TestPart)
            .join(TestPart, SessionPart.test_part_id == TestPart.id)
            .where(SessionPart.session_id == session.id)
            .order_by(TestPart.ordinal)
        ).all()
    )


def deadline(sp: SessionPart) -> datetime:
    return sp.server_started_at + timedelta(seconds=sp.base_duration_seconds + sp.granted_extra_seconds)


def remaining(sp: SessionPart, now: datetime) -> int | None:
    if sp.state == SessionPartState.active:
        return max(0, int((deadline(sp) - now).total_seconds()))
    return 0 if sp.state == SessionPartState.submitted else None


def submit_part(db: Session, session: ExamSession, rows, sp: SessionPart, now: datetime, auto: bool) -> None:
    """Mark one part submitted; when it was the last, close the session and queue grading."""
    sp.state = SessionPartState.submitted
    sp.auto_submitted = auto
    sp.submitted_at = deadline(sp) if auto else now
    tp = next(t for s, t in rows if s.id == sp.id)
    if auto:
        add_server_event(db, session.id, "part_auto_submitted", {"part_ordinal": tp.ordinal}, tp.id)
    open_parts = [t.ordinal for s, t in rows if s.state != SessionPartState.submitted]
    session.current_part_ordinal = min(open_parts) if open_parts else rows[-1][1].ordinal
    if not open_parts and session.state in LIVE:
        session.state = SessionState.submitted
        session.submitted_at = now
        # same transaction as the state change, so a submitted session always has a job
        # 45s delay lets an offline outbox flush its last answers before grading
        db.add(Job(type="grade_session", payload={"session_id": str(session.id)}, run_after=now + GRADE_DELAY))


def settle(db: Session, session: ExamSession) -> list[tuple[SessionPart, TestPart]]:
    """Lazy expiry: auto-submit every active part whose clock ran out."""
    rows = part_rows(db, session)
    now = utcnow()
    if session.state in LIVE:
        for sp, _ in rows:
            if sp.state == SessionPartState.active and now >= deadline(sp):
                submit_part(db, session, rows, sp, now, auto=True)
    return rows


def part_blocker(rows, ordinal: int) -> str | None:
    """Why this part cannot be bundled/started right now, else None."""
    sp, _ = next((r for r in rows if r[1].ordinal == ordinal), (None, None))
    if sp is None:
        return "no_such_part"
    if sp.state == SessionPartState.submitted:
        return "part_submitted"
    if any(s.state != SessionPartState.submitted for s, t in rows if t.ordinal < ordinal):
        return "earlier_part_not_submitted"
    return None


def touch_lease(db: Session, session: ExamSession, instance_id: str, take_over: bool) -> None:
    """The newest instance holds the lease. A known-but-replaced instance never
    regains it by syncing (take_over=False); an unseen one, or an explicit start, does."""
    now = utcnow()
    lease = db.execute(
        select(SessionLease).where(
            SessionLease.session_id == session.id, SessionLease.client_instance_id == instance_id
        )
    ).scalar_one_or_none()
    if lease is None:
        lease = SessionLease(
            id=uuid.uuid4(), session_id=session.id, client_instance_id=instance_id, issued_at=now, last_seen_at=now
        )
        db.add(lease)
        db.flush()
        take_over = True
    lease.last_seen_at = now
    if take_over and session.active_lease_id != lease.id:
        if session.active_lease_id is not None:
            db.get(SessionLease, session.active_lease_id).active = False
        lease.active = True
        session.active_lease_id = lease.id


def lease_valid(db: Session, session: ExamSession, instance_id: str | None) -> bool:
    if instance_id is None or session.active_lease_id is None:
        return True
    return db.get(SessionLease, session.active_lease_id).client_instance_id == instance_id


def session_state(db: Session, session: ExamSession, rows, instance_id: str | None = None) -> dict:
    test = db.get(Test, session.test_id)
    pattern, defs = pattern_parts(db, test)
    now = utcnow()
    counts = dict(
        db.execute(
            select(TestQuestion.test_part_id, func.count())
            .where(TestQuestion.test_part_id.in_([t.id for _, t in rows]))
            .group_by(TestQuestion.test_part_id)
        ).all()
    )
    parts = []
    for sp, tp in rows:
        state = sp.state.value
        if sp.state == SessionPartState.pending and part_blocker(rows, tp.ordinal):
            state = "locked"
        parts.append({
            "ordinal": tp.ordinal, "part_id": tp.id, "title": tp.title, "state": state,
            "duration_seconds": sp.base_duration_seconds + sp.granted_extra_seconds,
            "remaining_seconds": remaining(sp, now), "lock_on_exit": tp.lock_on_exit,
            "subjects": [s["name"] for s in defs[tp.ordinal]["subjects"]],
            "question_count": counts.get(tp.id, 0),
        })
    return {
        "session_id": session.id, "test_id": test.id, "test_title": test.title, "pattern_name": pattern.name,
        "state": session.state.value, "current_part_ordinal": session.current_part_ordinal,
        "lease_valid": lease_valid(db, session, instance_id), "server_time": now, "parts": parts,
    }
