import { createHmac, randomUUID } from "node:crypto";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { pool } from "../api/db.mjs";

process.env.NODE_ENV = "test";
const { app } = await import("../api/server.mjs");
const { hashPassword } = await import("../api/auth.mjs");
const password = "synthetic-test-password";
const suffix = randomUUID();
const v = "/api/v1";
const learners = [];
let course;
let assessor;

async function actor(role) {
  const email = role + "-" + suffix + "@orion.test";
  const result = await pool.query("INSERT INTO accounts(email,role,password_hash) VALUES($1,$2,$3) RETURNING id",[email,role,hashPassword(password)]);
  learners.push(result.rows[0].id);
  const agent = request.agent(app);
  await agent.post(v+"/auth/login").send({email,password}).expect(200);
  return {agent,id:result.rows[0].id,email};
}

after(async()=>{
  if (course) {
    await pool.query("DELETE FROM outbox WHERE notification_id IN (SELECT id FROM notifications WHERE account_id=ANY($1::uuid[]))",[learners]);
    await pool.query("DELETE FROM notifications WHERE account_id=ANY($1::uuid[])",[learners]);
    await pool.query("DELETE FROM certificates WHERE course_id=$1",[course]);
    await pool.query("DELETE FROM submissions WHERE assignment_id IN (SELECT id FROM assignments WHERE course_id=$1)",[course]);
    await pool.query("DELETE FROM assignments WHERE course_id=$1",[course]);
    await pool.query("DELETE FROM attempts WHERE assessment_id IN (SELECT id FROM assessment_versions WHERE course_id=$1)",[course]);
    await pool.query("DELETE FROM assessment_versions WHERE course_id=$1",[course]);
    await pool.query("DELETE FROM progress WHERE learner_id=ANY($1::uuid[])",[learners]);
    await pool.query("DELETE FROM lessons WHERE topic_id IN (SELECT id FROM topics WHERE course_id=$1)",[course]);
    await pool.query("DELETE FROM topics WHERE course_id=$1",[course]);
    await pool.query("DELETE FROM enrollments WHERE course_id=$1",[course]);
    await pool.query("DELETE FROM payments WHERE course_id=$1",[course]);
    await pool.query("DELETE FROM course_reviewers WHERE course_id=$1",[course]);
    await pool.query("DELETE FROM audit_events WHERE course_id=$1",[course]);
    await pool.query("DELETE FROM courses WHERE id=$1",[course]);
  }
  await pool.query("DELETE FROM objects WHERE learner_id=ANY($1::uuid[])",[learners]);
  await pool.query("DELETE FROM sessions WHERE account_id=ANY($1::uuid[])",[learners]);
  await pool.query("DELETE FROM accounts WHERE id=ANY($1::uuid[])",[learners]);
  await pool.end();
});

test("publish, learn, grade, and certify with staff and learner boundaries",async()=>{
  const instructor=(await actor("instructor")).agent;
  const learnerAccount=await actor("learner");
  const learner=learnerAccount.agent;
  const reviewer=await actor("assessor");
  assessor=reviewer.agent;
  const stranger=await request(app).get(v+"/courses").expect(401);
  assert.ok(stranger.headers["x-request-id"]);
  await learner.post(v+"/staff/courses").send({title:"Blocked",summary:"Test"}).expect(403);
  course=(await instructor.post(v+"/staff/courses").send({title:"Verification "+suffix,summary:"Synthetic integration test",priceCents:2500}).expect(201)).body.id;
  const base=v+"/courses/"+course;
  const staff=v+"/staff/courses/"+course;
  await learner.get(base).expect(404);
  await assessor.get(staff+"/submissions").expect(403);
  await instructor.post(staff+"/reviewers").send({email:reviewer.email}).expect(200);
  await assessor.get(staff+"/submissions").expect(200);
  await instructor.post(staff+"/publish").send({}).expect(409);
  const topic=(await instructor.post(staff+"/topics").send({title:"Workflow",position:1}).expect(201)).body.id;
  const first=(await instructor.post(staff+"/lessons").send({topicId:topic,title:"One",body:"Text one",position:1}).expect(201)).body.id;
  await instructor.post(staff+"/topics/"+topic+"/import").send({csvText:"wrong,columns\nTwo,Text two"}).expect(400);
  assert.equal((await instructor.post(staff+"/topics/"+topic+"/import").send({csvText:"title,body\nTwo,Text two"}).expect(201)).body.count,1);
  const second=(await instructor.get(staff).expect(200)).body.lessons.find(lesson=>lesson.position===2).id;
  const assessmentId=(await instructor.post(staff+"/assessments").send({question:"Choose the right answer",options:["Right","Wrong"],correctIndex:0,attemptLimit:2}).expect(201)).body.id;
  const assignment=(await instructor.post(staff+"/assignments").send({title:"Practice",prompt:"Write something",deadline:new Date(Date.now()+3600000).toISOString()}).expect(201)).body.id;
  await instructor.post(staff+"/publish").send({}).expect(200);
  assert.equal((await learner.get(base).expect(200)).body.lessons[0].body,null);
  await learner.get(base+"/assignments/"+assignment+"/calendar").expect(403);
  await learner.post(base+"/enroll").send({}).expect(402);
  const previousSandbox=process.env.ENABLE_SANDBOX_PAYMENT;
  const previousKey=process.env.SANDBOX_WEBHOOK_SECRET;
  const secret="synthetic-webhook-key-used-by-local-tests";
  try {
    process.env.ENABLE_SANDBOX_PAYMENT="true";
    process.env.SANDBOX_WEBHOOK_SECRET=secret;
    const payload=JSON.stringify({eventId:randomUUID(),courseId:course,accountId:learnerAccount.id,amount:2500});
    const timestamp=Math.floor(Date.now()/1000);
    const signature=timestamp+"."+createHmac("sha256",secret).update(timestamp+"."+payload).digest("hex");
    const send=header=>request(app).post(v+"/sandbox/payments/webhook").type("json").set("X-Orion-Signature",header).send(payload);
    await send(timestamp+"."+"0".repeat(64)).expect(401);
    const first=await send(signature).expect(200);
    assert.deepEqual((await send(signature).expect(200)).body,first.body);
  } finally {
    if (previousSandbox === undefined) delete process.env.ENABLE_SANDBOX_PAYMENT;
    else process.env.ENABLE_SANDBOX_PAYMENT=previousSandbox;
    if (previousKey === undefined) delete process.env.SANDBOX_WEBHOOK_SECRET;
    else process.env.SANDBOX_WEBHOOK_SECRET=previousKey;
  }
  await learner.post(base+"/enroll").send({}).expect(200);
  const calendar=await learner.get(base+"/assignments/"+assignment+"/calendar").expect(200);
  assert.match(calendar.text,/BEGIN:VEVENT/);
  await learner.post(base+"/lessons/"+second+"/complete").send({}).expect(403);
  await learner.post(base+"/lessons/"+first+"/complete").send({}).expect(200);
  await learner.post(base+"/lessons/"+second+"/complete").send({}).expect(200);
  const detail=(await learner.get(base).expect(200)).body;
  assert.deepEqual(detail.lessons.map(item=>item.completed),[true,true]);
  assert.equal(detail.assessment.correct_index,undefined);

  const answer={assessmentId,answer:1,requestKey:randomUUID()};
  const serviceUrl=process.env.ANALYTICS_URL;
  try {
    process.env.ANALYTICS_URL="http://127.0.0.1:1";
    await learner.post(base+"/attempts").send(answer).expect(503);
  } finally {
    if (serviceUrl === undefined) delete process.env.ANALYTICS_URL;
    else process.env.ANALYTICS_URL=serviceUrl;
  }
  assert.equal((await learner.get(base).expect(200)).body.attempts.length,0);
  const repeated=await Promise.all([
    learner.post(base+"/attempts").send(answer).expect(200),
    learner.post(base+"/attempts").send(answer).expect(200),
  ]);
  assert.equal(repeated[0].body.id,repeated[1].body.id);
  assert.equal(repeated[0].body.passed,false);
  const next=await Promise.all([1,2].map(()=>learner.post(base+"/attempts").send({assessmentId,answer:0,requestKey:randomUUID()})));
  assert.deepEqual(next.map(response=>response.status).sort(),[200,409]);

  await learner.post(base+"/certificate").send({}).expect(403);
  const fileKey=(await learner.post(v+"/files").send({name:"checklist.txt",contents:"VGVzdA=="}).expect(201)).body.id;
  await assessor.get(v+"/files/"+fileKey).expect(404);
  const submissionBody={response:"Review the lesson.",fileKey};
  const submission=(await learner.post(base+"/assignments/"+assignment+"/submit").send(submissionBody).expect(200)).body.id;
  await assessor.get(v+"/files/"+fileKey).expect(200);
  assert.equal((await learner.post(base+"/assignments/"+assignment+"/submit").send(submissionBody).expect(200)).body.id,submission);
  await learner.post(base+"/assignments/"+assignment+"/submit").send({response:"Changed"}).expect(409);
  const grade=staff+"/submissions/"+submission+"/grade";
  const rubric=[{criterion:"Coverage",awarded:8,maximum:10}];
  await learner.post(grade).send({rubric,feedback:"Good coverage."}).expect(403);
  assert.equal((await assessor.post(grade).send({rubric,feedback:"Good coverage."}).expect(200)).body.score,80);
  const cert=await learner.post(base+"/certificate").send({}).expect(200);
  assert.equal((await learner.post(base+"/certificate").send({}).expect(200)).body.id,cert.body.id);
  assert.equal((await learner.get(v+"/notifications").expect(200)).body.length,1);
  await instructor.post(grade).send({rubric:[{criterion:"Coverage",awarded:5,maximum:10}],feedback:"Needs revisions."}).expect(200);
  await learner.post(base+"/certificate").send({}).expect(403);
  await learner.post(v+"/auth/refresh").send({}).expect(200);
  await learner.post(v+"/auth/logout").send({}).expect(204);
  await learner.get(v+"/me").expect(401);
});
