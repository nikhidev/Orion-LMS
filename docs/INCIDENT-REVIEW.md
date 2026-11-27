# Local incident review

## Grading dependency outage

During the automated local drill, the Express test process pointed its grading client to a loopback port with no listener. The learner had completed the course lessons and had an available attempt. The request returned HTTP 503, and the subsequent course detail showed zero recorded attempts. After the grader endpoint was restored, the learner replayed the same request key and received a grade. Two simultaneous requests with that key returned the same attempt ID.

The failure was a grading service outage. Express requested a grade inside the learner-course transaction. Because the processing request failed, the transaction rolled back before any attempt was saved. The incident affected immediate grading availability. It consumed no attempt slots and created no duplicate attempt rows.

For recovery, check Express request IDs and FastAPI health, restore the processing service, and retry the pending request with its original request key. Keep the regression in `test/api.test.mjs` to verify both rollback and replay behavior.

## Certificate removal after a corrected grade

The integration test graded the required assignment at 80 percent and verified stable certificate issuance. The instructor then corrected the grade to 50 percent. The grade transaction recorded the new rubric, added an audit event and a notification, and removed the certificate. A subsequent issuance request returned HTTP 403. A certificate must be issued again only after the learner meets the current requirements.

The drill demonstrates behavior with synthetic records in the local environment. A hosted drill still needs deployed monitoring, operator timings, and a live recovery record.
