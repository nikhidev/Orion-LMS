"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";

type Account = { id:string; email:string; role:string };
type Course = { id:string; title:string; summary:string; published:boolean; price_cents:number; enrolled?:boolean; owner_id?:string };
type Lesson = { id:string; title:string; body:string|null; topic:string; video_url:string|null; completed:boolean };
type Assignment = { id:string; title:string; prompt:string; deadline?:string; state?:string; score?:number; feedback?:string };
type Details = {
  course:Course; enrolled:boolean; lessons:Lesson[];
  assessment?:{id:string;question:string;options:string[];attempt_limit:number};
  attempts:{id:string;passed:boolean}[];
  assignments:Assignment[]; certificate?:{id:string};
};
type BuilderData = {
  course:Course; topics:{id:string;title:string}[]; lessons:Lesson[];
  assessments:{id:string;version:number;question:string}[]; assignments:Assignment[];
  history:{action:string;created_at:string}[];
};
type Review = {id:string;title:string;response:string;file_key:string|null;state:string;score:number|null};
type Report = {cohorts:{course_id:string;learners:number;completion_rate:number;certified:number;at_risk:number}[]};

let refreshRequest:Promise<Response>|null = null;
async function request<T>(path:string, body?:object, retry=true):Promise<T> {
  const options:RequestInit = body === undefined ? {} : {
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
  };
  const response = await fetch("/api/v1" + path,options);
  if (response.status === 401 && retry && !path.startsWith("/auth/")) {
    refreshRequest ??= fetch("/api/v1/auth/refresh",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"})
      .finally(()=>{ refreshRequest=null; });
    const refresh = await refreshRequest;
    if (refresh.ok) return request<T>(path,body,false);
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Request failed.");
  return data as T;
}
function text(data:FormData,key:string) { return String(data.get(key) ?? ""); }
function optionalDate(data:FormData,key:string) {
  const value = text(data,key);
  return value ? new Date(value).toISOString() : undefined;
}
function Field({name,label,type="text",optional=false}:{name:string;label:string;type?:string;optional?:boolean}) {
  return <label>{label}<input name={name} type={type} required={!optional}/></label>;
}
function Panel({title,children}:{title:string;children:ReactNode}) {
  const heading = useId();
  return <section className="panel" aria-labelledby={heading}><h2 id={heading}>{title}</h2>{children}</section>;
}
type Action = (path:string,data:object,success?:string)=>Promise<boolean>;

function Portal() {
  const query = useQueryClient();
  const [selected,setSelected] = useState<string|null>(null);
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const [creating,setCreating] = useState(false);
  const registration = useQuery({queryKey:["registration"],queryFn:async()=>{
    const response=await fetch("/api/v1/auth/config");
    if(!response.ok) return false;
    return (await response.json()).registrationEnabled===true;
  }});
  const session = useQuery({queryKey:["me"],queryFn:()=>request<Account>("/me"),retry:false});
  const account = session.data;
  const courses = useQuery({queryKey:["courses"],queryFn:()=>request<Course[]>("/courses"),enabled:!!account});
  const details = useQuery({queryKey:["course",selected],queryFn:()=>request<Details>("/courses/"+selected),enabled:!!account&&!!selected});
  const notices = useQuery({queryKey:["notices"],queryFn:()=>request<{id:string;subject:string;body:string;read_at:string|null}[]>("/notifications"),enabled:account?.role==="learner"});
  const report = useQuery({queryKey:["report"],queryFn:()=>request<Report>("/admin/report"),enabled:account?.role==="admin",retry:false});
  const action:Action = async (path,data,success="Saved.") => {
    setBusy(true);
    setMessage("");
    try {
      await request(path,data);
      if (path.endsWith("/logout")) { setSelected(null); query.clear(); query.setQueryData(["me"],null); }
      else await query.invalidateQueries();
      setMessage(success);
      return true;
    } catch (error) {
      setMessage((error as Error).message);
      return false;
    } finally { setBusy(false); }
  };
  function login(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void action(creating?"/auth/register":"/auth/login",{email:text(data,"email"),password:text(data,"password")},creating?"Account created.":"Signed in.");
  }
  const current = details.data;
  const staff = !!account && ["admin","author","instructor"].includes(account.role);
  const canManage = !!current && !!account && (account.role==="admin" || current.course.owner_id===account.id);
  return <>
    <header><div><strong>Orion LMS</strong>{account && <div className="row"><span>{account.role}</span><button className="secondary" disabled={busy} onClick={()=>void action("/auth/logout",{},"Signed out.")}>Sign out</button></div>}</div></header>
    <main>
      {message && <p role="status" className="status">{message}</p>}
      {session.isPending ? <p>Loading session…</p> : !account ? <>
        <div className="hero"><h1>Orion learning portal</h1><p>Sign in to learn, author courses, or review assignments.</p></div>
        <div className="login"><Panel title={creating?"Create a learner account":"Sign in"}><form key={String(creating)} onSubmit={login}>
          <Field name="email" label="Email address" type="email"/><Field name="password" label="Password" type="password"/>
          {creating&&<p>Use a password with at least 12 characters.</p>}
          <button disabled={busy}>{creating?"Create account":"Sign in"}</button>
          {registration.data&&<button type="button" className="secondary" disabled={busy} onClick={()=>{setCreating(!creating);setMessage("");}}>{creating?"Back to sign in":"Create an account"}</button>}
        </form></Panel></div>
      </> : <>
        <div className="hero"><h1>{current?.course.title ?? "Course catalog"}</h1><p>{current?.course.summary ?? account.email}</p>{selected && <button className="secondary" onClick={()=>setSelected(null)}>Back to catalog</button>}</div>
        {details.isError && selected && <p role="alert">{details.error.message}</p>}
        {courses.isError && <p role="alert">{courses.error.message}</p>}
        {!selected && <div className="stack">
          {staff && <Panel title="Create course"><form onSubmit={event=>{
            event.preventDefault(); const data=new FormData(event.currentTarget);
            void action("/staff/courses",{title:text(data,"title"),summary:text(data,"summary"),priceCents:Number(text(data,"price")),deadline:optionalDate(data,"deadline")});
          }}><div className="grid"><Field name="title" label="Title"/><Field name="summary" label="Summary"/><Field name="price" label="Price in cents (optional)" type="number" optional/><Field name="deadline" label="Course deadline (optional)" type="datetime-local" optional/></div><button disabled={busy}>Create draft</button></form></Panel>}
          <div className="grid">{(courses.data ?? []).map(course=><Panel key={course.id} title={course.title}>
            <p>{course.summary}</p><p className="muted">{course.enrolled ? "Enrolled" : course.published ? course.price_cents ? "Paid course" : "Open enrollment" : "Draft"}</p>
            <button onClick={()=>setSelected(course.id)}>Open course</button>
          </Panel>)}</div>
          {courses.isPending && <p>Loading courses…</p>}
          {courses.data?.length===0 && <p>No courses are available.</p>}
          {report.isError && <p role="alert">{report.error.message}</p>}
          {report.data && <Panel title="Cohort analytics">{report.data.cohorts.length ? report.data.cohorts.map(cohort=><p key={cohort.course_id}>
            {courses.data?.find(course=>course.id===cohort.course_id)?.title ?? cohort.course_id} · {cohort.learners} learners · {Math.round(cohort.completion_rate*100)}% completion · {cohort.certified} certificates · {cohort.at_risk} at risk
          </p>) : <p>No enrollments to report.</p>}</Panel>}
          {notices.data && <Panel title="Notifications">{notices.data.length ? notices.data.map(item=><article key={item.id}><h3>{item.subject}</h3><p>{item.body}</p>{!item.read_at&&<button disabled={busy} onClick={()=>void action("/notifications/"+item.id+"/read",{})}>Mark as read</button>}</article>) : <p>No notifications yet.</p>}</Panel>}
        </div>}
        {selected && details.isPending && <p>Loading course…</p>}
        {current && account.role==="learner" && <Learn details={current} action={action} busy={busy}/>}
        {current && ((staff && canManage) || account.role==="assessor") && <Builder id={current.course.id} role={account.role} action={action} busy={busy}/>}
      </>}
    </main>
  </>;
}

function Learn({details,action,busy}:{details:Details;action:Action;busy:boolean}) {
  const prefix="/courses/"+details.course.id;
  const quiz=details.assessment;
  const completed=details.lessons.filter(lesson=>lesson.completed).length;
  return <div className="stack">
    {!details.enrolled ? <Panel title="Enrollment">
      <p>{details.course.price_cents ? "Complete the sandbox checkout before enrolling." : "Enroll to unlock the first lesson."}</p>
      <button disabled={busy} onClick={async()=>{
        if (details.course.price_cents && !await action("/sandbox/payments",{eventId:crypto.randomUUID(),courseId:details.course.id})) return;
        await action(prefix+"/enroll",{},"Enrollment confirmed.");
      }}>{details.course.price_cents ? "Sandbox checkout and enroll" : "Enroll in course"}</button>
    </Panel> : <>
      <Panel title="Your progress"><p>{completed} of {details.lessons.length} lessons complete</p><progress aria-label="Lesson progress" max={details.lessons.length || 1} value={completed}/></Panel>
      {details.lessons.map(lesson=><Panel key={lesson.id} title={lesson.title}><p className="muted">{lesson.topic}</p>
        <p>{lesson.body ?? "Complete previous lessons to unlock."}</p>
        {lesson.video_url && <video aria-label={lesson.title} src={lesson.video_url} controls preload="metadata"/>}
        {lesson.completed ? <p>Completed</p> : lesson.body && <button disabled={busy} onClick={()=>void action(prefix+"/lessons/"+lesson.id+"/complete",{},"Lesson completed.")}>Mark complete</button>}
      </Panel>)}
      {quiz && <Panel title="Knowledge check"><p>{quiz.question}</p><p>{quiz.attempt_limit-details.attempts.length} attempts remaining</p>
        {details.attempts.map((attempt,index)=><p key={attempt.id}>Attempt {index+1} · {attempt.passed ? "Passed" : "Did not pass"}</p>)}
        {details.attempts.length < quiz.attempt_limit && <form onSubmit={event=>{
          event.preventDefault(); const data=new FormData(event.currentTarget);
          void action(prefix+"/attempts",{assessmentId:quiz.id,answer:Number(text(data,"answer")),requestKey:crypto.randomUUID()},"Attempt graded.");
        }}>{quiz.options.map((option,index)=><label key={index} className="radio"><input type="radio" name="answer" value={index} required/>{option}</label>)}<button disabled={busy}>Submit answer</button></form>}
      </Panel>}
      {details.assignments.map(assignment=><Panel key={assignment.id} title={assignment.title}>
        <p>{assignment.prompt}</p>{assignment.deadline && <p><a href={"/api/v1"+prefix+"/assignments/"+assignment.id+"/calendar"}>Add deadline to calendar</a></p>}{assignment.state ? <p>{assignment.state==="graded" ? "Score: "+assignment.score+"%. "+(assignment.feedback ?? "") : "Submitted for grading."}</p> :
        <form onSubmit={async event=>{
          event.preventDefault(); const form=event.currentTarget; const data=new FormData(form);
          const file=data.get("attachment");
          let key:string|undefined;
          if (file instanceof File && file.size) {
            try {
              if (file.size>1048576) throw new Error("Maximum attachment size is 1 MiB.");
              const bytes=new Uint8Array(await file.arrayBuffer());
              const contents=btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(""));
              key=(await request<{id:string}>("/files",{name:file.name,contents})).id;
            } catch (error) {
              const control=form.querySelector<HTMLInputElement>("[type=file]");
              if (control) { control.setCustomValidity((error as Error).message); control.reportValidity(); }
              return;
            }
          }
          await action(prefix+"/assignments/"+assignment.id+"/submit",{response:text(data,"response"),fileKey:key},"Assignment submitted.");
        }}><label>Your response<textarea name="response" required rows={4}/></label><label>Attachment (optional)<input type="file" name="attachment" onChange={event=>event.currentTarget.setCustomValidity("")}/></label><button disabled={busy}>Submit assignment</button></form>}
      </Panel>)}
      <Panel title="Certificate">{details.certificate ? <p>Certificate ID <code>{details.certificate.id}</code></p> : <><p>Complete all lessons and pass the assessment and assignments.</p><button disabled={busy} onClick={()=>void action(prefix+"/certificate",{},"Certificate issued.")}>Issue certificate</button></>}</Panel>
    </>}
  </div>;
}

function Builder({id,role,action,busy}:{id:string;role:string;action:Action;busy:boolean}) {
  const path="/staff/courses/"+id;
  const data=useQuery({queryKey:["builder",id],queryFn:()=>request<BuilderData>(path)});
  const reviews=useQuery({queryKey:["reviews",id],queryFn:()=>request<Review[]>(path+"/submissions"),enabled:role==="admin"||role==="instructor"||role==="assessor"});
  if (data.isPending) return <p>Loading course builder…</p>;
  if (data.isError) return <p role="alert">{data.error.message}</p>;
  const item=data.data;
  function submit(suffix:string,build:(data:FormData)=>object) {
    return (event:FormEvent<HTMLFormElement>)=>{
      event.preventDefault(); const form=event.currentTarget;
      void action(path+suffix,build(new FormData(form))).then(saved=>{if(saved) form.reset();});
    };
  }
  return <div className="stack">
    <Panel title="Course builder"><p>{item.course.published ? "Published" : "Draft"}</p>
      {!item.course.published && ["instructor","admin"].includes(role) && <button disabled={busy} onClick={()=>void action(path+"/publish",{},"Course published.")}>Publish course</button>}
      <ul>{item.topics.map(topic=><li key={topic.id}>{topic.title}</li>)}{item.lessons.map(lesson=><li key={lesson.id}>{lesson.title}</li>)}</ul>
    </Panel>
    {!item.course.published && role!=="assessor" && <div className="grid">
      <Panel title="Add topic"><form onSubmit={submit("/topics",d=>({title:text(d,"title"),position:Number(text(d,"position"))}))}>
        <Field name="title" label="Topic title"/><Field name="position" type="number" label="Position"/><button disabled={busy}>Add topic</button>
      </form></Panel>
      <Panel title="Add lesson"><form onSubmit={submit("/lessons",d=>({title:text(d,"title"),body:text(d,"body"),topicId:text(d,"topic"),position:Number(text(d,"position")),videoUrl:text(d,"video")||undefined}))}>
        <label>Topic<select name="topic" required><option value="">Choose a topic</option>{item.topics.map(topic=><option value={topic.id} key={topic.id}>{topic.title}</option>)}</select></label>
        <Field name="title" label="Lesson title"/><label>Lesson content<textarea name="body" required/></label><Field name="position" type="number" label="Position"/><Field name="video" type="url" label="HTTPS video URL (optional)" optional/><button disabled={busy}>Add lesson</button>
      </form></Panel>
      <Panel title="Add assignment"><form onSubmit={submit("/assignments",d=>({title:text(d,"title"),prompt:text(d,"prompt"),deadline:optionalDate(d,"due")}))}>
        <Field name="title" label="Assignment title"/><label>Instructions<textarea name="prompt" required/></label><Field name="due" label="Due date (optional)" type="datetime-local" optional/><button disabled={busy}>Add assignment</button>
      </form></Panel>
    </div>}
    {!item.course.published && role!=="assessor" && item.topics.length>0 && <Panel title="Import lessons from CSV"><form onSubmit={event=>{
      event.preventDefault(); const form=event.currentTarget; const values=new FormData(form);
      void action(path+"/topics/"+text(values,"topic")+"/import",{csvText:text(values,"csv")},"Lessons imported.")
        .then(saved=>{if(saved) form.reset();});
    }}><label>Import into topic<select name="topic" required>{item.topics.map(topic=><option value={topic.id} key={topic.id}>{topic.title}</option>)}</select></label>
      <label>CSV with title and body columns<textarea name="csv" placeholder="title,body" required maxLength={100000}/></label>
      <button disabled={busy}>Import lessons</button></form></Panel>}
    {["instructor","admin"].includes(role) && <Panel title="Assign assessor"><form onSubmit={submit("/reviewers",d=>({email:text(d,"email")}))}><Field name="email" label="Assessor email" type="email"/><button disabled={busy}>Assign assessor</button></form></Panel>}
    {role!=="assessor" && <Panel title="Assessment versions">
      {item.assessments.map(a=><p key={a.id}>Version {a.version} · {a.question}</p>)}
      <form onSubmit={submit("/assessments",d=>({question:text(d,"question"),options:[text(d,"a"),text(d,"b")],correctIndex:Number(text(d,"correct")),attemptLimit:Number(text(d,"limit"))}))}>
        <Field name="question" label="Question"/><div className="grid"><Field name="a" label="First choice"/><Field name="b" label="Second choice"/></div><label>Correct choice<select name="correct"><option value="0">First choice</option><option value="1">Second choice</option></select></label><Field label="Attempt limit" name="limit" type="number"/><button disabled={busy}>Create assessment version</button>
      </form>
    </Panel>}
    {reviews.isError && <p role="alert">{reviews.error.message}</p>}
    {reviews.data && <Panel title="Submissions">{reviews.data.length ? reviews.data.map(review=><article key={review.id}>
      <h3>{review.title}</h3><p>{review.response}</p>{review.file_key&&<a href={"/api/v1/files/"+review.file_key}>Download attachment</a>}
      {review.score!==null&&<p>Current score {review.score}%</p>}
      <form onSubmit={submit("/submissions/"+review.id+"/grade",d=>({rubric:[{criterion:"Overall",awarded:Number(text(d,"score")),maximum:100}],feedback:text(d,"feedback")}))}>
        <label>Score (0–100)<input name="score" type="number" min="0" max="100" required/></label><label>Feedback<textarea name="feedback" required/></label><button disabled={busy}>Save grade</button>
      </form>
    </article>) : <p>No submissions to review.</p>}</Panel>}
    <Panel title="Course history">{item.history.length ? item.history.map((event,index)=><p key={index}>{event.action} · {event.created_at.slice(0,10)}</p>) : <p>No changes logged yet.</p>}</Panel>
  </div>;
}

export default function Page() {
  const [client] = useState(()=>new QueryClient({defaultOptions:{queries:{staleTime:15000}}}));
  return <QueryClientProvider client={client}><Portal/></QueryClientProvider>;
}
