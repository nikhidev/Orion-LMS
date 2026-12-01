import { hashPassword } from "../api/auth.mjs";
import { one, pool, transaction } from "../api/db.mjs";

const roles = ["learner","instructor","author","assessor","admin"];
const passwords = process.env.ACCOUNT_PASSWORDS
  ? JSON.parse(process.env.ACCOUNT_PASSWORDS)
  : Object.fromEntries(roles.map(role => [role,process.env.DEMO_PASSWORD]));
const minimumLength = process.env.PUBLIC_SIGNUP === "true" ? 16 : 10;
if (roles.some(role => typeof passwords[role] !== "string" || passwords[role].length < minimumLength || passwords[role].length > 128)) {
  throw new Error("Supply a valid password for each assigned account.");
}
if (process.env.PUBLIC_SIGNUP === "true" && new Set(roles.map(role=>passwords[role])).size!==roles.length) {
  throw new Error("Public deployments require different passwords for assigned accounts.");
}
try {
  await transaction(async db => {
    for (const role of roles) {
      await db.query("INSERT INTO accounts(email,password_hash,role) VALUES ($1,$2,$3) ON CONFLICT(email) DO NOTHING", [role + "@orion.test",hashPassword(passwords[role]),role]);
    }
    const owner = await one(db, "SELECT id FROM accounts WHERE email='instructor@orion.test'");
    const course = await one(db, "INSERT INTO courses(id,owner_id,title,summary,published) VALUES ('7d1fe205-15a2-4ecf-87ab-667ef3d990ac',$1,'Course Content Governance','Learn a workflow for reviewing course changes.',true) ON CONFLICT DO NOTHING RETURNING id", [owner.id]);
    if (!course) return;
    const topic = await one(db, "INSERT INTO topics(course_id,title,position) VALUES ($1,'Publishing fundamentals',1) RETURNING id", [course.id]);
    await db.query("INSERT INTO lessons(topic_id,title,body,position,video_url) VALUES ($1,'Define the owner','Every course needs an owner who can approve content changes.',1,'orion:course-intro'),($1,'Review before publishing','Record who reviewed the lesson and when it was published.',2,NULL)", [topic.id]);
    await db.query("INSERT INTO assessment_versions(course_id,version,question,options,correct_index,attempt_limit) VALUES ($1,1,'Who approves course content changes?',$2,0,2)", [course.id,JSON.stringify(["Course owner","Site visitor"])]);
    await db.query("INSERT INTO assignments(course_id,title,prompt,deadline) VALUES ($1,'Draft a review checklist','Describe how you would review a lesson before publishing.',now()+interval '30 days')", [course.id]);
  });
} finally { await pool.end(); }
