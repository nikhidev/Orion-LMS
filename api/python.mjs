export async function processLearning(path, body, {invalidInput} = {}) {
  const problem = Object.assign(new Error("Processing service unavailable. Try again."), { status:503 });
  let response;
  try {
    response = await fetch((process.env.ANALYTICS_URL ?? "http://127.0.0.1:43882") + path,{
      method:"POST",
      headers:{"Content-Type":"application/json","X-Service-Key":process.env.SERVICE_KEY ?? ""},
      body:JSON.stringify(body),
      signal:AbortSignal.timeout(2500),
    });
    if (response.ok) return await response.json();
  } catch {
    throw problem;
  }
  if (invalidInput && response.status===422) throw Object.assign(new Error(invalidInput),{status:400});
  throw problem;
}
