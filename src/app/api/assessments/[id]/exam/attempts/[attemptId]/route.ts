import { NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { jsonError, requireTeacherAssessmentOwner } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { finalizeAttemptInTransaction } from "@/lib/exams/attempt-service";
import {
  attemptControlSchema,
  type ExamQuestionTypeValue,
} from "@/lib/validations/exams";

const uuidSchema = z.string().uuid();

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; attemptId: string }> }
) {
  const { id, attemptId } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  if (!uuidSchema.safeParse(attemptId).success) {
    return jsonError("Attempt not found.", 404, "ERR_NOT_FOUND");
  }

  const attempt = await db.examAttempt.findUnique({
    where: { id: attemptId },
    include: {
      exam: true,
      enrollment: {
        include: {
          student: {
            select: {
              id: true,
              fullName: true,
              email: true,
              institutionalId: true,
            },
          },
        },
      },
      responses: true,
    },
  });

  if (!attempt || attempt.exam.assessmentId !== id) {
    return jsonError("Attempt not found.", 404, "ERR_NOT_FOUND");
  }

  return NextResponse.json({
    attempt: {
      id: attempt.id,
      attemptNumber: attempt.attemptNumber,
      status: attempt.status,
      startedAt: attempt.startedAt,
      expiresAt: attempt.expiresAt,
      extendedMinutes: attempt.extendedMinutes,
      submittedAt: attempt.submittedAt,
      reopenedCount: attempt.reopenedCount,
      autoScore: attempt.autoScore !== null ? Number(attempt.autoScore) : null,
      manualScore:
        attempt.manualScore !== null ? Number(attempt.manualScore) : null,
      totalScore: attempt.totalScore !== null ? Number(attempt.totalScore) : null,
      tabSwitchCount: attempt.tabSwitchCount,
      totalAwaySeconds: attempt.totalAwaySeconds,
      pasteCount: attempt.pasteCount,
      deviceAnomalyCount: attempt.deviceAnomalyCount,
      integrityEvents: Array.isArray(attempt.integrityEventsJson)
        ? attempt.integrityEventsJson
        : [],
      startIp: attempt.startIp,
      lastIp: attempt.lastIp,
      startDeviceHash: attempt.startDeviceHash,
      lastDeviceHash: attempt.lastDeviceHash,
      lastSyncedAt: attempt.lastSyncedAt,
      student: attempt.enrollment.student,
      draftAnswers: attempt.draftAnswersJson,
      responses: attempt.responses.map((r) => ({
        id: r.id,
        questionId: r.questionId,
        answerJson: r.answerJson,
        autoPoints: r.autoPoints !== null ? Number(r.autoPoints) : null,
        awardedPoints:
          r.awardedPoints !== null ? Number(r.awardedPoints) : null,
        needsManualReview: r.needsManualReview,
        teacherFeedback: r.teacherFeedback,
      })),
    },
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; attemptId: string }> }
) {
  const { id, attemptId } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  if (owner.data.subject.isArchived) {
    return jsonError(
      "Cannot modify attempts on an archived subject.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }
  if (!uuidSchema.safeParse(attemptId).success) {
    return jsonError("Attempt not found.", 404, "ERR_NOT_FOUND");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = attemptControlSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid attempt control action.",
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
  if (!attempt || attempt.exam.assessmentId !== id) {
    return jsonError("Attempt not found.", 404, "ERR_NOT_FOUND");
  }

  const ipAddress = getClientIp(request);
  const now = new Date();

  if (parsed.data.action === "EXTEND_TIME") {
    if (attempt.status !== "IN_PROGRESS") {
      return jsonError(
        "Only in-progress attempts can have their timer extended. Use Reopen for submitted attempts.",
        400,
        "ERR_INVALID_STATUS"
      );
    }
    const extraMinutes = parsed.data.extraMinutes;
    const baseMs = Math.max(now.getTime(), attempt.expiresAt.getTime());
    const nextExpiresAt = new Date(
      baseMs + extraMinutes * 60_000
    );

    const updated = await db.$transaction(async (tx) => {
      const att = await tx.examAttempt.update({
        where: { id: attempt.id },
        data: {
          expiresAt: nextExpiresAt,
          extendedMinutes: { increment: extraMinutes },
        },
      });
      await recordAuditLog(
        {
          actorUserId: owner.data.user.id,
          subjectId: owner.data.assessment.subjectId,
          action: "EXAM_ATTEMPT_EXTENDED",
          targetType: "ExamAttempt",
          targetId: attempt.id,
          afterState: {
            extraMinutes,
            expiresAt: nextExpiresAt.toISOString(),
          },
          ipAddress,
        },
        tx
      );
      return att;
    });

    return NextResponse.json({
      attempt: {
        id: updated.id,
        status: updated.status,
        expiresAt: updated.expiresAt,
        extendedMinutes: updated.extendedMinutes,
      },
    });
  }

  if (parsed.data.action === "REOPEN") {
    if (attempt.status === "IN_PROGRESS") {
      return jsonError("Attempt is already in progress.", 400, "ERR_INVALID_STATUS");
    }
    const extraMinutes = parsed.data.extraMinutes;
    const nextExpiresAt = new Date(
      now.getTime() + extraMinutes * 60_000
    );
    const updated = await db.$transaction(async (tx) => {
      const att = await tx.examAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "IN_PROGRESS",
          submittedAt: null,
          expiresAt: nextExpiresAt,
          reopenedCount: { increment: 1 },
          extendedMinutes: { increment: extraMinutes },
        },
      });
      await recordAuditLog(
        {
          actorUserId: owner.data.user.id,
          subjectId: owner.data.assessment.subjectId,
          action: "EXAM_ATTEMPT_REOPENED",
          targetType: "ExamAttempt",
          targetId: attempt.id,
          afterState: {
            extraMinutes,
            expiresAt: nextExpiresAt.toISOString(),
          },
          ipAddress,
        },
        tx
      );
      return att;
    });

    return NextResponse.json({
      attempt: {
        id: updated.id,
        status: updated.status,
        expiresAt: updated.expiresAt,
        reopenedCount: updated.reopenedCount,
      },
    });
  }

  // FORCE_SUBMIT
  if (attempt.status !== "IN_PROGRESS") {
    return jsonError("Attempt is already finalized.", 400, "ERR_INVALID_STATUS");
  }

  const finalized = await db.$transaction(async (tx) => {
    const res = await finalizeAttemptInTransaction(tx, {
      attemptId: attempt.id,
      examId: attempt.examId,
      enrollmentId: attempt.enrollmentId,
      existingDraftAnswers: attempt.draftAnswersJson,
      questions: attempt.exam.questions.map((q) => ({
        id: q.id,
        type: q.type as ExamQuestionTypeValue,
        points: q.points,
        configJson: q.configJson,
      })),
      submittedAt: now,
      actorTeacherId: owner.data.user.id,
    });

    await recordAuditLog(
      {
        actorUserId: owner.data.user.id,
        subjectId: owner.data.assessment.subjectId,
        action: "EXAM_ATTEMPT_FORCE_SUBMITTED",
        targetType: "ExamAttempt",
        targetId: attempt.id,
        afterState: {
          status: res.updatedAttempt.status,
          totalScore: res.summary.totalScore,
        },
        ipAddress,
      },
      tx
    );

    return res;
  });

  return NextResponse.json({
    attempt: {
      id: finalized.updatedAttempt.id,
      status: finalized.updatedAttempt.status,
      submittedAt: finalized.updatedAttempt.submittedAt,
      totalScore: finalized.summary.totalScore,
    },
  });
}
