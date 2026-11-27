import { z } from "zod";
import { one, rows, pool, transaction } from "./db.mjs";
import { processLearning } from "./python.mjs";

const title = z.string().trim().min(1).max(160);
const copy = z.string().trim().min(1).max(20000);
const position = z.number().int().min(1).max(2000);
const date = z.iso.datetime().nullable().optional();
const cents = z.number().int().min(0).max(1000000);
async function audit(db, course, user, action, detail) {
  await db.query("INSERT INTO audit_events(course_id,actor_id,action,detail) VALUES ($1,$2,$3,$4)",[course,user,action,JSON.stringify(detail)]);
}
async function notify(db, account, subject, body) {
  const item = await one(db,"INSERT INTO notifications(account_id,subject,body) VALUES ($1,$2,$3) RETURNING id",[account,subject,body]);
  await db.query("INSERT INTO outbox(notification_id) VALUES ($1)",[item.id]);
}

export function staffRoutes(app,{v,role,route,fail,uuid}) {
  const staff = ["admin","instructor","author"];
  const grading = ["admin","instructor","assessor"];
  const base = v + "/staff/courses/:course";
  async function owner(req,db,id,allowed=staff) {
    role(req,...allowed);
    const course = await one(db,"SELECT * FROM courses WHERE id=$1 FOR UPDATE",[id]);
    if (!course) fail(404,"Course unavailable.");
    const delegated = req.user.role === "assessor" && await one(db,"SELECT 1 FROM course_reviewers WHERE course_id=$1 AND assessor_id=$2",[id,req.user.id]);
    if (course.owner_id !== req.user.id && req.user.role !== "admin" && !delegated) fail(403,"You do not manage this course.");
    return course;
  }

  app.post(v + "/staff/courses",route(async (req,res)=>{
    role(req,...staff);
    const input = z.object({title,summary:copy,priceCents:cents.default(0),deadline:date,prerequisiteId:uuid.optional()}).parse(req.body);
    const created = await transaction(async db=>{
      if (input.prerequisiteId && !await one(db,"SELECT 1 FROM courses WHERE id=$1 AND published",[input.prerequisiteId])) fail(400,"Choose a published prerequisite.");
      const course = await one(db,"INSERT INTO courses(owner_id,title,summary,price_cents,deadline,prerequisite_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",[req.user.id,input.title,input.summary,input.priceCents,input.deadline,input.prerequisiteId]);
      await audit(db,course.id,req.user.id,"course.created",input);
      return course;
    });
    res.status(201).json(created);
  }));

  app.get(base,route(async (req,res)=>{
    const id = uuid.parse(req.params.course);
    res.json(await transaction(async db=>{
      const course = await owner(req,db,id,[...staff,"assessor"]);
      const topics = await rows(db,"SELECT id,title,position FROM topics WHERE course_id=$1 ORDER BY position",[id]);
      const lessons = await rows(db,"SELECT l.* FROM lessons l JOIN topics t ON t.id=l.topic_id WHERE t.course_id=$1 ORDER BY t.position,l.position",[id]);
      const assessments = await rows(db,"SELECT id,version,question,attempt_limit FROM assessment_versions WHERE course_id=$1 ORDER BY version DESC",[id]);
      const assignments = await rows(db,"SELECT * FROM assignments WHERE course_id=$1 ORDER BY title",[id]);
      const history = await rows(db,"SELECT action,created_at FROM audit_events WHERE course_id=$1 ORDER BY id DESC LIMIT 30",[id]);
      return {course,topics,lessons,assessments,assignments,history};
    }));
  }));

  const definitions = {
    topics: {
      schema:z.object({title,position}), sql:"INSERT INTO topics(course_id,title,position) VALUES ($1,$2,$3) RETURNING id",
      values:(id,item)=>[id,item.title,item.position],
    },
    assessments: {
      schema:z.object({question:title,options:z.array(title).min(2).max(10),correctIndex:z.number().int().nonnegative(),attemptLimit:z.number().int().min(1).max(20)})
        .refine(item=>item.correctIndex < item.options.length),
      sql:`INSERT INTO assessment_versions(course_id,version,question,options,correct_index,attempt_limit)
        VALUES ($1,(SELECT COALESCE(max(version),0)+1 FROM assessment_versions WHERE course_id=$1),$2,$3,$4,$5) RETURNING id,version`,
      values:(id,item)=>[id,item.question,JSON.stringify(item.options),item.correctIndex,item.attemptLimit],
    },
    assignments: {
      schema:z.object({title,prompt:copy,deadline:date}), sql:"INSERT INTO assignments(course_id,title,prompt,deadline) VALUES ($1,$2,$3,$4) RETURNING id",
      values:(id,item)=>[id,item.title,item.prompt,item.deadline],
    }
  };
  for (const [name,definition] of Object.entries(definitions)) {
    app.post(base + "/" + name,route(async (req,res)=>{
      const id = uuid.parse(req.params.course);
      const input = definition.schema.parse(req.body);
      const created = await transaction(async db=>{
        const course = await owner(req,db,id);
        if (course.published && name !== "assessments") fail(409,"Published course structure is frozen.");
        const record = await one(db,definition.sql,definition.values(id,input));
        await audit(db,id,req.user.id,name + ".created",record);
        return record;
      });
      res.status(201).json(created);
    }));
  }

  app.post(base + "/lessons",route(async (req,res)=>{
    const id = uuid.parse(req.params.course);
    const input = z.object({topicId:uuid,title,body:copy,position,videoUrl:z.string().url().max(1000).startsWith("https://").optional()}).parse(req.body);
    const lesson = await transaction(async db=>{
      const course = await owner(req,db,id);
      if (course.published) fail(409,"Published course structure is frozen.");
      if (!await one(db,"SELECT 1 FROM topics WHERE id=$1 AND course_id=$2",[input.topicId,id])) fail(404,"Topic unavailable.");
      const item = await one(db,"INSERT INTO lessons(topic_id,title,body,position,video_url) VALUES ($1,$2,$3,$4,$5) RETURNING id",[input.topicId,input.title,input.body,input.position,input.videoUrl]);
      await audit(db,id,req.user.id,"lesson.created",item);
      return item;
    });
    res.status(201).json(lesson);
  }));

  app.post(base + "/topics/:topic/import",route(async(req,res)=>{
    const id=uuid.parse(req.params.course);
    const topic=uuid.parse(req.params.topic);
    const { csvText }=z.object({csvText:z.string().min(1).max(100000)}).parse(req.body);
    const count=await transaction(async db=>{
      const course=await owner(req,db,id);
      if (course.published) fail(409,"Published course structure is frozen.");
      if (!await one(db,"SELECT 1 FROM topics WHERE id=$1 AND course_id=$2",[topic,id])) fail(404,"Topic unavailable.");
      const imported=await processLearning("/content/import",{csv_text:csvText},{invalidInput:"Use the title,body CSV headers and valid lesson values."});
      const {position}=await one(db,"SELECT COALESCE(max(position),0)::int AS position FROM lessons WHERE topic_id=$1",[topic]);
      if (position+imported.lessons.length>2000) fail(409,"Topic lesson limit reached.");
      if (imported.lessons.length) {
        await db.query(`INSERT INTO lessons(topic_id,title,body,position)
          SELECT $1,entry->>'title',entry->>'body',$2+item
          FROM jsonb_array_elements($3::jsonb) WITH ORDINALITY AS data(entry,item)`,
          [topic,position,JSON.stringify(imported.lessons)]);
      }
      await audit(db,id,req.user.id,"lessons.imported",{topic,count:imported.lessons.length});
      return imported.lessons.length;
    });
    res.status(201).json({count});
  }));

  app.post(base + "/publish",route(async (req,res)=>{
    const id = uuid.parse(req.params.course);
    await transaction(async db=>{
      const course = await owner(req,db,id,["admin","instructor"]);
      if (course.published) return;
      if (!await one(db,"SELECT 1 FROM lessons l JOIN topics t ON t.id=l.topic_id WHERE t.course_id=$1",[id])) fail(409,"Add a lesson before publishing.");
      if (!await one(db,"SELECT 1 FROM assessment_versions WHERE course_id=$1",[id])) fail(409,"Add an assessment before publishing.");
      await db.query("UPDATE courses SET published=true WHERE id=$1",[id]);
      await audit(db,id,req.user.id,"course.published",{});
    });
    res.json({published:true});
  }));

  app.post(base + "/reviewers",route(async(req,res)=>{
    const id = uuid.parse(req.params.course);
    const { email } = z.object({email:z.email().max(254)}).parse(req.body);
    await transaction(async db=>{
      await owner(req,db,id,["instructor","admin"]);
      const assessor = await one(db,"SELECT id FROM accounts WHERE email=$1 AND role='assessor'",[email.toLowerCase()]);
      if (!assessor) fail(404,"Assessor unavailable.");
      const added = await db.query("INSERT INTO course_reviewers(course_id,assessor_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[id,assessor.id]);
      if (added.rowCount) await audit(db,id,req.user.id,"reviewer.assigned",{assessorId:assessor.id});
    });
    res.json({assigned:true});
  }));

  app.get(base + "/submissions",route(async (req,res)=>{
    const id = uuid.parse(req.params.course);
    const result = await transaction(async db=>{
      await owner(req,db,id,grading);
      return rows(db,`SELECT s.id,a.title,s.response,s.file_key,s.state,s.score,s.feedback FROM submissions s
        JOIN assignments a ON a.id=s.assignment_id WHERE a.course_id=$1 ORDER BY s.id LIMIT 100`,[id]);
    });
    res.json(result);
  }));

  app.post(base + "/submissions/:submission/grade",route(async (req,res)=>{
    const id = uuid.parse(req.params.course);
    const submissionId = uuid.parse(req.params.submission);
    const rubric = z.array(z.object({criterion:title,awarded:z.number().int().min(0).max(100),maximum:z.number().int().min(1).max(100)}).refine(item=>item.awarded<=item.maximum)).min(1).max(20);
    const input = z.object({rubric,feedback:copy}).parse(req.body);
    let score;
    await transaction(async db=>{
      await owner(req,db,id,grading);
      const record = await one(db,"SELECT s.* FROM submissions s JOIN assignments a ON a.id=s.assignment_id WHERE s.id=$1 AND a.course_id=$2",[submissionId,id]);
      if (!record) fail(404,"Submission unavailable.");
      ({ score } = await processLearning("/grade/rubric",input.rubric));
      if (record.state === "graded" && record.feedback === input.feedback && JSON.stringify(record.rubric?.map(item=>[item.criterion,item.awarded,item.maximum])) === JSON.stringify(input.rubric.map(item=>[item.criterion,item.awarded,item.maximum]))) return;
      await db.query("UPDATE submissions SET state='graded',rubric=$1,score=$2,feedback=$3 WHERE id=$4",[JSON.stringify(input.rubric),score,input.feedback,submissionId]);
      if (score<60) await db.query("DELETE FROM certificates WHERE learner_id=$1 AND course_id=$2",[record.learner_id,id]);
      await audit(db,id,req.user.id,record.state === "graded" ? "submission.regraded" : "submission.graded",{submissionId,previousScore:record.score,score});
      await notify(db,record.learner_id,"Assignment graded", "Your score is " + score + "%.");
    });
    res.json({state:"graded",score});
  }));

  app.get(v + "/notifications",route(async (req,res)=>{
    res.json(await rows(pool,"SELECT id,subject,body,read_at,created_at FROM notifications WHERE account_id=$1 ORDER BY created_at DESC LIMIT 50",[req.user.id]));
  }));
  app.post(v + "/notifications/:id/read",route(async (req,res)=>{
    const updated = await one(pool,"UPDATE notifications SET read_at=COALESCE(read_at,now()) WHERE id=$1 AND account_id=$2 RETURNING id",[uuid.parse(req.params.id),req.user.id]);
    if (!updated) fail(404,"Notification unavailable.");
    res.json(updated);
  }));
  app.post(v + "/files",route(async (req,res)=>{
    role(req,"learner");
    const input = z.object({name:title,contents:z.base64().max(1398104)}).parse(req.body);
    const contents = Buffer.from(input.contents,"base64");
    if (!contents.length || contents.length>1048576) fail(400,"File must be between 1 byte and 1 MiB.");
    const item = await one(pool,"INSERT INTO objects(learner_id,name,media_type,contents) VALUES ($1,$2,'application/octet-stream',$3) RETURNING id",[req.user.id,input.name,contents]);
    res.status(201).json(item);
  }));
  app.get(v + "/files/:id",route(async (req,res)=>{
    const item = await one(pool,`SELECT id,contents FROM objects o WHERE o.id=$1 AND (o.learner_id=$2 OR EXISTS
       (SELECT 1 FROM submissions s JOIN assignments a ON a.id=s.assignment_id JOIN courses c ON c.id=a.course_id
       WHERE s.file_key=o.id AND (c.owner_id=$2 OR $3='admin' OR EXISTS
       (SELECT 1 FROM course_reviewers cr WHERE cr.course_id=c.id AND cr.assessor_id=$2)) AND $3 IN ('instructor','assessor','admin')))`,[uuid.parse(req.params.id),req.user.id,req.user.role]);
    if (!item) fail(404,"File unavailable.");
    res.attachment(item.id + ".bin").send(item.contents);
  }));

  app.get(v + "/admin/report",route(async(req,res)=>{
    role(req,"admin");
    const learners = await rows(pool,`SELECT e.course_id,e.learner_id,
      (SELECT count(*)::int FROM lessons l JOIN topics t ON t.id=l.topic_id WHERE t.course_id=e.course_id) AS total,
      (SELECT count(*)::int FROM progress p JOIN lessons l ON l.id=p.lesson_id JOIN topics t ON t.id=l.topic_id
         WHERE t.course_id=e.course_id AND p.learner_id=e.learner_id) AS completed,
      EXISTS(SELECT 1 FROM certificates c WHERE c.course_id=e.course_id AND c.learner_id=e.learner_id) AS certified,
      GREATEST(0,EXTRACT(DAY FROM (now()-COALESCE(
        (SELECT max(p.completed_at) FROM progress p JOIN lessons l ON l.id=p.lesson_id JOIN topics t ON t.id=l.topic_id
        WHERE t.course_id=e.course_id AND p.learner_id=e.learner_id),e.enrolled_at))))::int AS inactive_days
      FROM enrollments e ORDER BY e.course_id,e.learner_id LIMIT 1000`);
    let response;
    try {
      response = await fetch((process.env.ANALYTICS_URL ?? "http://127.0.0.1:8000") + "/analytics",{
        method:"POST",headers:{"Content-Type":"application/json","X-Service-Key":process.env.SERVICE_KEY ?? ""},
        body:JSON.stringify({learners}),signal:AbortSignal.timeout(2500)});
    } catch { fail(503,"Analytics service unavailable."); }
    if (!response.ok) fail(503,"Analytics service unavailable.");
    res.json(await response.json());
  }));
}
