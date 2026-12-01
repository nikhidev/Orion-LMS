import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { z, ZodError } from "zod";
import { pool, one, rows, transaction } from "./db.mjs";
import { authRoutes, currentAccount } from "./auth.mjs";
import { staffRoutes } from "./staff.mjs";
import { processLearning } from "./python.mjs";
import { paymentRoutes, paymentWebhook } from "./payments.mjs";

const app = express();
const v = "/api/v1";
const uuid = z.uuid();
const route = handler => (req,res,next) => Promise.resolve().then(() => handler(req,res)).catch(next);
const fail = (status,message) => { throw Object.assign(new Error(message), { status }); };
const role = (req,...allowed) => { if (!allowed.includes(req.user.role)) fail(403,"This action requires a different role."); };
const enrollment = (db,user,course) => one(db,"SELECT * FROM enrollments WHERE learner_id=$1 AND course_id=$2",[user,course]);
const lessonList = (db,user,course) => rows(db,`SELECT l.id,l.title,l.body,l.video_url,t.title AS topic,
 p.completed_at IS NOT NULL AS completed FROM lessons l JOIN topics t ON l.topic_id=t.id
 LEFT JOIN progress p ON p.lesson_id=l.id AND p.learner_id=$1 WHERE t.course_id=$2 ORDER BY t.position,l.position`,[user,course]);

app.disable("x-powered-by");
app.use(helmet());
app.use(cookieParser());
app.use(express.json({ limit:"2mb",verify(req,_res,bytes) {
  if (req.originalUrl.split("?")[0] === v + "/sandbox/payments/webhook") {
    if (bytes.length>10240) fail(413,"Webhook payload exceeds 10 KiB.");
    req.rawBody=bytes;
  }
} }));
app.use((req,res,next) => {
  req.requestId = randomUUID();
  res.set("X-Request-Id",req.requestId);
  res.set("Cache-Control","no-store");
  const start = Date.now();
  res.on("finish", () => console.log(JSON.stringify({ requestId:req.requestId,method:req.method,path:req.path,status:res.statusCode,ms:Date.now()-start })));
  if (["POST","PATCH","PUT"].includes(req.method) && !req.is("application/json")) return next(Object.assign(new Error("Send JSON."),{status:415}));
  next();
});
app.get("/health", (_req,res) => res.json({status:"ok"}));
app.get("/ready", route(async (_req,res) => {
  await pool.query("SELECT 1 FROM schema_migrations WHERE version=1");
  res.json({status:"ready"});
}));
const loginWindows = new Map();
app.use([v + "/auth/login",v + "/auth/register"],(req,res,next) => {
  const now = Date.now();
  for (const [address,window] of loginWindows) {
    if (window.until <= now) loginWindows.delete(address);
  }
  const window = loginWindows.get(req.ip) ?? {count:0,until:now+60000};
  window.count += 1;
  loginWindows.set(req.ip,window);
  if (window.count > 20) return res.status(429).json({error:"Try again in one minute."});
  next();
});
authRoutes(app,route,fail);
paymentWebhook(app,{v,route,fail});
app.use(v,(req,_res,next) => currentAccount(req).then(account => {
  if (!account) fail(401,"Sign in to continue.");
  req.user = account;
  next();
}).catch(next));
app.get(v + "/me", (req,res) => res.json(req.user));
app.get(v + "/courses",route(async (req,res) => {
  const page = z.coerce.number().int().min(1).max(10000).parse(req.query.page ?? 1);
  res.json(await rows(pool,`SELECT id,title,summary,published,price_cents,deadline,
  EXISTS(SELECT 1 FROM enrollments e WHERE e.course_id=c.id AND e.learner_id=$1) AS enrolled
  FROM courses c WHERE published OR owner_id=$1 OR $2='admin' ORDER BY title,id LIMIT 30 OFFSET $3`,[req.user.id,req.user.role,(page-1)*30]));
}));

async function lockCourse(db, id) {
  const course = await one(db,"SELECT * FROM courses WHERE id=$1 AND published FOR SHARE",[id]);
  if (!course) fail(404,"Course unavailable.");
  return course;
}
async function learnerContext(req, db, courseId) {
  role(req,"learner");
  const course = await lockCourse(db,courseId);
  const enrolled = await one(db,"SELECT 1 FROM enrollments WHERE learner_id=$1 AND course_id=$2 FOR UPDATE",[req.user.id,courseId]);
  if (!enrolled) fail(403,"Enroll first.");
  return course;
}
function checkDeadline(deadline) {
  if (deadline && deadline <= new Date()) fail(409,"The deadline has passed.");
}
function courseId(req) { return uuid.parse(req.params.course); }
const base = v + "/courses/:course";
app.get(base,route(async (req,res) => {
  const id = courseId(req);
  const course = await one(pool,"SELECT id,title,summary,published,owner_id,deadline,price_cents FROM courses WHERE id=$1",[id]);
  if (!course || (!course.published && course.owner_id !== req.user.id && req.user.role !== "admin")) fail(404,"Course unavailable.");
  const enrolled = Boolean(await enrollment(pool,req.user.id,id));
  const lessons = await lessonList(pool,req.user.id,id);
  let unlocked = enrolled;
  for (const lesson of lessons) {
    if (!unlocked) { lesson.body = null; lesson.video_url = null; }
    else if (lesson.video_url === "orion:course-intro") lesson.video_url = v + "/courses/" + id + "/lessons/" + lesson.id + "/video";
    unlocked = unlocked && lesson.completed;
  }
  const assessment = unlocked ? await one(pool,"SELECT id,question,options,attempt_limit,version FROM assessment_versions WHERE course_id=$1 ORDER BY version DESC LIMIT 1",[id]) : null;
  const attempts = assessment ? await rows(pool,"SELECT id,passed,created_at FROM attempts WHERE learner_id=$1 AND assessment_id=$2 ORDER BY created_at,id",[req.user.id,assessment.id]) : [];
  const assignments = enrolled ? await rows(pool,`SELECT a.id,a.title,a.prompt,a.deadline,s.state,s.score,s.feedback
    FROM assignments a LEFT JOIN submissions s ON s.assignment_id=a.id AND s.learner_id=$2 WHERE a.course_id=$1 ORDER BY a.title`,[id,req.user.id]) : [];
  const certificate = enrolled ? await one(pool,"SELECT id,issued_at FROM certificates WHERE learner_id=$1 AND course_id=$2",[req.user.id,id]) : null;
  res.json({course,enrolled,lessons,assessment,attempts,assignments,certificate});
}));

app.get(base + "/lessons/:lesson/video",route(async(req,res)=>{
  const id = courseId(req);
  const lessonId = uuid.parse(req.params.lesson);
  if (!await enrollment(pool,req.user.id,id)) fail(403,"Enroll first.");
  const list = await lessonList(pool,req.user.id,id);
  const index = list.findIndex(item=>item.id === lessonId);
  if (index < 0 || list[index].video_url !== "orion:course-intro") fail(404,"Video unavailable.");
  if (list.slice(0,index).some(item=>!item.completed)) fail(403,"Complete the previous lessons first.");
  res.type("video/webm").sendFile(fileURLToPath(new URL("./media/course-intro.webm",import.meta.url)));
}));

app.get(base + "/assignments/:assignment/calendar",route(async(req,res)=>{
  const id = courseId(req);
  const assignmentId = uuid.parse(req.params.assignment);
  if (!await enrollment(pool,req.user.id,id)) fail(403,"Enroll first.");
  const item = await one(pool,"SELECT title,deadline FROM assignments WHERE id=$1 AND course_id=$2",[assignmentId,id]);
  if (!item?.deadline) fail(404,"No assignment deadline available.");
  const stamp = value => value.toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");
  // Keep the sandbox event label fixed and include the assignment ID as its UID.
  res.attachment("orion-assignment.ics").type("text/calendar").send([
    "BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Orion LMS//Assignment calendar//EN",
    "BEGIN:VEVENT","UID:"+assignmentId+"@orion.test","DTSTAMP:"+stamp(new Date()),
    "DTSTART:"+stamp(item.deadline),"SUMMARY:Orion LMS assignment due","END:VEVENT","END:VCALENDAR","",
  ].join("\r\n"));
}));

app.post(base + "/enroll",route(async (req,res) => {
  role(req,"learner");
  const id = courseId(req);
  await transaction(async db => {
    const course = await lockCourse(db,id);
    if (await enrollment(db,req.user.id,id)) return;
    checkDeadline(course.deadline);
    if (course.prerequisite_id && !await one(db,"SELECT 1 FROM certificates WHERE learner_id=$1 AND course_id=$2",[req.user.id,course.prerequisite_id])) fail(403,"Complete the prerequisite course first.");
    if (course.price_cents > 0 && !await one(db,"SELECT 1 FROM payments WHERE account_id=$1 AND course_id=$2 AND amount=$3",[req.user.id,id,course.price_cents])) fail(402,"Payment required.");
    await db.query("INSERT INTO enrollments(learner_id,course_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",[req.user.id,id]);
  });
  res.json({enrolled:true});
}));

app.post(base + "/lessons/:lesson/complete",route(async (req,res) => {
  const id = courseId(req);
  const lesson = uuid.parse(req.params.lesson);
  await transaction(async db => {
    await learnerContext(req,db,id);
    const list = await lessonList(db,req.user.id,id);
    const index = list.findIndex(item=>item.id === lesson);
    if (index < 0) fail(404,"Lesson unavailable.");
    if (list.slice(0,index).some(item=>!item.completed)) fail(403,"Complete the previous lessons first.");
    await db.query("INSERT INTO progress(learner_id,lesson_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",[req.user.id,lesson]);
  });
  res.json({completed:true});
}));

app.post(base + "/attempts",route(async (req,res) => {
  const id = courseId(req);
  const { assessmentId, answer, requestKey } = z.object({assessmentId:uuid,answer:z.number().int().nonnegative(),requestKey:uuid}).parse(req.body);
  const attempt = await transaction(async db => {
    const course = await learnerContext(req,db,id);
    const old = await one(db,`SELECT t.id,t.passed,t.answer FROM attempts t JOIN assessment_versions a ON a.id=t.assessment_id
      WHERE t.learner_id=$1 AND t.assessment_id=$2 AND t.request_key=$3 AND a.course_id=$4`,[req.user.id,assessmentId,requestKey,id]);
    if (old) {
      if (old.answer !== answer) fail(409,"Request key already used for another answer.");
      return {id:old.id,passed:old.passed};
    }
    checkDeadline(course.deadline);
    const lessons = await lessonList(db,req.user.id,id);
    if (lessons.length === 0 || lessons.some(item=>!item.completed)) fail(403,"Complete the lessons first.");
    const assessment = await one(db,"SELECT * FROM assessment_versions WHERE course_id=$1 ORDER BY version DESC LIMIT 1",[id]);
    if (!assessment || assessment.id !== assessmentId) fail(409,"Reload the current assessment.");
    if (answer >= assessment.options.length) fail(400,"Select a listed answer.");
    const { count } = await one(db,"SELECT count(*)::int AS count FROM attempts WHERE learner_id=$1 AND assessment_id=$2",[req.user.id,assessmentId]);
    if (count >= assessment.attempt_limit) fail(409,"Attempt limit reached.");
    const { passed } = await processLearning("/grade/mcq",{correct:assessment.correct_index,answer,options:assessment.options.length});
    return one(db,"INSERT INTO attempts(learner_id,assessment_id,request_key,answer,passed) VALUES ($1,$2,$3,$4,$5) RETURNING id,passed",[req.user.id,assessmentId,requestKey,answer,passed]);
  });
  res.json(attempt);
}));

app.post(base + "/assignments/:assignment/submit",route(async (req,res) => {
  const id = courseId(req);
  const assignment = uuid.parse(req.params.assignment);
  const { response,fileKey } = z.object({response:z.string().trim().min(1).max(10000),fileKey:uuid.optional()}).parse(req.body);
  const submission = await transaction(async db => {
    await learnerContext(req,db,id);
    const item = await one(db,"SELECT deadline FROM assignments WHERE id=$1 AND course_id=$2",[assignment,id]);
    if (!item) fail(404,"Assignment unavailable.");
    const old = await one(db,"SELECT id,state,response,file_key FROM submissions WHERE assignment_id=$1 AND learner_id=$2",[assignment,req.user.id]);
    if (old) {
      if (old.response !== response || old.file_key !== (fileKey ?? null)) fail(409,"A submission already exists.");
      return {id:old.id,state:old.state};
    }
    checkDeadline(item.deadline);
    if (fileKey && !await one(db,"SELECT 1 FROM objects WHERE id=$1 AND learner_id=$2",[fileKey,req.user.id])) fail(404,"File unavailable.");
    return one(db,"INSERT INTO submissions(assignment_id,learner_id,response,file_key) VALUES ($1,$2,$3,$4) RETURNING id,state",[assignment,req.user.id,response,fileKey]);
  });
  res.json(submission);
}));

app.post(base + "/certificate",route(async (req,res) => {
  const id = courseId(req);
  const certificate = await transaction(async db => {
    await learnerContext(req,db,id);
    const existing = await one(db,"SELECT id,issued_at FROM certificates WHERE learner_id=$1 AND course_id=$2",[req.user.id,id]);
    if (existing) return existing;
    const lessons = await lessonList(db,req.user.id,id);
    if (!lessons.length || lessons.some(item=>!item.completed)) fail(403,"Complete the lessons first.");
    if (!await one(db,"SELECT 1 FROM attempts t WHERE t.learner_id=$1 AND t.passed AND t.assessment_id=(SELECT id FROM assessment_versions WHERE course_id=$2 ORDER BY version DESC LIMIT 1)",[req.user.id,id])) fail(403,"Pass the current assessment first.");
    const pending = await one(db,`SELECT 1 FROM assignments a WHERE a.course_id=$2 AND NOT EXISTS
      (SELECT 1 FROM submissions s WHERE s.assignment_id=a.id AND s.learner_id=$1 AND s.state='graded' AND s.score>=60)`,[req.user.id,id]);
    if (pending) fail(403,"Pass all assignments first.");
    return one(db,"INSERT INTO certificates(learner_id,course_id) VALUES ($1,$2) RETURNING id,issued_at",[req.user.id,id]);
  });
  res.json(certificate);
}));

staffRoutes(app,{v,role,route,fail,uuid});
paymentRoutes(app,{v,role,route,fail});
app.use((_req,res) => res.status(404).json({error:"Endpoint unavailable."}));
app.use((error,req,res,_next) => {
  if (error instanceof ZodError) return res.status(400).json({error:"Invalid input.",fields:error.issues.map(issue=>issue.path.join(".")),requestId:req.requestId});
  const status = error.status ?? (error.code === "23505" ? 409 : 500);
  if (status >= 500) console.error(JSON.stringify({requestId:req.requestId,code:error.code ?? error.name}));
  res.status(status).json({error:status >= 500 ? "Service could not finish the request." : error.status ? error.message : "This record conflicts with an existing record.",requestId:req.requestId});
});
export { app };
if (process.env.NODE_ENV !== "test") {
  const server = app.listen(Number(process.env.API_PORT ?? 4000),process.env.API_HOST ?? "127.0.0.1");
  for (const signal of ["SIGINT","SIGTERM"]) process.once(signal,()=>server.close(()=>pool.end()));
}
