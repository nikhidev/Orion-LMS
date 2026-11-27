import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { one, transaction } from "./db.mjs";

const uuid = z.uuid();
const event = z.object({eventId:uuid,courseId:uuid,accountId:uuid,amount:z.number().int().positive()});

async function savePayment(db,input,fail) {
  const course = await one(db,"SELECT price_cents FROM courses WHERE id=$1 AND published FOR SHARE",[input.courseId]);
  if (!course || course.price_cents === 0) fail(404,"Paid course unavailable.");
  const account = await one(db,"SELECT id FROM accounts WHERE id=$1 AND role='learner'",[input.accountId]);
  if (!account) fail(404,"Learner unavailable.");
  const amount = input.amount ?? course.price_cents;
  if (amount !== course.price_cents) fail(409,"Payment amount differs from the course price.");
  await db.query("INSERT INTO payments(event_id,account_id,course_id,amount) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",[input.eventId,input.accountId,input.courseId,amount]);
  const saved = await one(db,"SELECT event_id,amount FROM payments WHERE event_id=$1 AND account_id=$2 AND course_id=$3 AND amount=$4",[input.eventId,input.accountId,input.courseId,amount]);
  if (!saved) fail(409,"Payment event already used.");
  return saved;
}

export function paymentRoutes(app,{v,role,route,fail}) {
  app.post(v+"/sandbox/payments",route(async(req,res)=>{
    role(req,"learner");
    if (process.env.ENABLE_SANDBOX_PAYMENT !== "true") fail(404,"Payment sandbox disabled.");
    const input=z.object({eventId:uuid,courseId:uuid}).parse(req.body);
    res.json(await transaction(db=>savePayment(db,{...input,accountId:req.user.id},fail)));
  }));
}

export function paymentWebhook(app,{v,route,fail}) {
  app.post(v+"/sandbox/payments/webhook",route(async(req,res)=>{
    const key=process.env.SANDBOX_WEBHOOK_SECRET ?? "";
    if (process.env.ENABLE_SANDBOX_PAYMENT !== "true" || key.length < 32) fail(404,"Payment webhook disabled.");
    const signature=req.get("X-Orion-Signature")?.match(/^(\d{10})\.([a-f0-9]{64})$/);
    if (!signature || !req.rawBody || Math.abs(Math.floor(Date.now()/1000)-Number(signature[1]))>300) fail(401,"Invalid payment signature.");
    const expected=createHmac("sha256",key).update(signature[1]+".").update(req.rawBody).digest();
    if (!timingSafeEqual(expected,Buffer.from(signature[2],"hex"))) fail(401,"Invalid payment signature.");
    const input=event.parse(req.body);
    res.json(await transaction(db=>savePayment(db,input,fail)));
  }));
}
