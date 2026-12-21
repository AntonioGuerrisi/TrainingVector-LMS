import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { PassThrough, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import bcrypt from "bcryptjs";
import { assertNoAdmin, createInitialAdmin, promptAdmin } from "./create-admin.mjs";

const credentials = {
  name: "Initial Admin",
  email: "admin@example.test",
  password: "a-unique-test-password",
  confirmPassword: "a-unique-test-password"
};

function database(users = []) {
  const user = {
    count: async () => users.filter((entry) => entry.role === "ADMIN").length,
    create: async ({ data }) => {
      if (users.some((entry) => entry.email === data.email)) throw { code: "P2002" };
      const record = { id: String(users.length + 1), ...data };
      users.push(record);
      const { passwordHash, ...safeUser } = record;
      return safeUser;
    }
  };
  return {
    user,
    $transaction: async (action, options) => {
      assert.equal(options.isolationLevel, "Serializable");
      return action({ user });
    }
  };
}

test("creates only the first admin, storing a login-compatible hash rather than a password", async () => {
  const users = [];
  const admin = await createInitialAdmin(database(users), credentials);
  assert.equal(admin.email, credentials.email);
  assert.equal(admin.role, "ADMIN");
  assert.equal(users.length, 1);
  assert.equal("password" in users[0], false);
  assert.equal("passwordHash" in admin, false);
  assert.notEqual(users[0].passwordHash, credentials.password);
  assert.equal(await bcrypt.compare(credentials.password, users[0].passwordHash), true);
});

test("refuses an existing admin without changing their credentials", async () => {
  const users = [{ id: "existing", email: credentials.email, role: "ADMIN", passwordHash: "unchanged" }];
  const client = database(users);
  await assert.rejects(assertNoAdmin(client), /already exists/);
  await assert.rejects(createInitialAdmin(client, credentials), /already exists/);
  assert.equal(users.length, 1);
  assert.equal(users[0].passwordHash, "unchanged");
});

test("does not promote or overwrite an existing non-admin with the same email", async () => {
  const users = [{ id: "student", email: credentials.email, role: "STUDENT", passwordHash: "unchanged" }];
  await assert.rejects(createInitialAdmin(database(users), credentials), /email address already belongs/);
  assert.equal(users.length, 1);
  assert.equal(users[0].role, "STUDENT");
  assert.equal(users[0].passwordHash, "unchanged");
});

test("rejects invalid credentials before opening a transaction", async () => {
  const client = { $transaction: () => assert.fail("invalid inputs must not touch the database") };
  for (const change of [
    { name: "" },
    { email: "not-an-email" },
    { password: "short", confirmPassword: "short" },
    { confirmPassword: "does-not-match" },
    { password: "è".repeat(37), confirmPassword: "è".repeat(37) }
  ]) {
    await assert.rejects(createInitialAdmin(client, { ...credentials, ...change }));
  }
});

test("handles simultaneous setup transactions without silently overwriting accounts", async () => {
  await assert.rejects(createInitialAdmin({
    $transaction: async () => { throw { code: "P2034" }; }
  }, credentials), /Run admin:create again/);
});

test("interactive password and confirmation are not echoed", async () => {
  const input = new PassThrough();
  let transcript = "";
  const answers = [
    ["Administrator name: ", credentials.name],
    ["Email: ", credentials.email],
    ["Password (at least 12 characters, hidden): ", credentials.password],
    ["Confirm password (hidden): ", credentials.confirmPassword]
  ];
  const output = new Writable({
    write(chunk, _encoding, callback) {
      const value = chunk.toString();
      transcript += value;
      const next = answers[0];
      if (next && value.includes(next[0])) {
        answers.shift();
        setImmediate(() => input.write(`${next[1]}\r`));
      }
      callback();
    }
  });
  try {
    assert.deepEqual(await promptAdmin(input, output), credentials);
    assert.equal(transcript.includes(credentials.password), false);
  } finally {
    input.destroy();
    output.destroy();
  }
});

test("interactive setup can be cancelled without waiting for more input", async () => {
  const input = new PassThrough();
  const output = new Writable({
    write(_chunk, _encoding, callback) { callback(); }
  });
  try {
    const pending = promptAdmin(input, output);
    setImmediate(() => input.write("\x03"));
    await assert.rejects(pending, { name: "AbortError" });
  } finally {
    input.destroy();
    output.destroy();
  }
});

test("CLI refuses non-interactive input before attempting a database connection", () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL("./create-admin.mjs", import.meta.url))], {
    env: { ...process.env, DATABASE_URL: "postgresql://invalid:invalid@127.0.0.1:1/invalid" },
    input: "",
    encoding: "utf8"
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /interactive terminal is required/);
  assert.doesNotMatch(result.stderr, /invalid:invalid|127\.0\.0\.1/);
});
