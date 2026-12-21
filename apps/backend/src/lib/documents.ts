import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { env } from "../config/env.js";
import { HttpError } from "./http.js";

const run = promisify(execFile);
const options = { timeout: 120_000, maxBuffer: 1024 * 1024 };

export async function renderDocument(inputPath: string, extension: string) {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "lms-document-"));
  const directory = randomUUID();
  const outputDir = path.resolve(env.UPLOAD_DIR, directory);
  try {
    let pdfPath = inputPath;
    if (extension !== ".pdf") {
      const presentation = path.join(workDir, `presentation${extension}`);
      await rename(inputPath, presentation);
      await run("libreoffice", [
        `-env:UserInstallation=${pathToFileURL(path.join(workDir, "profile")).href}`,
        "--headless", "--convert-to", "pdf", "--outdir", workDir, presentation
      ], options);
      pdfPath = path.join(workDir, "presentation.pdf");
    }
    const { stdout } = await run("pdfinfo", [pdfPath], options);
    const pageCount = Number(/^Pages:\s+(\d+)\s*$/m.exec(stdout)?.[1]);
    if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 500) {
      throw new HttpError(400, "Documents must have between 1 and 500 pages");
    }
    await mkdir(outputDir, { recursive: false });
    await run("pdftoppm", ["-png", "-r", "100", pdfPath, path.join(outputDir, "page")], options);
    return { sourceUrl: `/uploads/${directory}/page`, pageCount };
  } catch (error) {
    await rm(outputDir, { recursive: true, force: true });
    if (error instanceof HttpError) throw error;
    console.error("Document conversion failed", error);
    throw new HttpError(400, "Unable to process document. Check that the file is valid and not password protected.");
  } finally {
    await rm(workDir, { recursive: true, force: true });
    await rm(inputPath, { force: true });
  }
}
