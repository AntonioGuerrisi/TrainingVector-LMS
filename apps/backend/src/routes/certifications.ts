import { Router } from "express";
import { Prisma, Role } from "@prisma/client";
import { z } from "zod";
import { certificationProgressInclude, completionEvidence, getTranscript, transcriptCsv } from "../lib/certifications.js";
import { isPrivileged } from "../lib/course-access.js";
import { asyncHandler, HttpError } from "../lib/http.js";
import { prisma } from "../lib/prisma.js";
import { authenticate, authorize, type AuthedRequest } from "../middleware/auth.js";

const router = Router();
router.use(authenticate);
router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

router.post(
  "/",
  authorize(Role.PROFESSOR, Role.ADMIN),
  asyncHandler<AuthedRequest>(async (req, res) => {
    const { progressId } = z.object({ progressId: z.string().min(1) }).parse(req.body);
    try {
      const certification = await prisma.$transaction(async (transaction) => {
        const progress = await transaction.videoProgress.findUnique({
          where: { id: progressId },
          include: certificationProgressInclude
        });
        if (!progress) throw new HttpError(404, "Progress not found");
        if (progress.certification) return progress.certification;
        const events = await transaction.h5PEvent.findMany({
          where: { userId: progress.userId, videoId: progress.videoId, courseId: progress.courseId },
          select: { videoId: true, courseId: true, interactionId: true }
        });
        const evidence = completionEvidence(progress, events);
        if (!evidence.completed) throw new HttpError(409, "Content and all required checkpoints must be completed before certification");
        return transaction.certification.create({
          data: {
            progressId,
            userId: progress.userId,
            issuedById: req.user.id,
            learnerName: progress.user.name,
            learnerEmail: progress.user.email,
            contentTitle: progress.video.title,
            courseTitle: progress.course?.title,
            contentType: progress.video.contentType,
            percent: evidence.percent,
            completedAt: progress.completedAt,
            issuedByName: req.user.name,
            evidence: {
              ...evidence,
              videoId: progress.videoId,
              courseId: progress.courseId,
              progressUpdatedAt: progress.updatedAt.toISOString()
            }
          }
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      res.json({ certification });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const certification = await prisma.certification.findUnique({ where: { progressId } });
        if (certification) {
          res.json({ certification });
          return;
        }
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
        throw new HttpError(409, "Progress changed during certification. Refresh and try again.");
      }
      throw error;
    }
  })
);

function assertTranscriptAccess(req: AuthedRequest) {
  if (!isPrivileged(req.user.role) && req.params.userId !== req.user.id) {
    throw new HttpError(403, "You can only view your own transcript");
  }
}

router.get(
  "/transcripts/:userId",
  asyncHandler<AuthedRequest>(async (req, res) => {
    assertTranscriptAccess(req);
    const transcript = await prisma.$transaction((transaction) => getTranscript(transaction, req.params.userId), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead
    });
    res.json({ transcript });
  })
);

router.get(
  "/transcripts/:userId/export",
  asyncHandler<AuthedRequest>(async (req, res) => {
    assertTranscriptAccess(req);
    const transcript = await prisma.$transaction((transaction) => getTranscript(transaction, req.params.userId), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead
    });
    res.type("text/csv");
    res.attachment(`transcript-${encodeURIComponent(transcript.user.id)}.csv`);
    res.send(transcriptCsv(transcript));
  })
);

export { router as certificationsRouter };
