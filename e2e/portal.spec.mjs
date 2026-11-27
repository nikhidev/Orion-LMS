import { test, expect } from "@playwright/test";

async function signIn(page,role) {
  await page.goto("/");
  await page.getByLabel("Email address").fill(role+"@orion.test");
  await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD);
  await page.getByRole("button",{name:"Sign in",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Course catalog"})).toBeVisible();
}
async function openDemo(page) {
  await page.getByRole("region",{name:"Course Content Governance"}).getByRole("button",{name:"Open course"}).click();
  await expect(page.getByRole("heading",{name:"Course Content Governance",level:1})).toBeVisible();
}

test("learner opens course, streams authorized media, and signs out", async ({page})=>{
  await signIn(page,"learner");
  await openDemo(page);
  if (await page.getByRole("button",{name:"Enroll in course"}).isVisible()) {
    await page.getByRole("button",{name:"Enroll in course"}).click();
  }
  await expect(page.getByRole("heading",{name:"Your progress"})).toBeVisible();
  await expect(page.getByRole("link",{name:"Add deadline to calendar"})).toBeVisible();
  const video = page.locator("video");
  await expect(video).toBeVisible();
  await expect.poll(()=>video.evaluate(element=>element.readyState)).toBeGreaterThan(0);
  if (process.env.ORION_CAPTURE === "true") await page.screenshot({path:"output/evidence/learner-portal.png",fullPage:true});
  await page.getByRole("button",{name:"Sign out"}).click();
  await expect(page.getByRole("heading",{name:"Sign in"})).toBeVisible();
});

test("instructor opens course builder and assessment versions", async({page})=>{
  await signIn(page,"instructor");
  await openDemo(page);
  await expect(page.getByRole("heading",{name:"Course builder"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Assessment versions"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Submissions"})).toBeVisible();
  if (process.env.ORION_CAPTURE === "true") await page.screenshot({path:"output/evidence/instructor-portal.png",fullPage:true});
});


test("administrator sees cohort analytics on a narrow screen",async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await signIn(page,"admin");
  const analytics=page.getByRole("region",{name:"Cohort analytics"});
  await expect(analytics).toContainText("completion");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.ORION_CAPTURE === "true") await page.screenshot({path:"output/evidence/admin-mobile.png",fullPage:true});
});
