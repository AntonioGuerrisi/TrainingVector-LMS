import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createServer } from "vite";

test("development serves samael and proxies login, health and training media on the same origin", async () => {
  const requests = [];
  const backend = createHttpServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, method: req.method, authorization: req.headers.authorization, body });
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ status: "ok" }));
  });
  await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const originalPort = process.env.PORT;
  const originalCwd = process.cwd();
  process.env.PORT = String(backend.address().port);
  let vite;
  try {
    process.chdir(path.dirname(fileURLToPath(import.meta.url)));
    vite = await createServer({
      root: path.dirname(fileURLToPath(import.meta.url)),
      server: { host: "127.0.0.1", port: 0 },
      logLevel: "error"
    });
    await vite.listen();
    const base = `http://127.0.0.1:${vite.httpServer.address().port}`;
    const headers = { Host: "samael:5173" };
    const page = await fetch(base, { headers });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /root/);
    const styles = await fetch(`${base}/src/index.css`, { headers });
    assert.equal(styles.status, 200);
    const health = await fetch(`${base}/api/health`, { headers });
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok" });
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "student@example.test", password: "test-password" })
    });
    assert.equal(login.status, 200);
    for (const endpoint of ["/uploads/document/page-1.png", "/demo/lesson.mp4"]) {
      const response = await fetch(`${base}${endpoint}`, {
        headers: { ...headers, Authorization: "Bearer test-token" }
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { status: "ok" });
    }
    assert.deepEqual(requests.map((req) => req.path), [
      "/api/health", "/api/auth/login", "/uploads/document/page-1.png", "/demo/lesson.mp4"
    ]);
    assert.equal(requests[1].method, "POST");
    assert.equal(JSON.parse(requests[1].body).email, "student@example.test");
    assert.equal(requests[2].authorization, "Bearer test-token");
    const config = await vite.transformRequest("/src/lib/config.ts");
    assert.match(config.code, /DEV.*true/);
    assert.match(config.code, /DEV \? ""/);
  } finally {
    if (originalPort === undefined) delete process.env.PORT;
    else process.env.PORT = originalPort;
    await vite?.close();
    process.chdir(originalCwd);
    await new Promise((resolve) => backend.close(resolve));
  }
});
