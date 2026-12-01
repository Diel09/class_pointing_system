import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { jsonError, requireStudentAssessmentMember } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import {
  appendIntegrityEvents,
  EXAM_GRACE_WINDOW_MS,
  finalizeAttemptInTransaction,
} from "@/lib/exams/attempt-service";
import {
  submitAttemptSchema,
  type ExamQuestionTypeValue,
} from "@/lib/validations/exams";

const uuidSchema = z.string().uuid();

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; attemptId: string }> }
) {
  const { id, attemptId } = await context.params;
  const member = await requireStudentAssessmentMember(id);
  if (!member.ok) return member.response;

  if (!uuidSchema.safeParse(attemptId).success) {
    return jsonError("Attempt not found.", 404, "ERR_NOT_FOUND");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = submitAttemptSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid submit payload.",
      400,
      "ERR_VALIDATION"
    );
  }

  const attempt = await db.examAttempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: {
        include: {
          questions: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        },
      },
    },
  });

  if (
    !attempt ||
    attempt.exam.assessmentId !== id ||
    attempt.enrollmentId !== member.data.enrollment.id
  ) {
    return jsonError("Attempt not found.", 404, "ERR_NOT_FOUND");
  }

  if (attempt.attemptToken !== parsed.data.attemptToken) {
    return jsonError("Invalid attempt token.", 403, "ERR_INVALID_TOKEN");
  }

  if (attempt.status !== "IN_PROGRESS") {
    return NextResponse.json({
      ok: true,
      alreadySubmitted: true,
      status: attempt.status,
      submittedAt: attempt.submittedAt,
      resultsReleased: Boolean(attempt.exam.resultsReleasedAt),
    });
  }

  const now = new Date();
  const withinGrace =
    now.getTime() <= attempt.expiresAt.getTime() + EXAM_GRACE_WINDOW_MS;

  const mergedIntegrity = appendIntegrityEvents(
    attempt.integrityEventsJson,
    parsed.data.events
  );
  const ipAddress = getClientIp(request);

  const { updatedAttempt } = await db.$transaction(async (tx) => {
    await tx.examAttempt.update({
      where: { id: attempt.id },
      data: {
        integrityEventsJson:
          mergedIntegrity.events as unknown as Prisma.InputJsonValue,
        tabSwitchCount: { increment: mergedIntegrity.tabSwitchDelta },
        totalAwaySeconds: { increment: mergedIntegrity.awaySecondsDelta },
        pasteCount: { increment: mergedIntegrity.pasteDelta },
        lastIp: ipAddress ?? attempt.lastIp,
      },
    });

    const finalized = await finalizeAttemptInTransaction(tx, {
      attemptId: attempt.id,
      examId: attempt.examId,
      enrollmentId: attempt.enrollmentId,
      existingDraftAnswers: attempt.draftAnswersJson,
      // Only accept unsynced final answers if within the 60s network grace window
      finalAnswers: withinGrace ? parsed.data.answers : undefined,
      questions: attempt.exam.questions.map((q) => ({
        id: q.id,
        type: q.type as ExamQuestionTypeValue,
        points: q.points,
        configJson: q.configJson,
      })),
      submittedAt: withinGrace ? now : attempt.expiresAt,
    });

    await recordAuditLog(
      {
        actorUserId: member.data.user.id,
        subjectId: member.data.assessment.subjectId,
        action: "EXAM_ATTEMPT_SUBMITTED",
        targetType: "ExamAttempt",
        targetId: attempt.id,
        afterState: {
          status: finalized.updatedAttempt.status,
          withinGrace,
        },
        ipAddress,
      },
      tx
    );

    return finalized;
  });

  return NextResponse.json({
    ok: true,
    alreadySubmitted: false,
    status: updatedAttempt.status,
    submittedAt: updatedAttempt.submittedAt,
    resultsReleased: Boolean(attempt.exam.resultsReleasedAt),
  });
}
