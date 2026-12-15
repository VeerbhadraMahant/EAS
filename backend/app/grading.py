"""grade_session job: replays the raw event stream of a session into Response
rows and a new versioned Report. Nothing is derived at write time; rerunning
the job reproduces the numbers from the events (retroactive recomputation).

Answer events read: option_selected, option_changed{from,to}, numeric_entered,
answer_cleared, and the legacy answer_selected. Numeric answers are graded by
nearest integer against correct_value. Marks come from test_question only.
"""

import math
import uuid
from collections import defaultdict
from datetime import datetime, timedelta

from sqlalchemy import delete, select

from app import sitting
from app.models.analytics import Report
from app.models.common import utcnow
from app.models.events import Event
from app.models.jobs import Job
from app.models.question_bank import AnswerType, Question
from app.models.sessions import ExamSession, Response, SessionState
from app.models.tenancy import Student
from app.models.tests import ExamPattern, Test, TestPart, TestQuestion

GRADED = (SessionState.graded, SessionState.reported)
ANSWER_EVENTS = {"option_selected", "option_changed", "numeric_entered", "answer_cleared", "answer_selected"}
CLOCK_SKEW = timedelta(seconds=60)
FLUSH_WINDOW = timedelta(minutes=30)


def flag_of(type_: str, payload: dict) -> tuple[str, str] | None:
    """(flag type, detail) for proctor-relevant client events, else None."""
    if type_ == "visibility_changed" and payload.get("hidden"):
        return "visibility", "tab hidden"
    if type_ == "fullscreen_changed" and not payload.get("fullscreen", True):
        return "fullscreen", "left fullscreen"
    if type_ == "window_blurred":
        return "blur", "window lost focus"
    if type_ == "connection_state_changed" and not payload.get("online", True):
        return "connection", "went offline"
    return None


def _nearest(x: float) -> int:
    return math.floor(x + 0.5)


def _number(v) -> float | None:
    try:
        return None if v in (None, "") else float(v)
    except (TypeError, ValueError):
        return None


def grade_session(db, job: Job) -> None:
    session_id = uuid.UUID(str(job.payload["session_id"]))
    session = db.get(ExamSession, session_id)
    if session is None or session.state == SessionState.voided:
        return  # reset by a teacher after the job was queued
    test = db.get(Test, session.test_id)
    pattern = db.get(ExamPattern, test.exam_pattern_id)
    negative = bool(pattern.marking_rules.get("negative_marking"))

    items = db.execute(
        select(TestQuestion, TestPart, Question)
        .join(TestPart, TestQuestion.test_part_id == TestPart.id)
        .join(Question, TestQuestion.question_id == Question.id)
        .where(TestPart.test_id == session.test_id)
        .order_by(TestPart.ordinal, TestQuestion.ordinal)
    ).all()
    events = db.execute(
        select(Event)
        .where(Event.session_id == session_id)
        .order_by(Event.server_received_ts, Event.client_seq)  # never the client clock
    ).scalars().all()
    # An answer event is graded only if the answer was given in time (client_ts <= deadline + skew)
    # and arrived within a flush window of the part closing. Late ones stay stored, never graded.
    limits, dur_ms = {}, {}
    for sp, tp in sitting.part_rows(db, session):
        dur_ms[tp.id] = (sp.base_duration_seconds + sp.granted_extra_seconds) * 1000
        if sp.server_started_at and sp.submitted_at:
            limits[tp.id] = (sitting.deadline(sp) + CLOCK_SKEW, sp.submitted_at + FLUSH_WINDOW)
    part_of = {str(q.id): tp.id for _, tp, q in items}

    # --- replay -----------------------------------------------------------
    selected: dict[str, int | None] = {}
    entered: dict[str, float | None] = {}
    changes: dict[str, list[tuple]] = defaultdict(list)  # option_changed (from, to)
    dwell: dict[str, int] = defaultdict(int)
    first_viewed: dict[str, datetime] = {}
    flags = []
    open_view: tuple[str, datetime] | None = None

    def close_view(at: datetime) -> None:
        nonlocal open_view
        if open_view is not None:
            cap = dur_ms.get(part_of.get(open_view[0]), 10**9)  # no view outlasts its part
            dwell[open_view[0]] += min(cap, max(0, int((at - open_view[1]).total_seconds() * 1000)))
            open_view = None

    instance, last_ts = None, None

    for ev in events:
        p, qid = ev.payload, ev.payload.get("question_id")
        if ev.client_instance_id != sitting.SERVER:
            # a new tab/instance or a resume means the old one stopped looking at its question
            if last_ts is not None and (ev.client_instance_id != instance or ev.type == "resumed"):
                close_view(last_ts)
            instance, last_ts = ev.client_instance_id, ev.client_ts
        if ev.type in ANSWER_EVENTS:
            lim = limits.get(part_of.get(str(qid)))
            if lim is not None and (ev.client_ts > lim[0] or ev.server_received_ts > lim[1]):
                continue
        if ev.type == "option_selected":
            selected[qid] = p.get("option")
        elif ev.type == "answer_selected":
            selected[qid] = p.get("selected_option")
        elif ev.type == "option_changed":
            selected[qid] = p.get("to")
            changes[qid].append((p.get("from"), p.get("to")))
        elif ev.type == "numeric_entered":
            entered[qid] = _number(p.get("value"))
        elif ev.type == "answer_cleared":
            selected[qid] = None
            entered[qid] = None
        elif ev.type == "question_viewed":
            close_view(ev.client_ts)
            open_view = (qid, ev.client_ts)
            first_viewed.setdefault(qid, ev.client_ts)
        elif ev.type in ("question_left", "part_submitted"):
            close_view(ev.client_ts)
        elif (flag := flag_of(ev.type, p)) is not None:
            flags.append({"type": flag[0], "at": ev.client_ts, "detail": flag[1]})

    # --- grade ------------------------------------------------------------
    db.execute(delete(Response).where(Response.session_id == session_id))
    by_subject: dict[str, dict] = {}
    tally = {"correct": 0, "incorrect": 0, "unattempted": 0}
    lost_to_negative = forgone = 0.0
    wasted_ms = helped = hurt = 0
    for tq, tp, q in items:
        qid = str(q.id)
        sel = entered_v = None
        if q.answer_type == AnswerType.numeric:
            entered_v = entered.get(qid)
            attempted = entered_v is not None
            ok = attempted and q.correct_value is not None and _nearest(entered_v) == _nearest(q.correct_value)
        else:
            sel = selected.get(qid)
            attempted = sel is not None
            ok = attempted and sel == q.correct_option
        outcome = "correct" if ok else "incorrect" if attempted else "unattempted"
        marks = tq.marks_correct if ok else tq.marks_wrong if attempted else 0.0
        for frm, to in changes.get(qid, []):
            helped += int(to == q.correct_option and frm != q.correct_option)
            hurt += int(frm == q.correct_option and to != q.correct_option)
        if outcome == "incorrect":
            lost_to_negative -= min(marks, 0.0)
        if outcome == "unattempted":
            forgone += tq.marks_correct
            wasted_ms += dwell.get(qid, 0)
        tally[outcome] += 1
        s = by_subject.setdefault(
            tq.subject, {"subject": tq.subject, "marks": 0.0, "max_marks": 0.0, "correct": 0, "incorrect": 0,
                         "unattempted": 0, "time_ms": 0}
        )
        s["marks"] += marks
        s["max_marks"] += tq.marks_correct
        s[outcome] += 1
        s["time_ms"] += dwell.get(qid, 0)
        db.add(Response(
            session_id=session_id, question_id=q.id, selected_option=sel, entered_value=entered_v,
            is_correct=ok if attempted else None, marks_awarded=marks, first_viewed_at=first_viewed.get(qid),
            total_time_ms=dwell.get(qid, 0), change_count=len(changes.get(qid, [])),
        ))

    total = sum(s["marks"] for s in by_subject.values())
    max_marks = sum(s["max_marks"] for s in by_subject.values())
    attempted_n = tally["correct"] + tally["incorrect"]
    notes = []
    if negative:
        notes.append(f"Wrong answers cost {lost_to_negative:g} marks.")
    else:
        notes.append(f"{tally['unattempted']} blank questions forwent up to {forgone:g} marks; there is no negative marking, so a guess is free.")
    if helped or hurt:
        notes.append(f"Answer changes: {helped} helped, {hurt} hurt.")
    if wasted_ms:
        notes.append(f"{wasted_ms // 1000}s was spent on questions left blank.")
    rows = sitting.part_rows(db, session)
    payload = {
        "session_id": str(session_id), "test_title": test.title, "pattern_name": pattern.name,
        "negative_marking": negative, "total_marks": total, "max_marks": max_marks,
        "accuracy": tally["correct"] / attempted_n if attempted_n else 0.0,
        "attempt_rate": attempted_n / len(items) if items else 0.0, **tally,
        "by_subject": list(by_subject.values()),
        "by_part": [
            {"ordinal": tp.ordinal, "title": tp.title, "duration_ms": (sp.base_duration_seconds + sp.granted_extra_seconds) * 1000,
             "time_used_ms": int((sp.submitted_at - sp.server_started_at).total_seconds() * 1000) if sp.server_started_at and sp.submitted_at else 0}
            for sp, tp in rows
        ],
        "strategy": {
            "marks_lost_to_negative": lost_to_negative if negative else None,
            "marks_forgone_unattempted": None if negative else forgone,
            "wasted_time_ms": wasted_ms, "changes_helped": helped, "changes_hurt": hurt, "notes": notes,
        },
        "rank_in_batch": rank_in_batch(db, session, total),
        "flags": flags,
    }
    last = db.execute(
        select(Report.version).where(Report.session_id == session_id).order_by(Report.version.desc())
    ).scalars().first()
    db.add(Report(session_id=session_id, version=(last or 0) + 1, payload=_json(payload), generated_at=utcnow()))
    session.state = SessionState.graded
    db.flush()
    session.state = SessionState.reported
    db.flush()


def _json(payload: dict) -> dict:
    """JSONB-safe copy (datetimes become ISO strings)."""
    return {**payload, "flags": [{**f, "at": f["at"].isoformat()} for f in payload["flags"]]}


# --- read side: shared by the student and teacher routers ------------------

def latest_reports(db, session_ids) -> dict:
    out = {}
    for r in db.execute(
        select(Report).where(Report.session_id.in_(session_ids)).order_by(Report.version)
    ).scalars():
        out[r.session_id] = r
    return out


def rank_in_batch(db, session: ExamSession, total: float) -> dict | None:
    """Rank among graded sittings of the same test in the student's batch."""
    batch_id = db.get(Student, session.student_id).batch_id
    if batch_id is None:
        return None
    others = select(ExamSession.id).join(Student, Student.id == ExamSession.student_id).where(
        ExamSession.test_id == session.test_id, Student.batch_id == batch_id,
        ExamSession.state.in_(GRADED), ExamSession.id != session.id,
    )
    scores = [r.payload["total_marks"] for r in latest_reports(db, others).values()]
    return {"rank": 1 + sum(s > total for s in scores), "of": len(scores) + 1}


def report_view(db, session: ExamSession, report: Report) -> dict:
    p = report.payload
    return {**p, "version": report.version, "generated_at": report.generated_at,
            "rank_in_batch": rank_in_batch(db, session, p["total_marks"])}


def pct(h: dict) -> float:
    return round(100 * h["total_marks"] / h["max_marks"], 1) if h["max_marks"] else 0.0


def history(db, institute_id, student_ids=None) -> dict:
    """student_id -> reported sittings, oldest first."""
    q = (
        select(ExamSession, Test, ExamPattern)
        .join(Test, ExamSession.test_id == Test.id)
        .join(ExamPattern, Test.exam_pattern_id == ExamPattern.id)
        .where(ExamSession.institute_id == institute_id, ExamSession.state == SessionState.reported)
        .order_by(ExamSession.submitted_at)
    )
    if student_ids is not None:
        q = q.where(ExamSession.student_id.in_(student_ids))
    found = db.execute(q).all()
    reports = latest_reports(db, [s.id for s, _, _ in found])
    out: dict = defaultdict(list)
    for s, t, pat in found:
        if s.id in reports:
            p = reports[s.id].payload
            out[s.student_id].append({
                "session_id": s.id, "test_title": t.title, "pattern_name": pat.name, "taken_at": s.submitted_at,
                "total_marks": p["total_marks"], "max_marks": p["max_marks"], "accuracy": p["accuracy"],
            })
    return out


def progress(db, student: Student) -> dict:
    tests = history(db, student.institute_id, [student.id]).get(student.id, [])
    reports = latest_reports(db, [t["session_id"] for t in tests])
    subj: dict[str, dict] = {}
    for t in tests:
        for s in reports[t["session_id"]].payload["by_subject"]:
            a = subj.setdefault(s["subject"], {"subject": s["subject"], "attempts": 0, "correct": 0, "sample_tests": 0})
            a["attempts"] += s["correct"] + s["incorrect"]
            a["correct"] += s["correct"]
            a["sample_tests"] += 1
    n = len(tests)
    return {
        "tests": tests,
        "by_subject": [{**a, "accuracy": a["correct"] / a["attempts"] if a["attempts"] else 0.0} for a in subj.values()],
        "note": f"Based on {n} test{'s' if n != 1 else ''}. Patterns firm up after 4." if n else "No graded tests yet.",
    }
