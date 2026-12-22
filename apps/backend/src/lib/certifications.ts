import { Prisma } from "@prisma/client";
import { getCompletedInteractionIds, getRequiredInteractionCompletion, type H5PEventReference } from "./h5p-progress.js";
import { HttpError } from "./http.js";

export const certificationProgressInclude = {
  user: { select: { id: true, name: true, email: true } },
  video: true,
  course: { select: { id: true, title: true } },
  certification: true
} satisfies Prisma.VideoProgressInclude;

type ProgressRow = Prisma.VideoProgressGetPayload<{ include: typeof certificationProgressInclude }>;

export function completionEvidence(progress: ProgressRow, events: H5PEventReference[]) {
  if (progress.video.contentType !== "VIDEO") {
    const pageCount = progress.video.pageCount ?? 0;
    return {
      percent: pageCount ? Math.min(100, (progress.reachedPage / pageCount) * 100) : 0,
      completed: progress.completed && pageCount > 0 && progress.reachedPage >= pageCount,
      reachedPage: progress.reachedPage,
      pageCount
    };
  }
  const interactions = getRequiredInteractionCompletion(
    progress.video.h5pConfig,
    getCompletedInteractionIds(events, progress.videoId, progress.courseId)
  );
  return {
    percent: interactions?.percent ?? progress.percent,
    completed: progress.completed && (interactions?.completed ?? progress.percent >= 95),
    watchedSeconds: progress.watchedSeconds,
    requiredCheckpoints: interactions?.totalCount ?? 0,
    completedCheckpoints: interactions?.completedCount ?? 0
  };
}

export async function serializeCertificationProgress(client: Prisma.TransactionClient, rows: ProgressRow[]) {
  const events = rows.length ? await client.h5PEvent.findMany({
    where: { OR: rows.map((row) => ({ userId: row.userId, videoId: row.videoId, courseId: row.courseId })) },
    select: { userId: true, videoId: true, courseId: true, interactionId: true }
  }) : [];
  return rows.map((row) => {
    const evidence = completionEvidence(row, events.filter((event) => event.userId === row.userId));
    return {
      id: row.id,
      user: row.user,
      video: { id: row.video.id, title: row.video.title, contentType: row.video.contentType, pageCount: row.video.pageCount },
      course: row.course,
      percent: evidence.percent,
      completed: evidence.completed,
      completedAt: row.completedAt,
      updatedAt: row.updatedAt,
      canCertify: evidence.completed && !row.certification,
      certification: row.certification
    };
  });
}

export async function getTranscript(client: Prisma.TransactionClient, userId: string) {
  const user = await client.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } });
  if (!user) throw new HttpError(404, "User not found");
  const [rows, certifications] = await Promise.all([
    client.videoProgress.findMany({
      where: { userId },
      include: certificationProgressInclude,
      orderBy: { updatedAt: "desc" }
    }),
    client.certification.findMany({ where: { userId }, orderBy: { issuedAt: "desc" } })
  ]);
  return { user, generatedAt: new Date().toISOString(), progress: await serializeCertificationProgress(client, rows), certifications };
}

function csvCell(value: unknown) {
  let text = value == null ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (/^[\s]*[=+\-@]|^[\t\r\n]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function transcriptCsv(transcript: Awaited<ReturnType<typeof getTranscript>>) {
  const rows: unknown[][] = [[
    "Learner", "Email", "Course", "Content", "Type", "Progress (%)", "Status",
    "Completed at", "Certificate ID", "Certified at", "Certified by", "Certified progress (%)",
    "Certified learner", "Certified email", "Certified course", "Certified content", "Certified completion date"
  ]];
  const included = new Set<string>();
  for (const row of transcript.progress) {
    const certificate = row.certification;
    if (certificate) included.add(certificate.id);
    rows.push([
      transcript.user.name, transcript.user.email, row.course?.title ?? "Standalone content",
      row.video.title, row.video.contentType, row.percent,
      certificate ? "Certified" : row.completed ? "Completed, awaiting certification" : "In progress",
      row.completedAt, certificate?.id, certificate?.issuedAt, certificate?.issuedByName, certificate?.percent,
      certificate?.learnerName, certificate?.learnerEmail, certificate?.courseTitle, certificate?.contentTitle, certificate?.completedAt
    ]);
  }
  for (const certificate of transcript.certifications) {
    if (included.has(certificate.id)) continue;
    rows.push([
      certificate.learnerName, certificate.learnerEmail, certificate.courseTitle ?? "Standalone content",
      certificate.contentTitle, certificate.contentType, certificate.percent, "Certified (historical)",
      certificate.completedAt, certificate.id, certificate.issuedAt, certificate.issuedByName, certificate.percent,
      certificate.learnerName, certificate.learnerEmail, certificate.courseTitle, certificate.contentTitle, certificate.completedAt
    ]);
  }
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
