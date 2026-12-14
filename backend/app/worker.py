"""Worker entrypoint: polls the `job` table with SELECT ... FOR UPDATE SKIP LOCKED
and, every poll, auto-submits sessions whose active part ran past its deadline
(so a closed browser still gets graded). A failing job is retried with backoff up
to MAX_ATTEMPTS; a job stuck in 'running' is reclaimed after STUCK_AFTER.
"""

import time
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from app import sitting
from app.db import get_session
from app.grading import grade_session
from app.models.jobs import Job, JobState
from app.models.sessions import ExamSession, SessionPart, SessionPartState

POLL_INTERVAL_SECONDS = 2
MAX_ATTEMPTS = 3
STUCK_AFTER = timedelta(minutes=10)

HANDLERS: dict = {"grade_session": grade_session}


def now() -> datetime:
    return datetime.now(timezone.utc)


def sweep_expired() -> int:
    """Settle every live session that has an active part past its deadline. Returns sessions settled."""
    with get_session() as db:
        rows = db.execute(
            select(SessionPart, ExamSession.id)
            .join(ExamSession, SessionPart.session_id == ExamSession.id)
            .where(SessionPart.state == SessionPartState.active, ExamSession.state.in_(sitting.LIVE))
        ).all()
        due = {sid for sp, sid in rows if sp.server_started_at and sitting.deadline(sp) <= now()}
        for sid in due:
            session = db.execute(select(ExamSession).where(ExamSession.id == sid).with_for_update()).scalar_one()
            sitting.settle(db, session)
            db.commit()
        return len(due)


def reclaim_stuck() -> None:
    with get_session() as db:
        for job in db.execute(
            select(Job).where(Job.state == JobState.running, Job.locked_at < now() - STUCK_AFTER)
        ).scalars():
            job.state = JobState.pending if job.attempts < MAX_ATTEMPTS else JobState.failed
            job.last_error = "reclaimed after being stuck in running"
            job.run_after = now()
        db.commit()


def claim_job() -> Job | None:
    with get_session() as db:
        stmt = (
            select(Job)
            .where(Job.state == JobState.pending, Job.run_after <= now())
            .order_by(Job.run_after)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        job = db.execute(stmt).scalar_one_or_none()
        if job is None:
            return None
        job.state = JobState.running
        job.attempts += 1
        job.locked_at = now()
        db.commit()
        db.refresh(job)
        return job


def run_once() -> bool:
    """One poll: sweep, reclaim, then run at most one job. True if a job ran."""
    sweep_expired()
    reclaim_stuck()
    job = claim_job()
    if job is None:
        return False
    handler = HANDLERS.get(job.type)
    with get_session() as db:
        try:
            if handler is None:
                raise LookupError(f"no handler registered for job type {job.type!r}")
            handler(db, db.get(Job, job.id))
            db.get(Job, job.id).state = JobState.done
            db.commit()
        except Exception as e:  # noqa: BLE001 - any handler failure is retried, then parked as failed
            db.rollback()
            j = db.get(Job, job.id)
            j.last_error = repr(e)[:1000]
            if handler is None or j.attempts >= MAX_ATTEMPTS:
                j.state = JobState.failed
            else:
                j.state = JobState.pending
                j.run_after = now() + timedelta(seconds=5 * 2**j.attempts)
            db.commit()
    return True


def run_forever() -> None:
    while True:
        if not run_once():
            time.sleep(POLL_INTERVAL_SECONDS)


if __name__ == "__main__":
    run_forever()
