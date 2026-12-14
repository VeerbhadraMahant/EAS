"""Idempotent demo seed: one institute, a teacher, five students, two exam
patterns (JEE Main Paper 1, MHT-CET PCM), demo tests, and two graded past
sittings for student1.

    uv run python scripts/seed_demo.py
"""

import json
import sys
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select, text

from app.auth import hash_password
from app.db import get_session
from app.db_partitions import create_partition_statements
from app.grading import grade_session
from app.models.common import utcnow
from app.models.events import Event
from app.models.jobs import Job
from app.models.question_bank import AnswerType, DifficultyBand, Question, QuestionOption
from app.models.sessions import ExamSession, SessionPart, SessionPartState, SessionState
from app.models.tenancy import AdminUser, Batch, Institute, Student
from app.models.tests import ExamPattern, Test, TestAssignment, TestPart, TestQuestion, TestState

QUESTIONS_FILE = Path(__file__).resolve().parent / "data" / "jee_demo_questions.json"
PASSWORD = "demo1234"
DEMO_PART_SECONDS = 20 * 60

# Written for the demo; integer answers.
NUMERIC_QUESTIONS = [
    {"subject": "Physics", "text": "A body of mass 2 kg starts from rest under a constant force of 10 N. Its speed in m/s after 4 s is:",
     "correct_value": 20, "solution_text": "a = F/m = 5 m/s^2, so v = at = 20 m/s."},
    {"subject": "Chemistry", "text": "The number of moles of oxygen atoms in 2 moles of H2SO4 is:",
     "correct_value": 8, "solution_text": "Each H2SO4 has 4 O atoms, so 2 x 4 = 8 moles."},
    {"subject": "Mathematics", "text": "If k is the sum of the squares of the roots of x^2 - 5x + 6 = 0, then k is:",
     "correct_value": 13, "solution_text": "Roots are 2 and 3, so k = 4 + 9 = 13."},
]

JEE_PATTERN = {
    "name": "JEE Main Paper 1",
    "marking_rules": {"negative_marking": True},
    "answer_types_permitted": {"allowed": ["mcq_single", "numeric"]},
    "parts": [{
        "ordinal": 1, "title": "Paper 1", "duration_seconds": 180 * 60, "lock_on_exit": True,
        "subjects": [{"name": n, "marks_correct": 4, "marks_wrong": -1, "answer_types": ["mcq_single", "numeric"]}
                     for n in ("Physics", "Chemistry", "Mathematics")],
    }],
}
CET_PATTERN = {
    "name": "MHT-CET PCM",
    "marking_rules": {"negative_marking": False},
    "answer_types_permitted": {"allowed": ["mcq_single"]},
    "parts": [
        {"ordinal": 1, "title": "Physics, Chemistry", "duration_seconds": 90 * 60, "lock_on_exit": True,
         "subjects": [{"name": n, "marks_correct": 1, "marks_wrong": 0, "answer_types": ["mcq_single"]}
                      for n in ("Physics", "Chemistry")]},
        {"ordinal": 2, "title": "Mathematics", "duration_seconds": 90 * 60, "lock_on_exit": True,
         "subjects": [{"name": "Mathematics", "marks_correct": 2, "marks_wrong": 0, "answer_types": ["mcq_single"]}]},
    ],
}

STUDENTS = [
    ("student1", "Aarav Sharma", "JC27-001"), ("student2", "Diya Patil", "JC27-002"),
    ("student3", "Rohan Deshmukh", "JC27-003"), ("student4", "Ananya Iyer", "JC27-004"),
    ("student5", "Kabir Joshi", "JC27-005"),
]


def one(db, stmt):
    return db.execute(stmt).scalars().first()


def get_pattern(db, spec: dict) -> ExamPattern:
    p = one(db, select(ExamPattern).where(ExamPattern.name == spec["name"]))
    if p is None:
        p = ExamPattern(
            name=spec["name"], part_definitions={"parts": spec["parts"]},
            marking_rules=spec["marking_rules"], answer_types_permitted=spec["answer_types_permitted"],
        )
        db.add(p)
        db.flush()
    return p


def get_question(db, institute, spec: dict) -> Question:
    q = one(db, select(Question).where(Question.institute_id == institute.id, Question.text == spec["text"]))
    if q is not None:
        return q
    numeric = "correct_value" in spec
    q = Question(
        institute_id=institute.id, source="seed_demo", image_ref="", text=spec["text"],
        answer_type=AnswerType.numeric if numeric else AnswerType.mcq_single,
        option_count=None if numeric else len(spec["options"]),
        correct_option=spec.get("correct_option"), correct_value=spec.get("correct_value"),
        solution_text=spec.get("solution_text"),
        difficulty_band=DifficultyBand(spec.get("difficulty_band", "medium")),
    )
    db.add(q)
    db.flush()
    for i, text in enumerate(spec.get("options", [])):
        db.add(QuestionOption(question_id=q.id, ordinal=i, image_ref="", text=text))
    return q


def build_test(db, institute, batch, pattern, title, state, window, parts_questions, assign=True):
    """parts_questions: one list of question specs per pattern part. Marks come from the pattern."""
    if one(db, select(Test).where(Test.institute_id == institute.id, Test.title == title)):
        return None
    test = Test(
        institute_id=institute.id, title=title, exam_pattern_id=pattern.id,
        window_open=window[0], window_close=window[1], state=state,
    )
    db.add(test)
    db.flush()
    for pdef, specs in zip(pattern.part_definitions["parts"], parts_questions):
        part = TestPart(
            test_id=test.id, ordinal=pdef["ordinal"], title=pdef["title"],
            duration_seconds=min(pdef["duration_seconds"], DEMO_PART_SECONDS), lock_on_exit=pdef["lock_on_exit"],
        )
        db.add(part)
        db.flush()
        for n, spec in enumerate(specs, start=1):
            sd = next(s for s in pdef["subjects"] if s["name"] == spec["subject"])
            db.add(TestQuestion(
                test_part_id=part.id, ordinal=n, subject=spec["subject"],
                question_id=get_question(db, institute, spec).id,
                marks_correct=sd["marks_correct"], marks_wrong=sd["marks_wrong"],
            ))
    if assign:
        db.add(TestAssignment(test_id=test.id, batch_id=batch.id))
    db.flush()
    return test


def synthesize_sitting(db, student, test, script: str) -> None:
    """Fake a finished one-part sitting from raw events, then grade it like the worker would.
    script has one char per question: c correct, w wrong, b blank,
    x wrong then changed to correct, h correct then changed to wrong."""
    part = one(db, select(TestPart).where(TestPart.test_id == test.id))
    tqs = db.execute(
        select(TestQuestion, Question).join(Question, TestQuestion.question_id == Question.id)
        .where(TestQuestion.test_part_id == part.id).order_by(TestQuestion.ordinal)
    ).all()
    start = test.window_open + timedelta(hours=1)
    end = start + timedelta(seconds=part.duration_seconds)
    session = ExamSession(
        test_id=test.id, student_id=student.id, institute_id=student.institute_id,
        state=SessionState.submitted, submitted_at=end, created_at=start,
    )
    db.add(session)
    db.flush()
    db.add(SessionPart(
        session_id=session.id, test_part_id=part.id, state=SessionPartState.submitted,
        server_started_at=start, base_duration_seconds=part.duration_seconds, submitted_at=end,
    ))
    events: list[tuple[str, dict]] = [("session_started", {}), ("part_clock_started", {})]
    for (tq, q), code in zip(tqs, script):
        qid = {"question_id": str(q.id)}
        right = q.correct_value if q.answer_type == AnswerType.numeric else q.correct_option
        wrong = right + 7 if q.answer_type == AnswerType.numeric else (right + 1) % q.option_count
        events.append(("question_viewed", qid))

        def answer(value, prev=None):
            if q.answer_type == AnswerType.numeric:
                return ("numeric_entered", {**qid, "value": value})
            if prev is None:
                return ("option_selected", {**qid, "option": value})
            return ("option_changed", {**qid, "from": prev, "to": value})

        if code in "cw":
            events.append(answer(right if code == "c" else wrong))
        elif code == "x":
            events += [answer(wrong), answer(right, wrong)]
        elif code == "h":
            events += [answer(right), answer(wrong, right)]
        events.append(("question_left", qid))
    events.append(("part_submitted", {}))
    for ts in (start, start + timedelta(seconds=(len(events) + 1) * 45)):  # past months need a partition
        for stmt in create_partition_statements(ts.year, ts.month):
            db.execute(text(stmt))
    for seq, (type_, payload) in enumerate(events, start=1):
        db.add(Event(
            session_id=session.id, client_instance_id="seed", client_seq=seq, part_id=part.id, type=type_,
            client_ts=start + timedelta(seconds=seq * 30), server_received_ts=start + timedelta(seconds=seq * 30),
            payload=payload,
        ))
    db.flush()
    grade_session(db, Job(type="grade_session", payload={"session_id": str(session.id)}, run_after=utcnow()))


def main() -> None:
    mcq = json.loads(QUESTIONS_FILE.read_text(encoding="utf-8"))["questions"]
    with get_session() as db:
        institute = one(db, select(Institute).where(Institute.name == "Demo Institute"))
        if institute is None:
            institute = Institute(name="Demo Institute")
            db.add(institute)
            db.flush()
        batch = one(db, select(Batch).where(Batch.institute_id == institute.id, Batch.name == "JEE-CET 2027 A"))
        if batch is None:
            batch = Batch(institute_id=institute.id, name="JEE-CET 2027 A")
            db.add(batch)
            db.flush()
        if one(db, select(AdminUser).where(AdminUser.email == "teacher@demo.in")) is None:
            db.add(AdminUser(institute_id=institute.id, role="admin", email="teacher@demo.in",
                             password_hash=hash_password(PASSWORD)))
        students = {}
        for username, name, roll in STUDENTS:
            s = one(db, select(Student).where(Student.username == username))
            if s is None:
                s = Student(institute_id=institute.id, batch_id=batch.id, roll_number=roll, name=name,
                            username=username, password_hash=hash_password(PASSWORD))
                db.add(s)
                db.flush()
            students[username] = s

        jee, cet = get_pattern(db, JEE_PATTERN), get_pattern(db, CET_PATTERN)
        jee_questions = mcq + NUMERIC_QUESTIONS
        now = utcnow()
        open_window = (now - timedelta(days=1), now + timedelta(days=365))
        build_test(db, institute, batch, jee, "JEE Main Paper 1 - Demo", TestState.published, open_window, [jee_questions])
        build_test(
            db, institute, batch, cet, "MHT-CET PCM - Demo", TestState.published, open_window,
            [[q for q in mcq if q["subject"] != "Mathematics"], [q for q in mcq if q["subject"] == "Mathematics"]],
        )
        build_test(db, institute, batch, jee, "JEE Main Paper 1 - Draft", TestState.draft, open_window,
                   [jee_questions[:2] + NUMERIC_QUESTIONS[:1]], assign=False)

        # Two graded past sittings so reports, progress and results have data (second one is worse).
        for n, script in enumerate(("cccccxcwb", "cwwcbhcbw"), start=1):
            past = (now - timedelta(days=21 - 7 * n), now - timedelta(days=20 - 7 * n))
            test = build_test(db, institute, batch, jee, f"JEE Main Paper 1 - Weekly Test {n}",
                              TestState.published, past, [jee_questions])
            if test is not None:
                synthesize_sitting(db, students["student1"], test, script)
        db.commit()

    print("Demo credentials (password for all: %s)" % PASSWORD)
    print("  teacher: teacher@demo.in")
    for username, name, _ in STUDENTS:
        print(f"  student: {username}  ({name})")


if __name__ == "__main__":
    main()
