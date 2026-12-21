import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { createInitialAdmin } from "./create-admin.mjs";

test("first-admin setup persists accounts and prevents concurrent bootstraps in PostgreSQL", {
  skip: !process.env.LMS_TEST_DATABASE_URL
}, async () => {
  const schema = `bootstrap_test_${randomUUID().replaceAll("-", "")}`;
  const url = new URL(process.env.LMS_TEST_DATABASE_URL);
  url.searchParams.set("schema", schema);
  const client = new PrismaClient({ datasources: { db: { url: url.href } } });
  try {
    const push = spawnSync(process.execPath, [
      fileURLToPath(new URL("./prisma.mjs", import.meta.url)), "db", "push", "--skip-generate"
    ], { env: { ...process.env, DATABASE_URL: url.href }, encoding: "utf8" });
    assert.equal(push.status, 0, "Could not initialize the isolated test database schema");
    const input = {
      name: "First Admin",
      email: "first@example.test",
      password: randomUUID(),
      confirmPassword: ""
    };
    input.confirmPassword = input.password;
    const admin = await createInitialAdmin(client, input);
    assert.equal(admin.role, "ADMIN");
    const stored = await client.user.findUniqueOrThrow({ where: { id: admin.id } });
    assert.equal(await bcrypt.compare(input.password, stored.passwordHash), true);
    assert.equal(await client.user.count(), 1);
    assert.equal(await client.course.count(), 0);
    assert.equal(await client.video.count(), 0);
    await assert.rejects(createInitialAdmin(client, input), /already exists/);
    assert.equal((await client.user.findUniqueOrThrow({ where: { id: admin.id } })).passwordHash, stored.passwordHash);

    await client.user.deleteMany();
    const results = await Promise.allSettled([
      createInitialAdmin(client, input),
      createInitialAdmin(client, { ...input, email: "second@example.test" })
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    assert.equal(await client.user.count({ where: { role: "ADMIN" } }), 1);
  } finally {
    await client.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await client.$disconnect();
  }
});
