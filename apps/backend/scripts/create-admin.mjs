import { Writable } from "node:stream";
import { createInterface } from "node:readline/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient, Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { loadPrismaEnvironment } from "./prisma.mjs";

const adminSchema = z.object({
  name: z.string().trim().min(2, "Name must contain at least 2 characters"),
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(12, "Password must contain at least 12 characters").refine(
    (value) => Buffer.byteLength(value, "utf8") <= 72,
    "Password must not exceed 72 UTF-8 bytes"
  ),
  confirmPassword: z.string()
}).refine((value) => value.password === value.confirmPassword, "Passwords do not match");

export class AdminSetupError extends Error {}

export async function assertNoAdmin(client) {
  if (await client.user.count({ where: { role: Role.ADMIN } })) {
    throw new AdminSetupError("An administrator already exists. Sign in with that account to manage users.");
  }
}

export async function createInitialAdmin(client, input) {
  const parsed = adminSchema.safeParse(input);
  if (!parsed.success) {
    throw new AdminSetupError(parsed.error.issues.map((issue) => issue.message).join(". "));
  }
  const { name, email, password } = parsed.data;
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    return await client.$transaction(async (transaction) => {
      await assertNoAdmin(transaction);
      return transaction.user.create({
        data: { name, email, passwordHash, role: Role.ADMIN },
        select: { id: true, name: true, email: true, role: true }
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (error?.code === "P2002") {
      throw new AdminSetupError("That email address already belongs to a user. No account was changed.");
    }
    if (error?.code === "P2034") {
      throw new AdminSetupError("Another process changed the user directory. Run admin:create again.");
    }
    throw error;
  }
}

export async function promptAdmin(input = process.stdin, output = process.stderr) {
  let hidden = false;
  const writer = new Writable({
    write(chunk, encoding, callback) {
      if (!hidden) output.write(chunk, encoding);
      callback();
    }
  });
  const reader = createInterface({ input, output: writer, terminal: true, historySize: 0 });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  reader.on("SIGINT", cancel);
  reader.on("close", cancel);
  async function ask(prompt, secret = false) {
    if (secret) output.write(prompt);
    hidden = secret;
    try {
      return await reader.question(secret ? "" : prompt, { signal: controller.signal });
    } finally {
      hidden = false;
      if (secret) output.write("\n");
    }
  }
  try {
    const name = await ask("Administrator name: ");
    const email = await ask("Email: ");
    const password = await ask("Password (at least 12 characters, hidden): ", true);
    const confirmPassword = await ask("Confirm password (hidden): ", true);
    return { name, email, password, confirmPassword };
  } finally {
    reader.close();
    writer.end();
  }
}

async function main() {
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw new AdminSetupError("An interactive terminal is required. With Docker, use: docker compose exec backend npm run admin:create");
  }
  const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  loadPrismaEnvironment(path.resolve(backendDir, "../.."), backendDir);
  const client = new PrismaClient();
  try {
    await assertNoAdmin(client);
    console.log("Create the first administrator. No demo data will be added.");
    const input = await promptAdmin();
    const admin = await createInitialAdmin(client, input);
    console.log(`Administrator created: ${admin.email}. You can now sign in.`);
  } finally {
    await client.$disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    if (error?.name === "AbortError") {
      console.error("Setup cancelled. No administrator was created.");
    } else if (error instanceof AdminSetupError) {
      console.error(error.message);
    } else {
      console.error("Administrator setup failed. Check DATABASE_URL, database availability and that npm run db:push has been applied.");
    }
    process.exitCode = 1;
  });
}
