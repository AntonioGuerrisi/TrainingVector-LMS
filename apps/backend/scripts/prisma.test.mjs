import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { loadPrismaEnvironment } from "./prisma.mjs";

test("Prisma uses local development defaults without .env", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "lms-prisma-"));
  const cwd = process.cwd();
  try {
    process.chdir(directory);
    const environment = {};
    loadPrismaEnvironment(directory, directory, environment);
    assert.equal(environment.DATABASE_URL, "postgresql://lms:lms@localhost:5432/lms?schema=public");
  } finally {
    process.chdir(cwd);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Prisma loads root and backend .env without overriding shell variables", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "lms-prisma-"));
  const backend = path.join(directory, "backend");
  mkdirSync(backend);
  writeFileSync(path.join(directory, ".env"), "DATABASE_URL=postgresql://root:root@database:5432/lms\n");
  writeFileSync(path.join(backend, ".env"), "DATABASE_URL=postgresql://backend:backend@localhost:5432/lms\n");
  try {
    const environment = {};
    loadPrismaEnvironment(directory, backend, environment);
    assert.equal(environment.DATABASE_URL, "postgresql://root:root@database:5432/lms");
    environment.DATABASE_URL = "postgresql://shell:shell@localhost:5432/test";
    loadPrismaEnvironment(directory, backend, environment);
    assert.equal(environment.DATABASE_URL, "postgresql://shell:shell@localhost:5432/test");
    rmSync(path.join(directory, ".env"));
    const backendEnvironment = {};
    loadPrismaEnvironment(directory, backend, backendEnvironment);
    assert.equal(backendEnvironment.DATABASE_URL, "postgresql://backend:backend@localhost:5432/lms");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("wrapper runs Prisma CLI validation without connecting to a database", () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./prisma.mjs", import.meta.url)), "validate"], {
    env: { ...process.env, DATABASE_URL: "postgresql://test:test@127.0.0.1:1/test" },
    encoding: "utf8"
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /valid/);
});
