import { Queue, Worker } from "bullmq";
import { pool, rows, transaction } from "./db.mjs";

const connection = {host:process.env.REDIS_HOST ?? "127.0.0.1",port:Number(process.env.REDIS_PORT ?? 6379),maxRetriesPerRequest:null};
const queue = new Queue("orion-notifications",{connection});
const worker = new Worker("orion-notifications",async job=>{
  await transaction(async db=>{
    const [item] = await rows(db,`SELECT o.id,o.delivered_at,n.account_id,n.subject FROM outbox o
      JOIN notifications n ON n.id=o.notification_id WHERE o.id=$1 FOR UPDATE OF o`,[job.data.id]);
    if (!item || item.delivered_at) return;
    const sender = process.env.MAIL_SANDBOX_URL;
    if (sender) {
      const response = await fetch(sender,{
        method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":item.id},
        body:JSON.stringify({account:item.account_id,subject:item.subject}),signal:AbortSignal.timeout(3000),
      });
      if (!response.ok) throw new Error("Sandbox rejected delivery");
    }
    await db.query("UPDATE outbox SET delivered_at=now(),attempts=attempts+1,error=NULL WHERE id=$1",[item.id]);
  });
},{connection,concurrency:2});
worker.on("error",error=>console.error("Worker error",error.name));
queue.on("error",error=>console.error("Queue error",error.name));
worker.on("failed",async (job,error)=>{
  if (!job) return;
  try {
    await pool.query("UPDATE outbox SET error='Notification delivery failed',attempts=GREATEST(attempts,$2) WHERE id=$1 AND delivered_at IS NULL",[job.data.id,job.attemptsMade]);
    console.error(JSON.stringify({job:job.id,attempts:job.attemptsMade,error:error.name}));
  } catch (problem) { console.error("Could not record job failure",problem.name); }
});
let scheduling = false;
const timer = setInterval(async()=>{
  if (scheduling) return;
  scheduling = true;
  try {
    const pending = await rows(pool,"SELECT id FROM outbox WHERE delivered_at IS NULL AND attempts<5 ORDER BY id LIMIT 100");
    for (const item of pending) {
      await queue.add("deliver",{id:item.id},{jobId:item.id,attempts:5,backoff:{type:"exponential",delay:1000},removeOnComplete:true});
    }
  } catch (error) { console.error("Could not schedule notifications",error.name); }
  finally { scheduling=false; }
},2500);
for (const signal of ["SIGINT","SIGTERM"]) process.once(signal,async()=>{
  clearInterval(timer);
  await worker.close();
  await queue.close();
  await pool.end();
});
