import json
import secrets
from datetime import timedelta

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError

from app.db import get_session
from app.models.common import utcnow
from app.models.events import Event
from app.models.jobs import Job, JobState
from seed_demo import PASSWORD as DEMO_PASSWORD  # on sys.path via conftest
from app.models.sessions import ExamSession, SessionPart
from conftest import iso, run_grading

KEY_FIELDS = ("correct_option", "correct_value", "solution_text")


def open_session(api, tok, test_id):
    status, state = api.call("POST", f"/student/tests/{test_id}/session", token=tok)
    assert status == 200, state
    return state["session_id"], state


class Sitting:
    """Drives one student through a session, numbering events like a client would."""

    def __init__(self, api, tok, test_id, instance="inst-A"):
        self.api, self.tok, self.instance, self.seq = api, tok, instance, 0
        self.sid, self.state = open_session(api, tok, test_id)

    def start(self, ordinal):
        status, self.state = self.api.call(
            "POST", f"/sessions/{self.sid}/parts/{ordinal}/start", {"client_instance_id": self.instance}, self.tok
        )
        assert status == 200, self.state
        return self.state

    def bundle(self, ordinal):
        status, body = self.api.call("GET", f"/sessions/{self.sid}/parts/{ordinal}/bundle", token=self.tok)
        assert status == 200, body
        return body["questions"]

    def sync(self, events):
        batch = []
        for type_, payload in events:
            self.seq += 1
            batch.append({"client_seq": self.seq, "part_id": None, "type": type_, "client_ts": iso(self.seq), "payload": payload})
        return self.api.call(
            "POST", f"/sessions/{self.sid}/sync", {"client_instance_id": self.instance, "events": batch}, self.tok
        )

    def submit(self, ordinal):
        status, self.state = self.api.call("POST", f"/sessions/{self.sid}/parts/{ordinal}/submit", token=self.tok)
        assert status == 200, self.state
        return self.state


def answer_events(questions, plan):
    """plan: one code per question: c correct, w wrong, b blank, n numeric near-miss that still rounds right."""
    ev = []
    for q, code in zip(questions, plan):
        qid = {"question_id": q["question_id"]}
        ev.append(("question_viewed", qid))
        if code in "cw":
            ev.append(("option_selected", {**qid, "option": q["_right"] if code == "c" else (q["_right"] + 1) % 4}))
        elif code == "n":
            ev.append(("numeric_entered", {**qid, "value": q["_right"] + 0.4}))
        elif code == "m":
            ev.append(("numeric_entered", {**qid, "value": q["_right"] + 1}))
        ev.append(("question_left", qid))
    return ev


def keyed(test_id, teacher, api, ordinal_questions):
    """Attach the true answer to each bundle question (read via the teacher endpoint)."""
    status, detail = api.call("GET", f"/teacher/tests/{test_id}", token=teacher)
    assert status == 200
    key = {
        q["question_id"]: q["correct_option"] if q["answer_type"] == "mcq_single" else q["correct_value"]
        for p in detail["parts"] for q in p["questions"]
    }
    return [{**q, "_right": key[q["question_id"]]} for q in ordinal_questions]


def test_login_and_roles(api, teacher, student):
    s1 = student(1)
    assert api.call("POST", "/auth/login", {"role": "student", "username": "student1", "password": secrets.token_urlsafe(9)})[0] == 401
    assert api.call("POST", "/auth/login", {"role": "teacher", "username": "student1", "password": DEMO_PASSWORD})[0] == 401
    assert api.call("GET", "/auth/me")[0] == 401
    status, me = api.call("GET", "/auth/me", token=s1)
    assert (me["role"], me["batch_name"], me["institute_name"]) == ("student", "JEE-CET 2027 A", "Demo Institute")
    assert api.call("GET", "/auth/me", token=teacher)[1]["email"] == "teacher@demo.in"
    assert api.call("GET", "/teacher/overview", token=s1)[0] == 403
    assert api.call("GET", "/student/tests", token=teacher)[0] == 403
    assert api.call("POST", "/auth/logout", token=s1)[0] == 200
    assert api.call("GET", "/auth/me", token=s1)[0] == 401


def test_no_key_or_solution_before_graded(api, teacher, student, make_test):
    tok, tid = student(2), make_test("jee")
    sit = Sitting(api, tok, tid)
    seen = [api.call("GET", "/student/tests", token=tok)[1], sit.state, sit.start(1)]
    seen.append(api.call("GET", f"/sessions/{sit.sid}/parts/1/bundle", token=tok)[1])
    seen.append(api.call("GET", f"/sessions/{sit.sid}/state", token=tok)[1])
    seen.append(sit.sync([("question_viewed", {"question_id": sit.bundle(1)[0]["question_id"]})])[1])
    for path, want in ((f"/sessions/{sit.sid}/report", 404), (f"/sessions/{sit.sid}/review", 403)):
        status, body = api.call("GET", path, token=tok)
        assert status == want
        seen.append(body)
    blob = json.dumps(seen, default=str)
    for field in KEY_FIELDS:
        assert field not in blob
    assert "H2SO4 has 4 O atoms" not in blob  # the seeded solution text

    # after grading the review does carry the key (control for the assertions above)
    sit.submit(1)
    run_grading(sit.sid)
    status, review = api.call("GET", f"/sessions/{sit.sid}/review", token=tok)
    assert status == 200 and review["questions"][0]["correct_option"] is not None
    assert any(q["solution_text"] for q in review["questions"])
    assert api.call("GET", f"/sessions/{sit.sid}/report", token=tok)[0] == 200


def test_other_students_session_is_invisible(api, student, make_test):
    sit = Sitting(api, student(2), make_test("jee"))
    assert api.call("GET", f"/sessions/{sit.sid}/state", token=student(3))[0] == 404


def test_part_lock(api, student, make_test):
    sit = Sitting(api, student(3), make_test("cet"))
    assert [p["state"] for p in sit.state["parts"]] == ["pending", "locked"]
    assert api.call("POST", f"/sessions/{sit.sid}/parts/2/start", token=sit.tok)[0] == 403
    assert api.call("GET", f"/sessions/{sit.sid}/parts/2/bundle", token=sit.tok)[0] == 403
    sit.start(1)
    assert sit.start(1)["parts"][0]["state"] == "active"  # idempotent
    assert len(sit.bundle(1)) == 4
    sit.submit(1)
    assert api.call("GET", f"/sessions/{sit.sid}/parts/1/bundle", token=sit.tok)[0] == 403
    assert api.call("POST", f"/sessions/{sit.sid}/parts/1/start", token=sit.tok)[0] == 403
    assert len(sit.bundle(2)) == 2  # preloadable once part 1 is submitted
    assert sit.start(2)["parts"][1]["state"] == "active"
    state = sit.submit(2)
    assert state["state"] == "submitted"
    with get_session() as db:
        assert any(j.payload["session_id"] == sit.sid for j in db.execute(select(Job)).scalars())


def test_sync_idempotency_and_lease(api, student, make_test):
    sit = Sitting(api, student(4), make_test("jee"))
    sit.start(1)
    qid = sit.bundle(1)[0]["question_id"]
    batch = [("question_viewed", {"question_id": qid}), ("option_selected", {"question_id": qid, "option": 1}),
             ("question_left", {"question_id": qid})]
    status, first = sit.sync(batch)
    assert (first["accepted"], first["acked_seq"], first["lease_valid"]) == (3, 3, True)
    sit.seq = 0  # client retries the identical batch
    status, again = sit.sync(batch)
    assert (again["accepted"], again["acked_seq"]) == (0, 3)
    with get_session() as db:
        assert db.execute(select(func.count()).select_from(Event).where(Event.session_id == sit.sid)).scalar_one() == 3

    other = Sitting.__new__(Sitting)  # a second tab: same session, new instance id
    other.api, other.tok, other.instance, other.seq, other.sid = api, sit.tok, "inst-B", 0, sit.sid
    status, b = other.sync([("resumed", {"reason": "reload"})])
    assert b["lease_valid"] is True and b["accepted"] == 1
    status, a = sit.sync([("question_viewed", {"question_id": qid})])
    assert a["lease_valid"] is False and a["accepted"] == 1  # old tab loses the lease but is still recorded
    assert api.call("GET", f"/sessions/{sit.sid}/state", token=sit.tok, params={"client_instance_id": "inst-A"})[1]["lease_valid"] is False
    assert api.call("GET", f"/sessions/{sit.sid}/state", token=sit.tok, params={"client_instance_id": "inst-B"})[1]["lease_valid"] is True
    assert sit.sync([("server_only", {})])[0] == 400


def test_jee_replay_negative_marking_and_numeric(api, teacher, student, make_test):
    tid = make_test("jee")
    sit = Sitting(api, student(3), tid)
    sit.start(1)
    qs = keyed(tid, teacher, api, sit.bundle(1))
    assert [q["answer_type"] for q in qs] == ["mcq_single"] * 6 + ["numeric"] * 3
    # 3 right (+12), 1 wrong (-1), 2 blank; numeric: 20.4 rounds to right (+4), off by one (-1), blank
    plan = "ccc" + "w" + "bb" + "n" + "m" + "b"
    sit.sync(answer_events(qs, plan) + [("part_submitted", {})])
    sit.submit(1)
    run_grading(sit.sid)
    status, rep = api.call("GET", f"/sessions/{sit.sid}/report", token=sit.tok)
    assert status == 200
    assert (rep["total_marks"], rep["max_marks"]) == (14.0, 36.0)
    assert (rep["correct"], rep["incorrect"], rep["unattempted"]) == (4, 2, 3)
    assert rep["negative_marking"] is True and rep["version"] == 1
    assert rep["strategy"]["marks_lost_to_negative"] == 2.0 and rep["strategy"]["marks_forgone_unattempted"] is None
    assert rep["rank_in_batch"]["rank"] >= 1
    # replay reproduces the score, as a new report version
    with get_session() as db:
        db.add(Job(type="grade_session", payload={"session_id": sit.sid}, run_after=utcnow()))
        db.commit()
    run_grading(sit.sid)
    again = api.call("GET", f"/sessions/{sit.sid}/report", token=sit.tok)[1]
    assert again["version"] == 2 and again["total_marks"] == 14.0
    review = api.call("GET", f"/sessions/{sit.sid}/review", token=sit.tok)[1]["questions"]
    assert [q["outcome"] for q in review][6:] == ["correct", "incorrect", "unattempted"]


def test_late_answer_events_are_stored_but_graded_only_in_window(api, teacher, student, make_test):
    tid = make_test("jee")
    sit = Sitting(api, student(4), tid)
    sit.start(1)
    qs = keyed(tid, teacher, api, sit.bundle(1))
    pick = lambda q: ("option_selected", {"question_id": q["question_id"], "option": q["_right"]})
    sit.sync([pick(qs[0])])
    sit.submit(1)
    seqs = []
    for q in qs[1:5]:  # q1 on time; q2 offline flush 10 min later; q3 flush 31 min later; q4 answered after the deadline
        sit.sync([pick(q)])
        seqs.append(sit.seq)
    later = lambda s: utcnow() + timedelta(seconds=s)
    with get_session() as db:
        for seq, vals in ((seqs[1], {"server_received_ts": later(600)}), (seqs[2], {"server_received_ts": later(31 * 60)}),
                          (seqs[3], {"client_ts": later(25 * 60)})):
            db.execute(update(Event).where(Event.session_id == sit.sid, Event.client_seq == seq).values(**vals))
        db.commit()
    run_grading(sit.sid)
    rep = api.call("GET", f"/sessions/{sit.sid}/report", token=sit.tok)[1]
    assert rep["correct"] == 3 and rep["total_marks"] == 12.0
    with get_session() as db:
        assert db.execute(select(func.count()).select_from(Event).where(
            Event.session_id == sit.sid, Event.type == "option_selected")).scalar_one() == 5


def test_late_sync_on_graded_session_queues_one_regrade(api, teacher, student, make_test):
    tid = make_test("jee")
    sit = Sitting(api, student(3), tid)
    sit.start(1)
    q = keyed(tid, teacher, api, sit.bundle(1))[0]
    sit.submit(1)
    with get_session() as db:
        job = db.execute(select(Job).where(Job.payload["session_id"].as_string() == sit.sid)).scalars().one()
        assert job.run_after > utcnow() + timedelta(seconds=30)  # grading waits for the outbox flush
    run_grading(sit.sid)
    ev = ("option_selected", {"question_id": q["question_id"], "option": q["_right"]})
    sit.sync([ev]); sit.sync([("question_left", {"question_id": q["question_id"]})])
    sit.sync([("option_changed", {"question_id": q["question_id"], "from": q["_right"], "to": q["_right"]})])
    with get_session() as db:
        pending = [j for j in db.execute(select(Job).where(Job.state == JobState.pending)).scalars()
                   if j.payload["session_id"] == sit.sid]
        assert len(pending) == 1
    # events naming a foreign part are dropped, others kept
    bad = {"client_seq": 99, "part_id": "00000000-0000-0000-0000-000000000001", "type": "window_blurred", "client_ts": iso(), "payload": {}}
    ok = {"client_seq": 100, "part_id": None, "type": "window_focused", "client_ts": iso(), "payload": {}}
    assert api.call("POST", f"/sessions/{sit.sid}/sync", {"client_instance_id": "inst-A", "events": [bad, ok]}, sit.tok)[1]["accepted"] == 1


def test_worker_sweeps_expired_retries_and_reclaims(api, student, make_test):
    from app import worker
    sit = Sitting(api, student(2), make_test("jee"))
    sit.start(1)
    with get_session() as db:
        db.execute(update(SessionPart).where(SessionPart.session_id == sit.sid).values(
            server_started_at=utcnow() - timedelta(hours=2)))
        db.commit()
    assert worker.sweep_expired() >= 1  # the browser is gone, the clock still runs out
    assert api.call("GET", f"/sessions/{sit.sid}/state", token=sit.tok)[1]["state"] == "submitted"

    with get_session() as db:  # a failing job is retried with backoff, then parked as failed
        db.add(Job(type="no_such_type", payload={"session_id": "none"}, run_after=utcnow() - timedelta(days=1)))
        db.add(Job(type="grade_session", payload={"session_id": "00000000-0000-0000-0000-00000000dead"},
                   run_after=utcnow() - timedelta(days=2)))
        db.commit()
    while worker.run_once():
        pass
    with get_session() as db:
        by_type = {j.type: j for j in db.execute(select(Job).where(Job.type.in_(["no_such_type"]))).scalars()}
        assert by_type["no_such_type"].state.value == "failed" and "no handler" in by_type["no_such_type"].last_error
        stuck = Job(type="grade_session", payload={"session_id": "x"}, state=JobState.running, attempts=1,
                    run_after=utcnow(), locked_at=utcnow() - timedelta(minutes=11))
        db.add(stuck)
        db.commit()
        worker.reclaim_stuck()
        db.refresh(stuck)
        assert stuck.state == JobState.pending
def test_dwell_closes_when_a_new_instance_resumes(api, teacher, student, make_test):
    tid = make_test("jee")
    sit = Sitting(api, student(5), tid)
    sit.start(1)
    q0 = sit.bundle(1)[0]["question_id"]
    sit.sync([("question_viewed", {"question_id": q0}), ("window_focused", {})])  # client_ts +1s, +2s
    other = Sitting.__new__(Sitting)
    other.api, other.tok, other.instance, other.seq, other.sid = api, sit.tok, "inst-B", 0, sit.sid
    other.sync([("resumed", {"reason": "reload"})])
    sit.submit(1)
    run_grading(sit.sid)
    rep = api.call("GET", f"/sessions/{sit.sid}/report", token=sit.tok)[1]
    assert sum(s["time_ms"] for s in rep["by_subject"]) == 1000  # view ended at A's last event


def test_start_after_window_close_only_resumes(api, student, make_test):
    from app.models.tests import Test
    tid = make_test("jee")
    started, fresh = Sitting(api, student(2), tid), Sitting(api, student(3), tid)
    started.start(1)
    with get_session() as db:
        db.execute(update(Test).where(Test.id == tid).values(window_close=utcnow() - timedelta(minutes=1)))
        db.commit()
    assert started.start(1)["parts"][0]["state"] == "active"  # resume
    assert api.call("POST", f"/sessions/{fresh.sid}/parts/1/start", {}, fresh.tok)[0] == 409


def test_one_live_session_per_student_and_test(api, student, make_test):
    tid = make_test("jee")
    first, _ = open_session(api, student(5), tid)
    assert open_session(api, student(5), tid)[0] == first
    with get_session() as db:
        sess = db.get(ExamSession, first)
        db.add(ExamSession(test_id=sess.test_id, student_id=sess.student_id, institute_id=sess.institute_id))
        with pytest.raises(IntegrityError):
            db.flush()


def test_cet_replay_no_negative_and_two_mark_maths(api, teacher, student, make_test):
    tid = make_test("cet")
    sit = Sitting(api, student(5), tid)
    sit.start(1)
    q1 = keyed(tid, teacher, api, sit.bundle(1))
    sit.sync(answer_events(q1, "cwbc"))  # Physics x3 + Chemistry: 1 + 0 + blank + 1
    sit.submit(1)
    sit.start(2)
    q2 = keyed(tid, teacher, api, sit.bundle(2))
    sit.sync(answer_events(q2, "cc"))  # Mathematics, 2 marks each
    sit.submit(2)
    run_grading(sit.sid)
    rep = api.call("GET", f"/sessions/{sit.sid}/report", token=sit.tok)[1]
    assert (rep["total_marks"], rep["max_marks"]) == (6.0, 8.0)
    assert rep["negative_marking"] is False
    assert rep["strategy"]["marks_lost_to_negative"] is None and rep["strategy"]["marks_forgone_unattempted"] == 1.0
    by = {s["subject"]: s["marks"] for s in rep["by_subject"]}
    assert by["Mathematics"] == 4.0
    assert [p["ordinal"] for p in rep["by_part"]] == [1, 2]


def test_extra_time_expiry_and_reset(api, teacher, student, make_test):
    tid = make_test("jee")
    sit = Sitting(api, student(2), tid)
    before = sit.start(1)["parts"][0]["remaining_seconds"]
    assert 1190 <= before <= 1200
    assert api.call("POST", f"/teacher/sessions/{sit.sid}/extra-time", {"part_ordinal": 1, "seconds": 300}, student(2))[0] == 403
    assert api.call("POST", f"/teacher/sessions/{sit.sid}/extra-time", {"part_ordinal": 1, "seconds": 300}, teacher)[1] == {"ok": True}
    state = api.call("GET", f"/sessions/{sit.sid}/state", token=sit.tok)[1]
    assert state["parts"][0]["remaining_seconds"] >= before + 290
    with get_session() as db:
        assert db.execute(
            select(func.count()).select_from(Event).where(Event.session_id == sit.sid, Event.type == "extra_time_granted")
        ).scalar_one() == 1

    # clock runs out: any request auto-submits the part and queues grading
    with get_session() as db:
        db.execute(update(SessionPart).where(SessionPart.session_id == sit.sid).values(
            server_started_at=utcnow().replace(year=2020)))
        db.commit()
    state = api.call("GET", f"/sessions/{sit.sid}/state", token=sit.tok)[1]
    assert (state["state"], state["parts"][0]["state"]) == ("submitted", "submitted")
    with get_session() as db:
        assert any(j.payload["session_id"] == sit.sid for j in db.execute(select(Job)).scalars())
        assert db.execute(select(SessionPart.auto_submitted).where(SessionPart.session_id == sit.sid)).scalar_one()

    # reset voids the sitting; the next start is a fresh session
    assert api.call("POST", f"/teacher/sessions/{sit.sid}/reset", token=teacher)[1] == {"ok": True}
    assert api.call("GET", f"/sessions/{sit.sid}/state", token=sit.tok)[0] == 409
    new_sid, _ = open_session(api, sit.tok, tid)
    assert new_sid != sit.sid


def test_teacher_views_and_authoring(api, teacher, student):
    tests = api.call("GET", "/teacher/tests", token=teacher)[1]["tests"]
    weekly = next(t for t in tests if t["title"].endswith("Weekly Test 1"))
    res = api.call("GET", f"/teacher/tests/{weekly['id']}/results", token=teacher)[1]
    assert res["students"][0]["name"] == "Aarav Sharma" and res["students"][0]["rank"] == 1
    accs = [i["accuracy"] for i in res["items"]]
    assert accs == sorted(accs)
    sid = res["students"][0]["session_id"]
    assert api.call("GET", f"/teacher/sessions/{sid}/report", token=teacher)[1]["student_name"] == "Aarav Sharma"

    st = api.call("GET", "/teacher/students", token=teacher)[1]["students"]
    s1 = next(s for s in st if s["username"] == "student1")
    assert s1["tests_taken"] == 2 and s1["last_pct"] < s1["prev_pct"]
    assert api.call("GET", "/teacher/overview", token=teacher)[1]["attention"][0]["name"] == "Aarav Sharma"
    prog = api.call("GET", "/student/progress", token=student(1))[1]
    assert len(prog["tests"]) == 2 and prog["by_subject"][0]["sample_tests"] == 2 and "Based on 2 tests" in prog["note"]

    mon = api.call("GET", f"/teacher/tests/{weekly['id']}/monitor", token=teacher)[1]
    assert len(mon["sittings"]) == 5 and {s["state"] for s in mon["sittings"]} >= {"reported", "not_started"}

    # authoring: create, publish refused while empty, add, publish, assign
    pattern = next(p for p in api.call("GET", "/teacher/patterns", token=teacher)[1]["patterns"] if p["name"] == "MHT-CET PCM")
    batch = api.call("GET", "/teacher/batches", token=teacher)[1]["batches"][0]
    t = api.call("POST", "/teacher/tests", {"title": "Authored", "pattern_id": pattern["id"],
                                            "window_open": iso(-60), "window_close": iso(3600)}, teacher)[1]
    assert len(t["parts"]) == 2 and api.call("POST", f"/teacher/tests/{t['id']}/publish", token=teacher)[0] == 400
    q = {"subject": "Mathematics", "text": "2+2?", "answer_type": "mcq_single", "options": ["3", "4"], "correct_option": 1}
    for part, subject in ((1, "Physics"), (2, "Mathematics")):
        out = api.call("POST", f"/teacher/tests/{t['id']}/questions", {**q, "part_ordinal": part, "subject": subject}, teacher)
        assert out[0] == 200
    bad = api.call("POST", f"/teacher/tests/{t['id']}/questions", {**q, "part_ordinal": 1, "answer_type": "numeric"}, teacher)
    assert bad[0] == 400
    assert api.call("POST", f"/teacher/tests/{t['id']}/publish", token=teacher)[1]["state"] == "published"
    api.call("POST", f"/teacher/tests/{t['id']}/assign", {"batch_ids": [batch["id"]]}, teacher)
    listed = api.call("GET", "/student/tests", token=student(3))[1]["tests"]
    mine = next(x for x in listed if x["id"] == t["id"])
    assert mine["total_marks"] == 3.0 and mine["session"] is None
    p1, p2 = mine["parts"]
    assert (p1["lock_on_exit"], p1["question_count"], p2["question_count"]) == (True, 1, 1)
    assert p2["subjects"] == [{"name": "Mathematics", "marks_correct": 2, "marks_wrong": 0}]
    dup = {"name": "X", "roll_number": "9", "username": "student1", "password": secrets.token_urlsafe(9), "batch_id": batch["id"]}
    assert api.call("POST", "/teacher/students", dup, teacher) == (409, {"detail": "could not create student"})
    assert api.call("POST", "/teacher/students", {**dup, "password": secrets.token_urlsafe(3)[:5]}, teacher)[0] == 422
