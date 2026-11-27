import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const video = await page.evaluate(async()=>{
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    document.body.append(canvas);
    const context = canvas.getContext("2d");
    const slides = [
      ["Assign an owner","Choose who is accountable for every course."],
      ["Review the changes","Check accuracy, accessibility, and prerequisites."],
      ["Publish the approved version","Record the reviewer and the date."],
    ];
    const stream = canvas.captureStream(12);
    const recorder = new MediaRecorder(stream,{mimeType:"video/webm;codecs=vp8"});
    recorder.start();
    const captured = new Promise(resolve=>{
      recorder.ondataavailable = async event=>resolve(Array.from(new Uint8Array(await event.data.arrayBuffer())));
    });
    for (const [index,[title,detail]] of slides.entries()) {
      for (let frame=0;frame<24;frame++) {
        context.fillStyle = "#183c32";
        context.fillRect(0,0,640,360);
        context.fillStyle = "#c9e2b0";
        context.font = "600 16px sans-serif";
        context.fillText("ORION LMS  /  COURSE CONTENT GOVERNANCE",42,64);
        context.fillStyle = "#fffefa";
        context.font = "bold 33px Georgia";
        context.fillText(title,42,172);
        context.font = "19px sans-serif";
        context.fillText(detail,42,218);
        context.fillStyle = "#c9e2b0";
        context.fillRect(42,291,Math.floor(556*(index*24+frame)/72),5);
        await new Promise(resolve=>setTimeout(resolve,83));
      }
    }
    recorder.stop();
    const bytes = await captured;
    for (const track of stream.getTracks()) track.stop();
    return bytes;
  });
  const directory = new URL("../api/media/",import.meta.url);
  await mkdir(directory,{recursive:true});
  await writeFile(new URL("course-intro.webm",directory),Buffer.from(video));
} finally { await browser.close(); }
