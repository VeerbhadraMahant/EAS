"""Teacher (admin_user) API. Every query is scoped to the token's institute."""

import uuid
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import grading, sitting
from app.auth import current_teacher, hash_password
from app.db import get_db
from app.models.common import utcnow
from app.models.events import Event
from app.models.question_bank import AnswerType, DifficultyBand, Question, QuestionOption
from app.models.sessions import ExamSession, Response, SessionPart, SessionPartState, SessionState
from app.models.tenancy import AdminUser, Batch, Student
from app.models.tests import ExamPattern, Test, TestAssignment, TestPart, TestQuestion, TestState

router = APIRouter(prefix="/teacher")

SUBMITTED = (SessionState.submitted, SessionState.graded, SessionState.reported)
FLAG_TYPES = ["visibility_changed", "fullscreen_changed", "window_blurred", "connection_state_changed"]
ONLINE_WINDOW = timedelta(seconds=30)


# --- lookups ----------------------------------------------------------------

def _test(db: Session, teacher: AdminUser, test_id: uuid.UUID) -> Test:
    t = db.execute(
        select(Test).where(Test.id == test_id, Test.institute_id == teacher.institute_id)
    ).scalar_one_or_none()
    if t is None:
        raise HTTPException(404, "no such test")
    return t


def _session(db: Session, teacher: AdminUser, session_id: uuid.UUID, lock: bool = False) -> ExamSession:
    q = select(ExamSession).where(ExamSession.id == session_id, ExamSession.institute_id == teacher.institute_id)
    s = db.execute(q.with_for_update() if lock else q).scalar_one_or_none()
    if s is None:
        raise HTTPException(404, "no such session")
    return s


def _batch_names(db: Session, institute_id) -> dict:
    return {b.id: b.name for b in db.execute(select(Batch).where(Batch.institute_id == institute_id)).scalars()}


def _student_out(s: Student, batch_names: dict) -> dict:
    return {
        "id": s.id, "name": s.name, "roll_number": s.roll_number, "username": s.username,
        "batch_id": s.batch_id, "batch_name": batch_names.get(s.batch_id),
    }


# --- test summaries ---------------------------------------------------------

def _summary(db: Session, t: Test) -> dict:
    pattern = db.get(ExamPattern, t.exam_pattern_id)
    count, marks = db.execute(
        select(func.count(), func.coalesce(func.sum(TestQuestion.marks_correct), 0))
        .join(TestPart, TestQuestion.test_part_id == TestPart.id)
        .where(TestPart.test_id == t.id)
    ).one()
    batch_ids = db.execute(select(TestAssignment.batch_id).where(TestAssignment.test_id == t.id)).scalars().all()
    names = _batch_names(db, t.institute_id)
    return {
        "id": t.id, "title": t.title, "pattern_name": pattern.name, "state": t.state.value,
        "window_open": t.window_open, "window_close": t.window_close,
        "question_count": count, "total_marks": float(marks),
        "assigned_batches": [names[b] for b in batch_ids if b in names],
        "submitted_count": db.execute(
            select(func.count()).select_from(ExamSession).where(
                ExamSession.test_id == t.id, ExamSession.state.in_(SUBMITTED)
            )
        ).scalar_one(),
        "assigned_count": db.execute(
            select(func.count()).select_from(Student).where(Student.batch_id.in_(batch_ids))
        ).scalar_one() if batch_ids else 0,
    }


def _detail(db: Session, t: Test) -> dict:
    pattern, defs = sitting.pattern_parts(db, t)
    tps = db.execute(select(TestPart).where(TestPart.test_id == t.id).order_by(TestPart.ordinal)).scalars().all()
    tqs = db.execute(
        select(TestQuestion, Question)
        .join(Question, TestQuestion.question_id == Question.id)
        .where(TestQuestion.test_part_id.in_([p.id for p in tps]))
        .order_by(TestQuestion.ordinal)
    ).all()
    opts = sitting.options_by_question(db, [q.id for _, q in tqs])
    return {
        **_summary(db, t), "pattern_id": pattern.id, "negative_marking": bool(pattern.marking_rules.get("negative_marking")),
        "parts": [
            {
                "ordinal": p.ordinal, "title": p.title, "duration_seconds": p.duration_seconds,
                "lock_on_exit": p.lock_on_exit, "subjects": defs[p.ordinal]["subjects"],
                "questions": [
                    {
                        "test_question_id": tq.id, "question_id": q.id, "ordinal": tq.ordinal, "subject": tq.subject,
                        "text": q.text, "image_url": q.image_ref or None, "answer_type": q.answer_type.value,
                        "options": [o.text for o in opts.get(q.id, [])], "correct_option": q.correct_option,
                        "correct_value": q.correct_value, "solution_text": q.solution_text,
                        "marks_correct": tq.marks_correct, "marks_wrong": tq.marks_wrong,
                    }
                    for tq, q in tqs if tq.test_part_id == p.id
                ],
            }
            for p in tps
        ],
    }


# --- overview, batches, students ---------------------------------------------

@router.get("/overview")
def overview(teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    inst = teacher.institute_id
    count = lambda model, *where: db.execute(select(func.count()).select_from(model).where(*where)).scalar_one()
    tests = db.execute(
        select(Test).where(Test.institute_id == inst).order_by(Test.window_open.desc())
    ).scalars().all()
    names = _batch_names(db, inst)
    hist = grading.history(db, inst)
    attention = []
    for s in db.execute(select(Student).where(Student.institute_id == inst)).scalars():
        h = hist.get(s.id, [])
        if len(h) >= 2 and grading.pct(h[-1]) < grading.pct(h[-2]):
            attention.append({
                "student_id": s.id, "name": s.name, "batch_name": names.get(s.batch_id),
                "last_pct": grading.pct(h[-1]), "prev_pct": grading.pct(h[-2]),
            })
    attention.sort(key=lambda a: a["last_pct"] - a["prev_pct"])
    return {
        "students": count(Student, Student.institute_id == inst),
        "batches": len(names),
        "tests_published": sum(t.state == TestState.published for t in tests),
        "tests_draft": sum(t.state == TestState.draft for t in tests),
        "live_now": count(ExamSession, ExamSession.institute_id == inst, ExamSession.state == SessionState.in_progress),
        "recent_tests": [_summary(db, t) for t in tests[:5]],
        "attention": attention,
    }


@router.get("/patterns")
def patterns(teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    return {"patterns": [
        {"id": p.id, "name": p.name, "negative_marking": bool(p.marking_rules.get("negative_marking")),
         "parts": p.part_definitions["parts"]}
        for p in db.execute(select(ExamPattern).order_by(ExamPattern.name)).scalars()
    ]}


class BatchIn(BaseModel):
    name: str = Field(min_length=1)


@router.get("/batches")
def list_batches(teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    counts = dict(
        db.execute(
            select(Student.batch_id, func.count()).where(Student.institute_id == teacher.institute_id)
            .group_by(Student.batch_id)
        ).all()
    )
    return {"batches": [
        {"id": b.id, "name": b.name, "student_count": counts.get(b.id, 0)}
        for b in db.execute(
            select(Batch).where(Batch.institute_id == teacher.institute_id).order_by(Batch.name)
        ).scalars()
    ]}


@router.post("/batches")
def create_batch(body: BatchIn, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    b = Batch(institute_id=teacher.institute_id, name=body.name)
    db.add(b)
    db.commit()
    return {"id": b.id, "name": b.name, "student_count": 0}


class StudentIn(BaseModel):
    name: str = Field(min_length=1)
    roll_number: str = Field(min_length=1)
    username: str = Field(min_length=1)
    password: str = Field(min_length=8)
    batch_id: uuid.UUID


@router.get("/students")
def list_students(
    batch_id: uuid.UUID | None = None, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)
) -> dict:
    q = select(Student).where(Student.institute_id == teacher.institute_id).order_by(Student.roll_number)
    if batch_id:
        q = q.where(Student.batch_id == batch_id)
    students = db.execute(q).scalars().all()
    names = _batch_names(db, teacher.institute_id)
    hist = grading.history(db, teacher.institute_id, [s.id for s in students])
    out = []
    for s in students:
        pcts = [grading.pct(h) for h in hist.get(s.id, [])]
        out.append({
            **_student_out(s, names), "tests_taken": len(pcts),
            "last_pct": pcts[-1] if pcts else None, "prev_pct": pcts[-2] if len(pcts) > 1 else None,
            "avg_pct": round(sum(pcts) / len(pcts), 1) if pcts else None,
        })
    return {"students": out}


@router.post("/students")
def create_student(body: StudentIn, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    names = _batch_names(db, teacher.institute_id)
    if body.batch_id not in names:
        raise HTTPException(404, "no such batch")
    if db.execute(select(Student.id).where(Student.username == body.username)).first():
        raise HTTPException(409, "could not create student")
    s = Student(
        institute_id=teacher.institute_id, batch_id=body.batch_id, roll_number=body.roll_number,
        name=body.name, username=body.username, password_hash=hash_password(body.password),
    )
    db.add(s)
    db.commit()
    return _student_out(s, names)


@router.get("/students/{student_id}")
def student_detail(
    student_id: uuid.UUID, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)
) -> dict:
    s = db.execute(
        select(Student).where(Student.id == student_id, Student.institute_id == teacher.institute_id)
    ).scalar_one_or_none()
    if s is None:
        raise HTTPException(404, "no such student")
    return {
        "student": _student_out(s, _batch_names(db, teacher.institute_id)),
        "history": grading.history(db, teacher.institute_id, [s.id]).get(s.id, []),
    }


# --- tests ------------------------------------------------------------------

class TestIn(BaseModel):
    title: str = Field(min_length=1)
    pattern_id: uuid.UUID
    window_open: datetime
    window_close: datetime


class TestPatch(BaseModel):
    title: str | None = None
    window_open: datetime | None = None
    window_close: datetime | None = None


class QuestionIn(BaseModel):
    part_ordinal: int
    subject: str
    text: str
    image_url: str | None = None
    answer_type: Literal["mcq_single", "numeric"]
    options: list[str] = []
    correct_option: int | None = None
    correct_value: float | None = None
    solution_text: str | None = None


class ImportIn(BaseModel):
    questions: list[QuestionIn]


class AssignIn(BaseModel):
    batch_ids: list[uuid.UUID]


@router.get("/tests")
def list_tests(teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    tests = db.execute(
        select(Test).where(Test.institute_id == teacher.institute_id).order_by(Test.window_open.desc())
    ).scalars()
    return {"tests": [_summary(db, t) for t in tests]}


@router.post("/tests")
def create_test(body: TestIn, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    pattern = db.get(ExamPattern, body.pattern_id)
    if pattern is None:
        raise HTTPException(404, "no such pattern")
    if body.window_close <= body.window_open:
        raise HTTPException(400, "window_close must be after window_open")
    t = Test(
        institute_id=teacher.institute_id, title=body.title, exam_pattern_id=pattern.id,
        window_open=body.window_open, window_close=body.window_close, state=TestState.draft,
    )
    db.add(t)
    db.flush()
    for p in pattern.part_definitions["parts"]:
        db.add(TestPart(
            test_id=t.id, ordinal=p["ordinal"], title=p["title"], duration_seconds=p["duration_seconds"],
            lock_on_exit=p.get("lock_on_exit", True),
        ))
    db.flush()
    out = _detail(db, t)
    db.commit()
    return out


@router.get("/tests/{test_id}")
def get_test(test_id: uuid.UUID, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    return _detail(db, _test(db, teacher, test_id))


@router.patch("/tests/{test_id}")
def patch_test(
    test_id: uuid.UUID, body: TestPatch, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)
) -> dict:
    t = _test(db, teacher, test_id)
    for field, value in body.model_dump(exclude_none=True).items():
        setattr(t, field, value)
    if t.window_close <= t.window_open:
        raise HTTPException(400, "window_close must be after window_open")
    out = _detail(db, t)
    db.commit()
    return out


def _add_question(db: Session, teacher: AdminUser, t: Test, defs: dict, parts: dict, q: QuestionIn) -> None:
    tp = parts.get(q.part_ordinal)
    if tp is None:
        raise HTTPException(400, f"no part {q.part_ordinal}")
    sd = next((s for s in defs[q.part_ordinal]["subjects"] if s["name"] == q.subject), None)
    if sd is None:
        raise HTTPException(400, f"subject {q.subject!r} is not in part {q.part_ordinal}")
    if q.answer_type not in sd["answer_types"]:
        raise HTTPException(400, f"{q.answer_type} is not allowed for {q.subject}")
    if q.answer_type == "mcq_single":
        if len(q.options) < 2 or q.correct_option is None or not 0 <= q.correct_option < len(q.options):
            raise HTTPException(400, "mcq_single needs 2+ options and a valid correct_option")
    elif q.correct_value is None:
        raise HTTPException(400, "numeric needs correct_value")
    question = Question(
        institute_id=teacher.institute_id, source="teacher", image_ref=q.image_url or "", text=q.text,
        answer_type=AnswerType(q.answer_type), option_count=len(q.options) or None,
        correct_option=q.correct_option, correct_value=q.correct_value, solution_text=q.solution_text,
        difficulty_band=DifficultyBand.medium, created_by=teacher.id,
    )
    db.add(question)
    db.flush()
    for i, text in enumerate(q.options):
        db.add(QuestionOption(question_id=question.id, ordinal=i, image_ref="", text=text))
    last = db.execute(
        select(func.coalesce(func.max(TestQuestion.ordinal), 0)).where(TestQuestion.test_part_id == tp.id)
    ).scalar_one()
    db.add(TestQuestion(
        test_part_id=tp.id, ordinal=last + 1, subject=q.subject, question_id=question.id,
        marks_correct=sd["marks_correct"], marks_wrong=sd["marks_wrong"],
    ))
    db.flush()


def _add_questions(db: Session, teacher: AdminUser, t: Test, questions: list[QuestionIn]) -> dict:
    if t.state != TestState.draft:
        raise HTTPException(409, "questions can only change on a draft test")
    _, defs = sitting.pattern_parts(db, t)
    parts = {p.ordinal: p for p in db.execute(select(TestPart).where(TestPart.test_id == t.id)).scalars()}
    for q in questions:
        _add_question(db, teacher, t, defs, parts, q)
    out = _detail(db, t)
    db.commit()
    return out


@router.post("/tests/{test_id}/questions")
def add_question(
    test_id: uuid.UUID, body: QuestionIn, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)
) -> dict:
    return _add_questions(db, teacher, _test(db, teacher, test_id), [body])


@router.post("/tests/{test_id}/questions/import")
def import_questions(
    test_id: uuid.UUID, body: ImportIn, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)
) -> dict:
    return {"imported": len(body.questions), "test": _add_questions(db, teacher, _test(db, teacher, test_id), body.questions)}


@router.delete("/tests/{test_id}/questions/{test_question_id}")
def delete_question(
    test_id: uuid.UUID, test_question_id: uuid.UUID,
    teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db),
) -> dict:
    t = _test(db, teacher, test_id)
    if t.state != TestState.draft:
        raise HTTPException(409, "questions can only change on a draft test")
    tq = db.execute(
        select(TestQuestion).join(TestPart, TestQuestion.test_part_id == TestPart.id)
        .where(TestQuestion.id == test_question_id, TestPart.test_id == t.id)
    ).scalar_one_or_none()
    if tq is None:
        raise HTTPException(404, "no such question on this test")
    part_id = tq.test_part_id
    db.delete(tq)
    db.flush()
    rest = db.execute(
        select(TestQuestion).where(TestQuestion.test_part_id == part_id).order_by(TestQuestion.ordinal)
    ).scalars()
    for i, row in enumerate(rest, start=1):
        row.ordinal = i
    db.flush()
    out = _detail(db, t)
    db.commit()
    return out


@router.post("/tests/{test_id}/publish")
def publish(test_id: uuid.UUID, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    t = _test(db, teacher, test_id)
    if t.state == TestState.archived:
        raise HTTPException(409, "test is archived")
    if t.state == TestState.draft:
        for p in db.execute(select(TestPart).where(TestPart.test_id == t.id)).scalars():
            if not db.execute(
                select(func.count()).select_from(TestQuestion).where(TestQuestion.test_part_id == p.id)
            ).scalar_one():
                raise HTTPException(400, f"part {p.ordinal} has no questions")
        t.state = TestState.published
    out = _detail(db, t)
    db.commit()
    return out


@router.post("/tests/{test_id}/assign")
def assign(
    test_id: uuid.UUID, body: AssignIn, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)
) -> dict:
    t = _test(db, teacher, test_id)
    valid = _batch_names(db, teacher.institute_id)
    if any(b not in valid for b in body.batch_ids):
        raise HTTPException(404, "no such batch")
    have = set(db.execute(select(TestAssignment.batch_id).where(TestAssignment.test_id == t.id)).scalars())
    for b in set(body.batch_ids) - have:
        db.add(TestAssignment(test_id=t.id, batch_id=b))
    db.flush()
    out = _detail(db, t)
    db.commit()
    return out


# --- live monitoring and interventions ---------------------------------------

@router.get("/tests/{test_id}/monitor")
def monitor(test_id: uuid.UUID, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    t = _test(db, teacher, test_id)
    batch_ids = db.execute(select(TestAssignment.batch_id).where(TestAssignment.test_id == t.id)).scalars().all()
    names = _batch_names(db, teacher.institute_id)
    students = db.execute(
        select(Student).where(Student.batch_id.in_(batch_ids)).order_by(Student.roll_number)
    ).scalars().all()
    latest: dict = {}
    for s in db.execute(
        select(ExamSession)
        .where(ExamSession.test_id == t.id, ExamSession.state != SessionState.voided)
        .order_by(ExamSession.created_at)
    ).scalars():
        latest[s.student_id] = s
    for s in db.execute(  # expired parts auto-submit even if the student's browser is gone
        select(ExamSession).where(ExamSession.id.in_([s.id for s in latest.values()]), ExamSession.state.in_(sitting.LIVE))
        .with_for_update()
    ).scalars():
        sitting.settle(db, s)
    db.commit()
    ids = [s.id for s in latest.values()]
    seen = dict(
        db.execute(
            select(Event.session_id, func.max(Event.server_received_ts))
            .where(Event.session_id.in_(ids), Event.client_instance_id != sitting.SERVER)
            .group_by(Event.session_id)
        ).all()
    )
    flag_count: Counter = Counter()
    for sid, type_, payload in db.execute(
        select(Event.session_id, Event.type, Event.payload).where(Event.session_id.in_(ids), Event.type.in_(FLAG_TYPES))
    ):
        flag_count[sid] += grading.flag_of(type_, payload) is not None
    parts = defaultdict(dict)
    for sp, tp in db.execute(
        select(SessionPart, TestPart).join(TestPart, SessionPart.test_part_id == TestPart.id)
        .where(SessionPart.session_id.in_(ids))
    ):
        parts[sp.session_id][tp.ordinal] = sp
    now = utcnow()
    sittings = []
    for st in students:
        s = latest.get(st.id)
        last = seen.get(s.id) if s else None
        sp = parts[s.id].get(s.current_part_ordinal) if s else None
        sittings.append({
            "session_id": s.id if s else None, "student_id": st.id, "name": st.name,
            "roll_number": st.roll_number, "batch_name": names.get(st.batch_id),
            "state": s.state.value if s else "not_started",
            "current_part_ordinal": s.current_part_ordinal if s else None,
            "remaining_seconds": sitting.remaining(sp, now) if sp else None,
            "last_seen_at": last, "flag_count": flag_count[s.id] if s else 0,
            "online": bool(last and now - last < ONLINE_WINDOW),
        })
    return {"test": _summary(db, t), "sittings": sittings}


class ExtraTimeIn(BaseModel):
    part_ordinal: int
    seconds: int = Field(gt=0)


@router.post("/sessions/{session_id}/extra-time")
def extra_time(
    session_id: uuid.UUID, body: ExtraTimeIn, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)
) -> dict:
    session = _session(db, teacher, session_id, lock=True)
    rows = sitting.settle(db, session)
    row = next((r for r in rows if r[1].ordinal == body.part_ordinal), None)
    if row is None:
        raise HTTPException(404, "no such part")
    sp, tp = row
    if session.state == SessionState.voided or sp.state == SessionPartState.submitted:
        db.commit()  # keep any lazy auto-submit just settled
        raise HTTPException(409, "part is already submitted")
    sp.granted_extra_seconds += body.seconds
    sitting.add_server_event(
        db, session.id, "extra_time_granted",
        {"part_ordinal": body.part_ordinal, "seconds": body.seconds, "admin_id": str(teacher.id)}, tp.id,
    )
    db.commit()
    return {"ok": True}


@router.post("/sessions/{session_id}/reset")
def reset(session_id: uuid.UUID, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    session = _session(db, teacher, session_id, lock=True)
    if session.state != SessionState.voided:
        session.state = SessionState.voided
        sitting.add_server_event(db, session.id, "session_reset", {"admin_id": str(teacher.id)})
    db.commit()
    return {"ok": True}


# --- results ----------------------------------------------------------------

@router.get("/tests/{test_id}/results")
def results(test_id: uuid.UUID, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)) -> dict:
    t = _test(db, teacher, test_id)
    names = _batch_names(db, teacher.institute_id)
    sessions = db.execute(
        select(ExamSession, Student).join(Student, Student.id == ExamSession.student_id)
        .where(ExamSession.test_id == t.id, ExamSession.state.in_(grading.GRADED))
    ).all()
    reports = grading.latest_reports(db, [s.id for s, _ in sessions])
    ranked = sorted(
        ((s, st, reports[s.id].payload) for s, st in sessions if s.id in reports),
        key=lambda r: -r[2]["total_marks"],
    )
    students = []
    for i, (s, st, p) in enumerate(ranked):
        tied = i and p["total_marks"] == students[-1]["total_marks"]
        students.append({
            "session_id": s.id, "student_id": st.id, "name": st.name, "batch_name": names.get(st.batch_id),
            "total_marks": p["total_marks"], "max_marks": p["max_marks"], "accuracy": p["accuracy"],
            "rank": students[-1]["rank"] if tied else i + 1,
        })
    subj: dict[str, dict] = {}
    for _, _, p in ranked:
        for b in p["by_subject"]:
            a = subj.setdefault(b["subject"], {"subject": b["subject"], "sum": 0.0, "max_marks": b["max_marks"]})
            a["sum"] += b["marks"]
    n = len(ranked)

    responses = defaultdict(list)
    for r in db.execute(select(Response).where(Response.session_id.in_([s.id for s, _, _ in ranked]))).scalars():
        responses[r.question_id].append(r)
    items = []
    for tq, tp, q in db.execute(
        select(TestQuestion, TestPart, Question)
        .join(TestPart, TestQuestion.test_part_id == TestPart.id)
        .join(Question, TestQuestion.question_id == Question.id)
        .where(TestPart.test_id == t.id)
        .order_by(TestPart.ordinal, TestQuestion.ordinal)
    ).all():
        rs = responses[q.id]
        wrong = Counter(r.selected_option for r in rs if r.is_correct is False and r.selected_option is not None)
        items.append({
            "test_question_id": tq.id, "ordinal": tq.ordinal, "part_ordinal": tp.ordinal, "subject": tq.subject,
            "text": q.text, "accuracy": sum(bool(r.is_correct) for r in rs) / n if n else 0.0,
            "attempt_rate": sum(r.is_correct is not None for r in rs) / n if n else 0.0,
            "correct_option": q.correct_option, "correct_value": q.correct_value, "most_common_wrong": wrong.most_common(1)[0][0] if wrong else None,
        })
    items.sort(key=lambda i: i["accuracy"])
    return {
        "test": _summary(db, t), "students": students,
        "subjects": [{"subject": a["subject"], "avg_marks": a["sum"] / n if n else 0.0, "max_marks": a["max_marks"]}
                     for a in subj.values()],
        "items": items,
    }


@router.get("/sessions/{session_id}/report")
def session_report(
    session_id: uuid.UUID, teacher: AdminUser = Depends(current_teacher), db: Session = Depends(get_db)
) -> dict:
    session = _session(db, teacher, session_id)
    report = grading.latest_reports(db, [session.id]).get(session.id)
    if report is None or session.state != SessionState.reported:
        raise HTTPException(404, "not_ready")
    return {**grading.report_view(db, session, report), "student_name": db.get(Student, session.student_id).name}
