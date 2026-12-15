"""Student API. Every query is scoped to the token's institute and student;
nothing here may return a correct answer or solution before grading."""

import uuid
from datetime import datetime

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app import grading, sitting
from app.auth import current_student
from app.db import get_db
from app.models.analytics import Report
from app.models.common import utcnow
from app.models.events import Event
from app.models.question_bank import Question
from app.models.sessions import ExamSession, Response, SessionPart, SessionPartState, SessionState
from app.models.tenancy import Student
from app.models.tests import Test, TestAssignment, TestPart, TestQuestion, TestState

router = APIRouter()

CLIENT_EVENT_TYPES = {
    "session_started", "resumed", "part_preload_complete", "part_clock_started", "question_viewed",
    "question_left", "subject_tab_switched", "palette_jump", "option_selected", "option_changed",
    "numeric_entered", "answer_cleared", "marked_for_review", "unmarked_for_review", "part_submitted",
    "visibility_changed", "fullscreen_changed", "window_blurred", "window_focused",
    "connection_state_changed", "client_error", "answer_selected",  # answer_selected: legacy
}
MAX_SYNC_BYTES = 256 * 1024
NOT_FOUND_SESSION = HTTPException(404, "no such session")


def load_session(db: Session, student: Student, session_id: uuid.UUID) -> ExamSession:
    """Fetch (and row-lock) one of this student's own sessions, lazily settling expired parts."""
    session = db.execute(
        select(ExamSession)
        .where(
            ExamSession.id == session_id,
            ExamSession.student_id == student.id,
            ExamSession.institute_id == student.institute_id,
        )
        .with_for_update()
    ).scalar_one_or_none()
    if session is None:
        raise NOT_FOUND_SESSION
    if session.state == SessionState.voided:
        raise HTTPException(409, "session_voided")
    return session


def _assigned_test(db: Session, student: Student, test_id: uuid.UUID) -> Test:
    test = db.execute(
        select(Test)
        .join(TestAssignment, TestAssignment.test_id == Test.id)
        .where(
            Test.id == test_id,
            Test.institute_id == student.institute_id,
            TestAssignment.batch_id == student.batch_id,
        )
    ).scalar_one_or_none()
    if test is None:
        raise HTTPException(404, "no such test")
    return test


@router.get("/student/tests")
def list_tests(student: Student = Depends(current_student), db: Session = Depends(get_db)) -> dict:
    tests = db.execute(
        select(Test)
        .join(TestAssignment, TestAssignment.test_id == Test.id)
        .where(
            Test.institute_id == student.institute_id,
            Test.state == TestState.published,
            TestAssignment.batch_id == student.batch_id,
        )
        .order_by(Test.window_open.desc())
    ).scalars().all()
    out = []
    for t in tests:
        pattern, defs = sitting.pattern_parts(db, t)
        totals = db.execute(
            select(func.count(), func.coalesce(func.sum(TestQuestion.marks_correct), 0))
            .join(TestPart, TestQuestion.test_part_id == TestPart.id)
            .where(TestPart.test_id == t.id)
        ).one()
        parts = db.execute(select(TestPart).where(TestPart.test_id == t.id).order_by(TestPart.ordinal)).scalars().all()
        counts = dict(db.execute(
            select(TestQuestion.test_part_id, func.count())
            .where(TestQuestion.test_part_id.in_([p.id for p in parts])).group_by(TestQuestion.test_part_id)
        ).all())
        session = db.execute(
            select(ExamSession)
            .where(
                ExamSession.test_id == t.id,
                ExamSession.student_id == student.id,
                ExamSession.state != SessionState.voided,
            )
            .order_by(ExamSession.created_at.desc())
            .limit(1)
        ).scalar_one_or_none()
        out.append({
            "id": t.id, "title": t.title, "pattern_name": pattern.name,
            "window_open": t.window_open, "window_close": t.window_close,
            "total_questions": totals[0], "total_marks": float(totals[1]),
            "parts": [
                {"ordinal": p.ordinal, "title": p.title, "duration_seconds": p.duration_seconds,
                 "lock_on_exit": p.lock_on_exit, "question_count": counts.get(p.id, 0),
                 "subjects": [{"name": s["name"], "marks_correct": s["marks_correct"], "marks_wrong": s["marks_wrong"]}
                              for s in defs[p.ordinal]["subjects"]]}
                for p in parts
            ],
            "session": {"id": session.id, "state": session.state.value} if session else None,
        })
    return {"tests": out}


@router.post("/student/tests/{test_id}/session")
def open_session(
    test_id: uuid.UUID, student: Student = Depends(current_student), db: Session = Depends(get_db)
) -> dict:
    test = _assigned_test(db, student, test_id)
    session = db.execute(
        select(ExamSession)
        .where(
            ExamSession.test_id == test.id,
            ExamSession.student_id == student.id,
            ExamSession.state != SessionState.voided,
        )
        .with_for_update()
    ).scalars().first()
    if session is None:
        now = utcnow()
        if test.state != TestState.published or not (test.window_open <= now <= test.window_close):
            raise HTTPException(409, "test is not open")
        try:
            with db.begin_nested():  # savepoint: a concurrent create trips the partial unique index
                session = ExamSession(test_id=test.id, student_id=student.id, institute_id=student.institute_id)
                db.add(session)
                db.flush()
                for tp in db.execute(select(TestPart).where(TestPart.test_id == test.id)).scalars():
                    db.add(SessionPart(session_id=session.id, test_part_id=tp.id, base_duration_seconds=tp.duration_seconds))
                db.flush()
        except IntegrityError:
            session = db.execute(
                select(ExamSession).where(
                    ExamSession.test_id == test.id,
                    ExamSession.student_id == student.id,
                    ExamSession.state != SessionState.voided,
                )
            ).scalars().one()
    rows = sitting.settle(db, session)
    state = sitting.session_state(db, session, rows)
    db.commit()
    return state


@router.get("/sessions/{session_id}/state")
def get_state(
    session_id: uuid.UUID,
    client_instance_id: str | None = Query(default=None),
    student: Student = Depends(current_student),
    db: Session = Depends(get_db),
) -> dict:
    session = load_session(db, student, session_id)
    rows = sitting.settle(db, session)
    state = sitting.session_state(db, session, rows, client_instance_id)
    db.commit()
    return state


@router.get("/sessions/{session_id}/parts/{ordinal}/bundle")
def get_bundle(
    session_id: uuid.UUID, ordinal: int, student: Student = Depends(current_student), db: Session = Depends(get_db)
) -> dict:
    session = load_session(db, student, session_id)
    rows = sitting.settle(db, session)
    db.commit()  # persist any auto-submit before possibly refusing
    blocker = sitting.part_blocker(rows, ordinal)
    if blocker == "no_such_part":
        raise HTTPException(404, blocker)
    if blocker:
        raise HTTPException(403, blocker)
    tp = next(t for _, t in rows if t.ordinal == ordinal)
    tqs = db.execute(
        select(TestQuestion, Question)
        .join(Question, TestQuestion.question_id == Question.id)
        .where(TestQuestion.test_part_id == tp.id)
        .order_by(TestQuestion.ordinal)
    ).all()
    opts = sitting.options_by_question(db, [q.id for _, q in tqs])
    # Explicit field list: never serialise the Question row (it carries the key).
    return {
        "part_ordinal": ordinal, "part_id": tp.id, "title": tp.title, "duration_seconds": tp.duration_seconds,
        "questions": [
            {
                "question_id": q.id, "ordinal": tq.ordinal, "subject": tq.subject, "text": q.text,
                "image_url": q.image_ref or None, "answer_type": q.answer_type.value,
                "options": [{"ordinal": o.ordinal, "text": o.text} for o in opts.get(q.id, [])],
                "marks_correct": tq.marks_correct, "marks_wrong": tq.marks_wrong,
            }
            for tq, q in tqs
        ],
    }


class StartIn(BaseModel):
    client_instance_id: str | None = None


@router.post("/sessions/{session_id}/parts/{ordinal}/start")
def start_part(
    session_id: uuid.UUID,
    ordinal: int,
    body: StartIn = Body(default_factory=StartIn),
    student: Student = Depends(current_student),
    db: Session = Depends(get_db),
) -> dict:
    session = load_session(db, student, session_id)
    rows = sitting.settle(db, session)
    blocker = sitting.part_blocker(rows, ordinal)
    if blocker == "no_such_part":
        raise HTTPException(404, blocker)
    if blocker:
        db.commit()
        raise HTTPException(403, blocker)
    sp = next(s for s, t in rows if t.ordinal == ordinal)
    if (
        sp.state == SessionPartState.pending
        and all(s.state == SessionPartState.pending for s, _ in rows)
        and utcnow() > db.get(Test, session.test_id).window_close
    ):
        raise HTTPException(409, "test is not open")  # only an already-started session may resume after close
    if sp.state == SessionPartState.pending:
        sp.state = SessionPartState.active
        sp.server_started_at = utcnow()
        session.state = SessionState.in_progress
        session.current_part_ordinal = ordinal
    if body.client_instance_id:
        sitting.touch_lease(db, session, body.client_instance_id, take_over=True)
    state = sitting.session_state(db, session, rows, body.client_instance_id)
    db.commit()
    return state


class ClientEvent(BaseModel):
    client_seq: int
    part_id: uuid.UUID | None = None
    type: str
    client_ts: datetime
    payload: dict = {}


class SyncIn(BaseModel):
    client_instance_id: str = Field(min_length=1)
    events: list[ClientEvent] = Field(max_length=200)


@router.post("/sessions/{session_id}/sync")
def sync(
    session_id: uuid.UUID,
    body: SyncIn,
    request: Request,
    student: Student = Depends(current_student),
    db: Session = Depends(get_db),
) -> dict:
    if int(request.headers.get("content-length") or 0) > MAX_SYNC_BYTES:
        raise HTTPException(413, "sync body too large")
    if body.client_instance_id == sitting.SERVER or any(e.type not in CLIENT_EVENT_TYPES for e in body.events):
        raise HTTPException(400, "unknown event type or reserved client_instance_id")
    session = load_session(db, student, session_id)
    sitting.touch_lease(db, session, body.client_instance_id, take_over=False)
    accepted = 0
    # events naming a part that is not this session's are ignored; the rest are kept
    own_parts = {tp.id for _, tp in sitting.part_rows(db, session)}
    events = [e for e in body.events if e.part_id is None or e.part_id in own_parts]
    if events:
        now = utcnow()
        result = db.execute(
            pg_insert(Event)
            .values([
                {
                    "session_id": session_id, "client_instance_id": body.client_instance_id,
                    "client_seq": e.client_seq, "part_id": e.part_id, "type": e.type,
                    "client_ts": e.client_ts, "server_received_ts": now, "payload": e.payload,
                }
                for e in events
            ])
            .on_conflict_do_nothing()
            .returning(Event.type)
        )
        stored = result.scalars().all()
        accepted = len(stored)
        if session.state in (SessionState.submitted, SessionState.graded, SessionState.reported) and any(
            t in grading.ANSWER_EVENTS for t in stored
        ):
            sitting.enqueue_regrade(db, session)
    acked = db.execute(
        select(func.max(Event.client_seq)).where(
            Event.session_id == session_id, Event.client_instance_id == body.client_instance_id
        )
    ).scalar_one()
    rows = sitting.settle(db, session)
    state = sitting.session_state(db, session, rows, body.client_instance_id)
    db.commit()
    return {"accepted": accepted, "acked_seq": acked, "lease_valid": state["lease_valid"], "state": state}


@router.post("/sessions/{session_id}/parts/{ordinal}/submit")
def submit(
    session_id: uuid.UUID, ordinal: int, student: Student = Depends(current_student), db: Session = Depends(get_db)
) -> dict:
    session = load_session(db, student, session_id)
    rows = sitting.settle(db, session)
    sp = next((s for s, t in rows if t.ordinal == ordinal), None)
    if sp is None:
        raise HTTPException(404, "no_such_part")
    if sp.state == SessionPartState.pending:
        raise HTTPException(409, "part_not_started")
    if sp.state == SessionPartState.active:
        sitting.submit_part(db, session, rows, sp, utcnow(), auto=False)
    state = sitting.session_state(db, session, rows)
    db.commit()
    return state


def _own_session(db: Session, student: Student, session_id: uuid.UUID) -> ExamSession:
    session = db.execute(
        select(ExamSession).where(
            ExamSession.id == session_id,
            ExamSession.student_id == student.id,
            ExamSession.institute_id == student.institute_id,
        )
    ).scalar_one_or_none()
    if session is None:
        raise NOT_FOUND_SESSION
    return session


@router.get("/sessions/{session_id}/report")
def get_report(
    session_id: uuid.UUID, student: Student = Depends(current_student), db: Session = Depends(get_db)
) -> dict:
    session = _own_session(db, student, session_id)
    report = grading.latest_reports(db, [session.id]).get(session.id)
    if session.state != SessionState.reported or report is None:
        raise HTTPException(404, "not_ready")
    return grading.report_view(db, session, report)


@router.get("/sessions/{session_id}/review")
def get_review(
    session_id: uuid.UUID, student: Student = Depends(current_student), db: Session = Depends(get_db)
) -> dict:
    session = _own_session(db, student, session_id)
    if session.state not in (SessionState.graded, SessionState.reported):
        raise HTTPException(403, "review is available after grading")
    rows = db.execute(
        select(TestQuestion, TestPart, Question, Response)
        .join(TestPart, TestQuestion.test_part_id == TestPart.id)
        .join(Question, TestQuestion.question_id == Question.id)
        .outerjoin(
            Response, and_(Response.session_id == session.id, Response.question_id == TestQuestion.question_id)
        )
        .where(TestPart.test_id == session.test_id)
        .order_by(TestPart.ordinal, TestQuestion.ordinal)
    ).all()
    opts = sitting.options_by_question(db, [q.id for _, _, q, _ in rows])
    out = []
    for tq, tp, q, r in rows:
        answered = r is not None and (r.selected_option is not None or r.entered_value is not None)
        out.append({
            "question_id": q.id, "ordinal": tq.ordinal, "part_ordinal": tp.ordinal, "subject": tq.subject,
            "text": q.text, "image_url": q.image_ref or None, "answer_type": q.answer_type.value,
            "options": [{"ordinal": o.ordinal, "text": o.text} for o in opts.get(q.id, [])],
            "selected_option": r.selected_option if r else None,
            "entered_value": r.entered_value if r else None,
            "correct_option": q.correct_option, "correct_value": q.correct_value,
            "outcome": ("correct" if r.is_correct else "incorrect") if answered else "unattempted",
            "marks_awarded": r.marks_awarded if r else 0, "time_ms": r.total_time_ms if r else 0,
            "solution_text": q.solution_text,
        })
    return {"questions": out}


@router.get("/student/progress")
def progress(student: Student = Depends(current_student), db: Session = Depends(get_db)) -> dict:
    return grading.progress(db, student)
