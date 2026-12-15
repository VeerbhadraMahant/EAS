"""Tests run against a real Postgres database whose name must end in _test
(default: eas_test on localhost; override with DATABASE_URL). The schema is
rebuilt from the Alembic migrations at the start of the run, then the demo seed
is loaded; each test builds its own tests/sessions so tests do not interact."""

import asyncio
import json
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

BACKEND = Path(__file__).resolve().parent.parent
os.environ["DATABASE_URL"] = os.environ.get("DATABASE_URL", "postgresql+psycopg://eas:eas@localhost:5432/eas_test")
URL = make_url(os.environ["DATABASE_URL"])
if not URL.database.endswith("_test"):
    raise RuntimeError(f"refusing to run tests against non-test database {URL.database!r}")
sys.path[:0] = [str(BACKEND), str(BACKEND / "scripts")]

from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402

import seed_demo  # noqa: E402

DEMO_PASSWORD = seed_demo.PASSWORD
from app.db import get_session  # noqa: E402
from app.grading import grade_session  # noqa: E402
from app.main import app  # noqa: E402
from app.models.jobs import Job, JobState  # noqa: E402
from app.models.common import utcnow  # noqa: E402
from sqlalchemy import select  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def database():
    admin = create_engine(URL.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as c:
        if not c.execute(text("SELECT 1 FROM pg_database WHERE datname = :n"), {"n": URL.database}).first():
            c.execute(text(f'CREATE DATABASE "{URL.database}"'))
    engine = create_engine(URL)
    with engine.begin() as c:
        c.execute(text("DROP SCHEMA public CASCADE"))
        c.execute(text("CREATE SCHEMA public"))
    engine.dispose()
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "alembic"))
    command.upgrade(cfg, "head")
    seed_demo.main()


class Api:
    """Minimal in-process ASGI client (httpx is not a project dependency)."""

    def call(self, method, path, body=None, token=None, params=None):
        return asyncio.run(self._call(method, path, body, token, params or {}))

    async def _call(self, method, path, body, token, params):
        data = json.dumps(body, default=str).encode() if body is not None else b""
        headers = [(b"host", b"test"), (b"content-type", b"application/json")]
        if token:
            headers.append((b"authorization", f"Bearer {token}".encode()))
        query = "&".join(f"{k}={v}" for k, v in params.items()).encode()
        scope = {
            "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method, "path": path,
            "raw_path": path.encode(), "query_string": query, "headers": headers, "client": ("t", 1),
            "server": ("test", 80), "scheme": "http", "root_path": "",
        }
        sent = [{"type": "http.request", "body": data, "more_body": False}]

        async def receive():
            return sent.pop(0) if sent else {"type": "http.disconnect"}

        out = {"status": 0, "body": b""}

        async def send(msg):
            if msg["type"] == "http.response.start":
                out["status"] = msg["status"]
            elif msg["type"] == "http.response.body":
                out["body"] += msg.get("body", b"")

        await app(scope, receive, send)
        return out["status"], (json.loads(out["body"]) if out["body"] else None)

    def login(self, role, username, password=DEMO_PASSWORD):
        status, body = self.call("POST", "/auth/login", {"role": role, "username": username, "password": password})
        assert status == 200, body
        return body["token"]


@pytest.fixture(scope="session")
def api():
    return Api()


@pytest.fixture(scope="session")
def teacher(api):
    return api.login("teacher", "teacher@demo.in")


@pytest.fixture
def student(api):
    return lambda n: api.login("student", f"student{n}")


@pytest.fixture
def make_test():
    """make_test('jee'|'cet') -> id of a fresh published, assigned test with its own title."""
    from app.models.tenancy import Batch, Institute
    from app.models.tests import ExamPattern

    def make(kind: str) -> str:
        with get_session() as db:
            inst = db.execute(select(Institute).where(Institute.name == "Demo Institute")).scalar_one()
            batch = db.execute(select(Batch).where(Batch.institute_id == inst.id)).scalars().first()
            mcq = json.loads(seed_demo.QUESTIONS_FILE.read_text(encoding="utf-8"))["questions"]
            now = utcnow()
            window = (now - timedelta(days=1), now + timedelta(days=1))
            if kind == "jee":
                pattern = seed_demo.get_pattern(db, seed_demo.JEE_PATTERN)
                parts = [mcq + seed_demo.NUMERIC_QUESTIONS]
            else:
                pattern = seed_demo.get_pattern(db, seed_demo.CET_PATTERN)
                parts = [[q for q in mcq if q["subject"] != "Mathematics"], [q for q in mcq if q["subject"] == "Mathematics"]]
            test = seed_demo.build_test(
                db, inst, batch, pattern, f"{kind} {uuid.uuid4()}", seed_demo.TestState.published, window, parts
            )
            db.commit()
            return str(test.id)

    return make


def run_grading(session_id: str) -> None:
    """What the worker does for a pending grade_session job of this session."""
    with get_session() as db:
        job = next(
            j for j in db.execute(select(Job).where(Job.type == "grade_session", Job.state == JobState.pending)).scalars()
            if j.payload["session_id"] == session_id
        )
        grade_session(db, job)
        job.state = JobState.done
        db.commit()


def iso(offset_s: int = 0) -> str:
    return (datetime.now(timezone.utc) + timedelta(seconds=offset_s)).isoformat()
