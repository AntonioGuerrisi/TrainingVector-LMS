import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

const scriptPath = fileURLToPath(import.meta.url);
const backendDir = path.resolve(path.dirname(scriptPath), "..");

export function loadPrismaEnvironment(rootDir, appDir, environment = process.env) {
  for (const directory of [rootDir, appDir, process.cwd()]) {
    config({ path: path.join(directory, ".env"), processEnv: environment });
  }
  environment.DATABASE_URL ??= "postgresql://lms:lms@localhost:5432/lms?schema=public";
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  loadPrismaEnvironment(path.resolve(backendDir, "../.."), backendDir);
  const require = createRequire(import.meta.url);
  const result = spawnSync(process.execPath, [require.resolve("prisma/build/index.js"), ...process.argv.slice(2)], {
    cwd: backendDir,
    stdio: "inherit"
  });
  if (result.error) {
    console.error("Unable to start Prisma:", result.error.message);
  }
  process.exitCode = result.status ?? 1;
}
