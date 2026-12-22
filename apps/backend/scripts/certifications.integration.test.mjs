import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import express from "express";

test("staff certification and private learner transcripts", {
  skip: !process.env.LMS_TEST_DATABASE_URL
}, async (t) => {
  const schema = `certification_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.LMS_TEST_DATABASE_URL);
  url.searchParams.set("schema", schema);
  const originalDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url.href;
  process.env.JWT_SECRET = "certification-integration-test-secret";
  let prisma;
  let server;
  try {
    const push = spawnSync(process.execPath, [
      fileURLToPath(new URL("./prisma.mjs", import.meta.url)), "db", "push", "--skip-generate"
    ], { env: process.env, encoding: "utf8" });
    assert.equal(push.status, 0, "Could not initialize isolated certification test schema");
    ({ prisma } = await import("../dist/lib/prisma.js"));
    const { signToken } = await import("../dist/lib/auth.js");
    const { redis } = await import("../dist/lib/redis.js");
    redis.disconnect();
    const { certificationsRouter } = await import("../dist/routes/certifications.js");
    const { reportsRouter } = await import("../dist/routes/reports.js");
    const { errorHandler } = await import("../dist/middleware/error.js");
    const app = express();
    app.use(express.json());
    app.use("/api/certifications", certificationsRouter);
    app.use("/api/reports", reportsRouter);
    app.use(errorHandler);
    server = await new Promise((resolve) => {
      const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const users = {};
    for (const [name, role] of [["admin", "ADMIN"], ["professor", "PROFESSOR"], ["student", "STUDENT"], ["other", "STUDENT"]]) {
      users[name] = await prisma.user.create({
        data: { name, email: `${name}@example.test`, role, passwordHash: "not-used-for-token-tests" }
      });
    }
    const headers = (name) => ({ Authorization: `Bearer ${signToken(users[name])}`, "Content-Type": "application/json" });
    const certify = (name, progressId) => fetch(`${base}/api/certifications`, {
      method: "POST", headers: name ? headers(name) : { "Content-Type": "application/json" },
      body: JSON.stringify({ progressId })
    });
    const video = await prisma.video.create({
      data: { title: "Video lesson", description: "", sourceUrl: "/demo/test.mp4", durationSeconds: 100 }
    });
    const completed = await prisma.videoProgress.create({
      data: { userId: users.student.id, videoId: video.id, percent: 100, completed: true, completedAt: new Date(), watchedSeconds: 100 }
    });
    const pending = await prisma.videoProgress.create({
      data: { userId: users.other.id, videoId: video.id, percent: 50, completed: false }
    });
    let certificate;

    await t.test("students and anonymous callers cannot issue; staff cannot certify incomplete progress", async () => {
      assert.equal((await certify(null, completed.id)).status, 401);
      assert.equal((await certify("student", completed.id)).status, 403);
      assert.equal((await certify("professor", pending.id)).status, 409);
      assert.equal((await certify("admin", "missing")).status, 404);
      assert.equal(await prisma.certification.count(), 0);
    });

    await t.test("admin issuance is persistent and repeat requests cannot change issuer or create duplicates", async () => {
      const response = await certify("admin", completed.id);
      assert.equal(response.status, 200);
      certificate = (await response.json()).certification;
      assert.equal(certificate.issuedByName, "admin");
      assert.equal(certificate.learnerName, "student");
      assert.equal(certificate.evidence.watchedSeconds, 100);
      assert.equal(certificate.contentTitle, "Video lesson");
      const repeated = await certify("professor", completed.id);
      assert.equal((await repeated.json()).certification.id, certificate.id);
      assert.equal(await prisma.certification.count(), 1);
    });

    await t.test("checkpoint evidence is isolated by learner and course, and professors can certify", async () => {
      const course = await prisma.course.create({ data: { title: "Course", description: "" } });
      const h5p = await prisma.video.create({
        data: {
          title: "Checkpoints", description: "", sourceUrl: "/demo/test.mp4",
          h5pConfig: { interactions: [{ id: "c1", time: 10, type: "checkpoint" }, { id: "c2", time: 20, type: "checkpoint" }] }
        }
      });
      const progress = await prisma.videoProgress.create({
        data: { userId: users.student.id, videoId: h5p.id, courseId: course.id, percent: 100, completed: true }
      });
      await prisma.h5PEvent.createMany({ data: [
        { userId: users.student.id, videoId: h5p.id, courseId: course.id, interactionId: "c1", type: "checkpoint", payload: {} },
        { userId: users.student.id, videoId: h5p.id, courseId: null, interactionId: "c2", type: "checkpoint", payload: {} },
        { userId: users.other.id, videoId: h5p.id, courseId: course.id, interactionId: "c2", type: "checkpoint", payload: {} }
      ] });
      assert.equal((await certify("professor", progress.id)).status, 409);
      const report = await fetch(`${base}/api/reports/progress`, { headers: headers("professor") });
      const row = (await report.json()).progress.find((entry) => entry.id === progress.id);
      assert.equal(row.canCertify, false);
      assert.equal(row.percent, 50);
      await prisma.h5PEvent.create({
        data: { userId: users.student.id, videoId: h5p.id, courseId: course.id, interactionId: "c2", type: "checkpoint", payload: {} }
      });
      const response = await certify("professor", progress.id);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).certification.issuedByName, "professor");
    });

    await t.test("PDF and slide certification requires every page, even when completed flag is set", async () => {
      for (const contentType of ["PDF", "PRESENTATION"]) {
        const document = await prisma.video.create({
          data: { title: contentType, description: "", sourceUrl: "/uploads/test/page", contentType, pageCount: 3 }
        });
        const progress = await prisma.videoProgress.create({
          data: { userId: users.student.id, videoId: document.id, percent: 100, completed: true, reachedPage: 2 }
        });
        assert.equal((await certify("professor", progress.id)).status, 409);
        await prisma.videoProgress.update({ where: { id: progress.id }, data: { reachedPage: 3 } });
        const responses = await Promise.all([certify("professor", progress.id), certify("admin", progress.id)]);
        assert.ok(responses.every((response) => [200, 409].includes(response.status)));
        assert.ok(responses.some((response) => response.status === 200));
        assert.equal(await prisma.certification.count({ where: { progressId: progress.id } }), 1);
      }
    });

    await t.test("transcripts and exports are self-only for students, and available to staff", async () => {
      for (const suffix of ["", "/export"]) {
        const endpoint = `${base}/api/certifications/transcripts/${users.student.id}${suffix}`;
        assert.equal((await fetch(endpoint)).status, 401);
        assert.equal((await fetch(endpoint, { headers: headers("other") })).status, 403);
        for (const name of ["student", "professor", "admin"]) {
          const response = await fetch(endpoint, { headers: headers(name) });
          assert.equal(response.status, 200);
          assert.equal(response.headers.get("cache-control"), "no-store");
        }
      }
      const response = await fetch(`${base}/api/certifications/transcripts/${users.admin.id}`, { headers: headers("admin") });
      const { transcript } = await response.json();
      assert.equal(transcript.progress.length, 0);
      assert.equal(transcript.certifications.length, 0);
    });

    await t.test("CSV is escaped and protects spreadsheet formulas", async () => {
      await prisma.user.update({ where: { id: users.student.id }, data: { name: "=1+1" } });
      await prisma.video.update({ where: { id: video.id }, data: { title: 'Title "with quotes",\nand a newline' } });
      const response = await fetch(`${base}/api/certifications/transcripts/${users.student.id}/export`, { headers: headers("professor") });
      const csv = await response.text();
      assert.match(response.headers.get("content-disposition"), /attachment/);
      assert.match(csv, /"'\=1\+1"/);
      assert.match(csv, /"Title ""with quotes"",\nand a newline"/);
      assert.ok(csv.includes(certificate.id));
    });

    await t.test("attestations preserve the snapshot when progress, content and issuer change or are deleted", async () => {
      await prisma.user.update({ where: { id: users.admin.id }, data: { name: "Renamed issuer" } });
      await prisma.videoProgress.update({ where: { id: completed.id }, data: { completed: false, percent: 0 } });
      const unchanged = await prisma.certification.findUniqueOrThrow({ where: { id: certificate.id } });
      assert.equal(unchanged.learnerName, "student");
      assert.equal(unchanged.contentTitle, "Video lesson");
      assert.equal(unchanged.percent, 100);
      assert.equal(unchanged.issuedByName, "admin");
      await prisma.video.delete({ where: { id: video.id } });
      await prisma.user.delete({ where: { id: users.admin.id } });
      const persisted = await prisma.certification.findUniqueOrThrow({ where: { id: certificate.id } });
      assert.equal(persisted.progressId, null);
      assert.equal(persisted.issuedById, null);
      const response = await fetch(`${base}/api/certifications/transcripts/${users.student.id}`, { headers: headers("student") });
      assert.ok((await response.json()).transcript.certifications.some((entry) => entry.id === certificate.id));
      const exportResponse = await fetch(`${base}/api/certifications/transcripts/${users.student.id}/export`, { headers: headers("student") });
      assert.match(await exportResponse.text(), /Certified \(historical\)/);
    });
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (prisma) {
      await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await prisma.$disconnect();
    }
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
  }
});
