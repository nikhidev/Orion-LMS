# Architecture and operations

## Request flow

```mermaid
flowchart LR
  Browser -->|Same-origin HTTPS| Next
  Next -->|API rewrite| Express
  Express -->|Transactions| PostgreSQL
  Express -->|Internal authenticated request| FastAPI
  Worker --> PostgreSQL
  Worker --> Redis
  Worker -->|Optional sandbox delivery| Mail
```

Express owns all learning and identity records. FastAPI accepts bounded data and returns deterministic results. The BullMQ worker observes the PostgreSQL outbox and uses Redis for retry scheduling. A failed grading call rolls back the business write. The learner-course enrollment row serializes attempts, submissions, lesson completions, and certificate issuance. Staff writes take an exclusive course lock to serialize publication, new versions, and grade corrections against learner writes.

## Data model

```mermaid
erDiagram
  ACCOUNT ||--o{ SESSION : holds
  ACCOUNT ||--o{ COURSE : owns
  ACCOUNT ||--o{ ENROLLMENT : joins
  COURSE ||--o{ ENROLLMENT : accepts
  COURSE ||--o{ TOPIC : contains
  TOPIC ||--o{ LESSON : contains
  LESSON ||--o{ PROGRESS : records
  COURSE ||--o{ ASSESSMENT_VERSION : publishes
  ASSESSMENT_VERSION ||--o{ ATTEMPT : grades
  COURSE ||--o{ ASSIGNMENT : contains
  ASSIGNMENT ||--o{ SUBMISSION : receives
  COURSE ||--o{ CERTIFICATE : awards
  COURSE ||--o{ AUDIT_EVENT : records
  ACCOUNT ||--o{ NOTIFICATION : receives
  NOTIFICATION ||--|| OUTBOX : queues
```

## Deployment

1. Provision an authorized VM with Docker Compose and point your DNS hostname at it.
2. Create a deployment environment file using the example. Set `COOKIE_SECURE=true`, `ENABLE_SANDBOX_PAYMENT=false`, and an authorized `ORION_DOMAIN`. Do not seed demo accounts in production.
3. Run `docker compose -f compose.yaml -f deploy/compose.edge.yaml up -d --build`. The edge listener terminates HTTPS. Database and Redis ports stay within the Compose network.
4. Check `/edge-health` externally and run `docker compose ps` to check API and processing health. Route structured logs and container health to your monitoring provider.
5. Save a backup to an encrypted storage location using `bash deploy/backup.sh /secure/orion.dump`. Use `bash deploy/restore-check.sh /secure/orion.dump` to check restoration to a temporary database.
6. Record the live URL, HTTPS and backup evidence, CI run, and release commit for the submission.

This repository can be deployed using the configuration above. No hosted environment or public DNS has been provisioned.

## Incident drills

| Signal | Data to inspect | Recovery and regression |
| --- | --- | --- |
| Wrong assignment score | Compare stored rubric, current feedback, and grade audit event. | Regrade as the course owner. Verify a score below 60 removes an existing certificate. |
| Duplicate attempt | Compare assessment version, learner ID, request key, and stored answer. | Confirm one stored record per request key. The API regression test submits simultaneous duplicate requests. |
| Progress mismatch | Compare ordered topics and lessons against the learner's progress records. | Verify the staff publish history and restore a valid snapshot if records are lost. The API test verifies sequential lesson completion. |
| Unavailable lesson video | Check learner eligibility, the stored HTTPS source, and the provider response. | Correct the provider configuration. Verify an ineligible account receives no media URL. |
| Ineligible certificate | Compare latest assessment pass, lesson completion, and assignment grades. | Audit grading changes and correct the course record. Test both issuance and removal after a failed regrade. |

Inspect outbox records after a notification delivery failure. When the provider is healthy, run docker compose exec worker node api/retry-notification.mjs <outbox-id> to requeue the failed job. Delivery reuses the original idempotency key.
