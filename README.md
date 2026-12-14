# EAS — Examination & Analytics Platform

A browser-based examination and analytics platform for coaching institutes.
Institutes upload their own papers and answer keys; students sit the paper in
Chrome from anywhere. The system produces a per-test report and a longitudinal
profile that sharpens as a student takes more tests.

Launch patterns: **JEE Main Paper 1** (single timed part) and **MHT-CET PCM**
(two independently timed parts with a hard lock between them). Nothing about
either pattern is hardcoded — marking scheme, section rules, and
marks-per-question are data.

Sold B2B: the institute is the buyer, the student is the user.

## Architecture

| Layer | Choice |
|---|---|
| Backend | Python 3.12 / FastAPI |
| Worker | Separate process — reports, PDF generation, ingestion parsing |
| Frontend | React + Vite SPA, Dexie over IndexedDB (local-first) |
| Database | One PostgreSQL instance: relational data, append-only event log, pgvector embeddings, job table |
| Storage | Cloudflare R2 + CDN for paper bundles |

Design principles: local-first persistence (the browser is the source of truth
for an in-progress sitting), a server-authoritative per-part clock, full part
preloaded before its clock starts, raw events with nothing derived at write
time, refresh-safe at all times, and tenant scoping on every table.

Deliberately not used: Redis, Kafka, Celery, a separate vector database,
microservices.

## Layout

```
backend/    FastAPI app + worker (shared codebase, separate entrypoints)
  app/        API, models, core, grading
  alembic/    migrations
  scripts/    seed scripts
frontend/   React + Vite + Dexie SPA
docker-compose.yml   local Postgres (pgvector/pgvector:pg16) on :5432
```

## Quickstart (local dev)

Requires [Docker Desktop](https://www.docker.com/products/docker-desktop/),
[uv](https://docs.astral.sh/uv/), and Node.js 20+. uv manages the Python 3.12
interpreter itself. Run each long-lived command in its own terminal.

1. Postgres (pgvector), from the repo root. It listens on host port 5432; if
   that port is taken, change the left side of `"5432:5432"` in
   `docker-compose.yml` and use the same port in the URL below.

   ```sh
   docker compose up -d
   ```

2. Point the backend at it. The default (`postgresql+psycopg://eas:eas@localhost:5432/eas`)
   matches the compose file; set `DATABASE_URL` only for another host or port.

   ```sh
   # bash / zsh
   export DATABASE_URL=postgresql+psycopg://eas:eas@localhost:5432/eas
   # PowerShell
   $env:DATABASE_URL = "postgresql+psycopg://eas:eas@localhost:5432/eas"
   ```

3. Migrate and seed (idempotent; creates the institute, teacher, 5 students, JEE and CET demo tests, two graded past tests for student1):

   ```sh
   cd backend
   uv sync
   uv run alembic upgrade head
   uv run python scripts/seed_demo.py
   ```

4. API (http://localhost:8000/health):

   ```sh
   cd backend && uv run uvicorn app.main:app --port 8000
   ```

5. Worker (grades submitted sittings, auto-submits expired parts, retries failed jobs). Grading starts about 45 seconds after the last part is submitted:

   ```sh
   cd backend && uv run python -m app.worker
   ```

6. Frontend (http://localhost:5173; Vite proxies `/api` to port 8000):

   ```sh
   cd frontend && npm install && npm run dev
   ```

Demo logins (password for all: `demo1234`):

| Role | Username | Notes |
|---|---|---|
| Teacher | `teacher@demo.in` | pick "Teacher" on the sign-in screen |
| Student | `student1` | Aarav Sharma, has two graded past tests |
| Student | `student2` ... `student5` | fresh, no history |

Checks:

```sh
cd backend && uv run pytest              # needs Postgres; uses database "eas_test" (created on demand)
cd frontend && npm run build && npm run lint
cd frontend && node --experimental-strip-types src/student/exam/logic.check.ts
```

To reset demo data: `docker compose exec postgres psql -U eas -d eas -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"`, then repeat step 3.

## Status

Teacher console (tests, editor, live monitor, results, students, reports) and
student app (home, lobby, local-first player, report, review, progress) run
against the FastAPI backend per `docs/api-contract.md`. No real ingestion
pipeline yet; R2 is not wired.
