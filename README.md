# Orion LMS

Orion LMS is a course-authoring, learning, and assessment platform. Instructors publish versioned assessments and grade assignments. Learners enroll, unlock lessons in order, complete a quiz, submit work, and earn certificates. Administrators can review cohort completion and at-risk indicators.

## Open the local demo

The Windows review instance uses [http://127.0.0.1:43880](http://127.0.0.1:43880). Its API is available at `/api/v1` on the same origin.

| Demo role | Email | Main workflow |
| --- | --- | --- |
| Learner | `learner@orion.test` | Enroll, complete lessons, take the quiz, submit work, and claim the certificate |
| Instructor | `instructor@orion.test` | Build and publish courses, delegate assessment, grade submissions |
| Course author | `author@orion.test` | Create draft courses, topics, lessons, assignments, and assessment versions |
| Assessor | `assessor@orion.test` | Review and grade submissions for assigned courses |
| Administrator | `admin@orion.test` | Review cohort analytics and manage course content |

For the preconfigured Windows demo, all synthetic accounts use `OrionLocalDemo2026!`. A manual or Docker installation uses the configured `DEMO_PASSWORD` instead. Demo accounts are for local review.

### Walk through a course

1. Sign in as the learner and open **Course Content Governance**. Enroll to unlock the first lesson. The sample video uses authorization on the media endpoint.
2. Complete both lessons, pass the knowledge check, and submit **Draft a review checklist**. The assignment has a calendar download and accepts an optional attachment.
3. Sign in as the instructor, open the same course, and enter a score of at least 60 plus feedback in **Submissions**.
4. Sign in as the learner, open the course, and choose **Issue certificate**. Return to the catalog to see the grade notification.
5. Sign in as the administrator to see the enrollment, completion, and certificate counts. An incomplete learner is marked at risk after at least seven days without progress.

### Set up on Windows

Install Node.js 20.20 or later, PostgreSQL 16 command-line tools, Python 3.12, and uv. Add their commands to PATH. The setup script creates a loopback-only PostgreSQL instance, generates local secrets, applies migrations, seeds the synthetic course, and installs dependencies. PostgreSQL data, package caches, and the virtual environment sit inside the D: project.

```powershell
Set-Location D:\Orion-LMS
.\scripts\setup-local.ps1
.\scripts\start-local.ps1
```

Use `.\scripts\stop-local.ps1` to stop the application services. Stop the dedicated database with `pg_ctl.exe stop -D .runtime/postgres -m fast`. For an existing PostgreSQL database, copy `.env.example` to `.env`, set the database URL and secrets, install npm and Python dependencies, and run `npm run migrate` and `npm run seed` before starting. The launch script expects Python dependencies in `.runtime/venv`.

### Run with Docker Compose

Set the environment values from `.env.example`. Use an alphanumeric password for `POSTGRES_PASSWORD`, because Compose inserts it into the database URL. From the project root:

```text
docker compose up --build -d
docker compose run --rm api node db/seed.mjs
docker compose ps
```

Compose includes Next.js, Express, FastAPI, PostgreSQL, Redis, and the BullMQ worker. The Windows launcher runs the learning workflow without the optional local Redis worker. In-app notifications come from PostgreSQL in both configurations.

## Verification and reference

The local review build passed TypeScript checks, the production build, one PostgreSQL-backed Supertest scenario, three pytest tests, and three Playwright tests. The automated checks exercised signed payment replay, draft CSV import, concurrent attempts, grading outage rollback, private files, regrades, and certificate eligibility. Browser checks covered the learner, instructor, and administrator portals. This run also restored a local PostgreSQL backup. The production npm and pinned Python dependency audits reported no known vulnerabilities.

The Windows verification script writes logs and screenshots to `output/evidence/`. Find the incident results in [the local incident review](docs/INCIDENT-REVIEW.md). For the analytics benchmark, run `.runtime\venv\Scripts\python.exe python/benchmark.py` from the project root. The local run measured a 0.79 ms median for the aggregation step across 1,000 synthetic learners and 20 runs.

```powershell
npm.cmd run typecheck
npm.cmd run test:api
.runtime\venv\Scripts\python.exe -m pytest -q python
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD/.runtime/playwright"
npm.cmd exec playwright install chromium
node --env-file=.env node_modules/@playwright/test/cli.js test
npm.cmd run build
```

Start the local services before running browser checks. The API suite requires an initialized development database and the processing service, and cleans up its synthetic records. See [architecture, ER diagram, service flow, deployment and incident drills](docs/ARCHITECTURE.md), [OpenAPI](docs/openapi.json), and the [Postman collection](docs/Orion-LMS.postman_collection.json). FastAPI also serves generated documentation locally at [port 43882](http://127.0.0.1:43882/docs).

## Assessment evidence

| # | Assessment | Evidence and remaining work |
| --- | --- | --- |
| 01 | Learner and author frontend | Next.js, React, TypeScript, Tailwind, TanStack Query, learner portal, staff tools and admin analytics. |
| 02 | Backend APIs | Express routes for courses, attempts, grades, assignments, files and certificates. |
| 03 | Learning data model | PostgreSQL migrations, constraints, transactional writes, and ER diagram. Restored a local database backup. |
| 04 | Learning authorization | Rotating JWT sessions, revocation, role boundaries, ownership, delegated assessors, enrollment and media checks. |
| 05 | Python grading and content utilities | FastAPI/Pydantic MCQ, rubric, CSV, attachment and certificate utilities. MCQ, rubric, and draft lesson CSV import are wired into Express. |
| 06 | FastAPI analytics | Live cohort and learner progress calculations with an explicit at-risk rule. |
| 07 | Progress and assessment engine | Sequential lessons, prerequisites, deadlines, immutable assessment versions, attempt limits, grading, and certificate checks. |
| 08 | EdTech integrations | Authenticated mock streaming, PostgreSQL-backed attachment storage, calendar download, sandbox checkout, a signed webhook, and optional email adapter. Hosted providers and delivery evidence remain. |
| 09 | Docker environment | Dockerfiles and Compose definition. Container execution remains to be verified on a Docker host. |
| 10 | Git and content governance | Versioned assessments, migration tracking, course audit history, and local Git history. Hosted review and branch protection remain. |
| 11 | CI/CD | Checks, security audit and image build workflow. GitHub run, staging and controlled release evidence remain. |
| 12 | Learning workflow tests | Local Supertest and pytest coverage, three Playwright browser checks, and database restore evidence. Expanded frontend and failure coverage remains. |
| 13 | API documentation | OpenAPI endpoint reference, FastAPI docs, and Postman examples. |
| 14 | Deployment | Compose edge configuration, HTTPS settings, private network, and backup scripts. Public DNS, cloud integrations, and hosted monitoring remain. |
| 15 | Incident simulation | Runbook and local incident review cover grading outage rollback, duplicate attempts, and removal after a regrade. Hosted incident evidence remains. |

The project is available for local review. GitHub publication and a live deployment require the designated repository and hosting destination.
