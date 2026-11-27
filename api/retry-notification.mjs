import { Queue } from "bullmq";
import { z } from "zod";
import { one, pool } from "./db.mjs";

const id = z.uuid().parse(process.argv[2]);
const queue = new Queue("orion-notifications",{connection:{
  host:process.env.REDIS_HOST ?? "127.0.0.1",
  port:Number(process.env.REDIS_PORT ?? 6379),
  maxRetriesPerRequest:1,
}});
try {
  const item=await one(pool,"SELECT delivered_at FROM outbox WHERE id=$1",[id]);
  if (!item || item.delivered_at) throw new Error("Choose an undelivered outbox record.");
  const job=await queue.getJob(id);
  if (!job || await job.getState()!=="failed") throw new Error("The Redis job must exist and be in the failed state.");
  await job.retry("failed",{resetAttemptsMade:true,resetAttemptsStarted:true});
  console.log("Queued recovery for " + id);
} finally {
  await queue.close();
  await pool.end();
}
