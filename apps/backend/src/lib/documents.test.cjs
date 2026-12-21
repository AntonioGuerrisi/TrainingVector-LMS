const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");
const { pathToFileURL } = require("node:url");

const temp = mkdtempSync(path.join(os.tmpdir(), "lms-document-test-"));
process.env.UPLOAD_DIR = path.join(temp, "uploads");
process.env.JWT_SECRET = "test-document-secret-not-for-production";
process.env.REDIS_URL = "redis://127.0.0.1:1";
mkdirSync(process.env.UPLOAD_DIR);
after(() => rmSync(temp, { recursive: true, force: true }));

const modulePath = (name) => pathToFileURL(path.resolve(__dirname, `../../dist/lib/${name}.js`)).href;

function createPdf(pageCount = 2) {
  const pageIds = Array.from({ length: pageCount }, (_, index) => index + 3);
  const contentsId = pageCount + 3;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`,
    ...pageIds.map(() => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents ${contentsId} 0 R >>`),
    "<< /Length 0 >>\nstream\n\nendstream"
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  return `${pdf}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

test("page progress requires sequential pages and preserves completion when revisiting", async () => {
  const { documentPageProgress } = await import(modulePath("document-progress"));
  assert.throws(() => documentPageProgress(3, 0, 2), /order/);
  assert.throws(() => documentPageProgress(3, 1, 4), /Invalid/);
  assert.deepEqual(documentPageProgress(3, 0, 1), { lastPage: 1, reachedPage: 1, percent: (1 / 3) * 100, completed: false });
  assert.deepEqual(documentPageProgress(3, 2, 3), { lastPage: 3, reachedPage: 3, percent: 100, completed: true });
  assert.deepEqual(documentPageProgress(3, 3, 1), { lastPage: 1, reachedPage: 3, percent: 100, completed: true });
  assert.equal(documentPageProgress(1, 0, 1).completed, true);
});

test("PDF renders two pages and removes the original", async () => {
  const { renderDocument } = await import(modulePath("documents"));
  const input = path.join(temp, "sample.pdf");
  writeFileSync(input, createPdf());
  const result = await renderDocument(input, ".pdf");
  assert.equal(result.pageCount, 2);
  const prefix = path.join(process.env.UPLOAD_DIR, result.sourceUrl.replace("/uploads/", ""));
  assert.ok(existsSync(`${prefix}-1.png`));
  assert.ok(existsSync(`${prefix}-2.png`));
  assert.equal(existsSync(input), false);
});

test("page image names are padded for documents with ten or more pages", async () => {
  const { renderDocument } = await import(modulePath("documents"));
  const input = path.join(temp, "ten-pages.pdf");
  writeFileSync(input, createPdf(10));
  const result = await renderDocument(input, ".pdf");
  const prefix = path.join(process.env.UPLOAD_DIR, result.sourceUrl.replace("/uploads/", ""));
  assert.equal(result.pageCount, 10);
  assert.ok(existsSync(`${prefix}-01.png`));
  assert.ok(existsSync(`${prefix}-10.png`));
});

test("PPT and PPTX render as slides", async () => {
  const { renderDocument } = await import(modulePath("documents"));
  const fodp = path.join(temp, "slides.fodp");
  writeFileSync(fodp, `<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" office:version="1.2" office:mimetype="application/vnd.oasis.opendocument.presentation">
<office:body><office:presentation><draw:page draw:name="Slide 1"/><draw:page draw:name="Slide 2"/></office:presentation></office:body>
</office:document>`);
  for (const extension of ["ppt", "pptx"]) {
    const filter = extension === "ppt" ? "ppt:MS PowerPoint 97" : "pptx:Impress MS PowerPoint 2007 XML";
    execFileSync("libreoffice", [`-env:UserInstallation=${pathToFileURL(path.join(temp, `profile-${extension}`)).href}`, "--headless", "--convert-to", filter, "--outdir", temp, fodp], { timeout: 120000 });
    const input = path.join(temp, `slides.${extension}`);
    assert.ok(existsSync(input), `could not create ${extension} fixture`);
    const result = await renderDocument(input, `.${extension}`);
    assert.equal(result.pageCount, 2);
    const prefix = path.join(process.env.UPLOAD_DIR, result.sourceUrl.replace("/uploads/", ""));
    assert.equal(readFileSync(`${prefix}-1.png`).subarray(1, 4).toString(), "PNG");
    assert.ok(existsSync(`${prefix}-2.png`));
    assert.equal(existsSync(input), false);
  }
});

test("invalid PDF is rejected and removed", async () => {
  const { renderDocument } = await import(modulePath("documents"));
  const input = path.join(temp, "invalid.pdf");
  writeFileSync(input, "not a pdf");
  await assert.rejects(renderDocument(input, ".pdf"), /Unable to process/);
  assert.equal(existsSync(input), false);
});

test("uploaded PDF can be assigned and completed page by page", async () => {
  const express = require("express");
  const { prisma } = await import(modulePath("prisma"));
  const { redis } = await import(modulePath("redis"));
  const { signToken } = await import(modulePath("auth"));
  const { serializeCourse } = await import(modulePath("course-access"));
  const { errorHandler } = await import(pathToFileURL(path.resolve(__dirname, "../../dist/middleware/error.js")).href);
  redis.disconnect();
  redis.keys = async () => [];
  const admin = { id: "admin", name: "Admin", email: "admin@example.test", role: "ADMIN" };
  const student = { id: "student", name: "Student", email: "student@example.test", role: "STUDENT" };
  let document;
  let progress;
  prisma.user.findUnique = async ({ where }) => where.id === admin.id ? admin : student;
  prisma.groupMembership.findMany = async () => [];
  prisma.assignment.findFirst = async () => ({ id: "assignment" });
  prisma.video.create = async ({ data }) => (document = { id: "doc1", ...data });
  prisma.video.findUnique = async () => document;
  prisma.video.findMany = async () => [document];
  prisma.video.deleteMany = async () => ({ count: 1 });
  prisma.videoProgress.findFirst = async () => progress ?? null;
  prisma.videoProgress.create = async ({ data }) => (progress = { id: "progress1", watchedSeconds: 0, lastPositionSeconds: 0, ...data });
  prisma.videoProgress.update = async ({ data }) => (progress = { ...progress, ...data });

  const app = express();
  app.use(express.json());
  app.use("/uploads", express.static(process.env.UPLOAD_DIR));
  app.use("/api/admin", (await import(pathToFileURL(path.resolve(__dirname, "../../dist/routes/admin.js")).href)).adminRouter);
  app.use("/api/progress", (await import(pathToFileURL(path.resolve(__dirname, "../../dist/routes/progress.js")).href)).progressRouter);
  app.use(errorHandler);
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const form = new FormData();
    form.set("video", new Blob([createPdf()], { type: "application/pdf" }), "lesson.pdf");
    form.set("title", "Document");
    let response = await fetch(`${base}/api/admin/videos/upload`, { method: "POST", headers: { Authorization: `Bearer ${signToken(admin)}` }, body: form });
    assert.equal(response.status, 201);
    const result = await response.json();
    assert.equal(result.video.contentType, "PDF");
    assert.equal(result.video.pageCount, 2);
    response = await fetch(`${base}${result.video.sourceUrl}-1.png`);
    assert.equal(response.status, 200);
    const sendPage = (page) => fetch(`${base}/api/progress/document`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signToken(student)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ videoId: document.id, courseId: `standalone:${document.id}`, page })
    });
    assert.equal((await sendPage(2)).status, 400);
    response = await sendPage(1);
    assert.equal((await response.json()).progress.percent, 50);
    response = await sendPage(2);
    assert.equal((await response.json()).progress.completed, true);
    response = await sendPage(1);
    assert.equal((await response.json()).progress.completed, true);
    response = await fetch(`${base}/api/progress/video`, {
      method: "POST",
      headers: { Authorization: `Bearer ${signToken(student)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ videoId: document.id, watchedSeconds: 1, lastPositionSeconds: 1, percent: 100, completed: true })
    });
    assert.equal(response.status, 400);
    const course = { id: "course", title: "Course", description: "", status: "PUBLISHED", videos: [
      { videoId: document.id, video: document, position: 1, gatePrevious: false },
      { videoId: "next", video: { id: "next", h5pConfig: null }, position: 2, gatePrevious: true }
    ] };
    const locked = serializeCourse(course, [{ ...progress, videoId: document.id, completed: false }], [], "STUDENT");
    const unlocked = serializeCourse(course, [progress], [], "STUDENT");
    assert.equal(locked.videos[1].locked, true);
    assert.equal(unlocked.videos[1].locked, false);
    response = await fetch(`${base}/api/admin/videos`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${signToken(admin)}`, "Content-Type": "application/json" },
      body: JSON.stringify({ videoIds: [document.id] })
    });
    assert.equal(response.status, 200);
    assert.equal((await fetch(`${base}${document.sourceUrl}-1.png`)).status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await prisma.$disconnect();
  }
});
