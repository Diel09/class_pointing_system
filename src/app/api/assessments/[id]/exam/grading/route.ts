import { NextResponse } from "next/server";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { jsonError, requireTeacherAssessmentOwner } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { computeAttemptScoreSummary } from "@/lib/exams/auto-grader";
import { syncExamScoreToGradebook } from "@/lib/exams/attempt-service";
import { dispatchNotifications } from "@/lib/notifications/dispatch";
import {
  manualGradeResponsesSchema,
  releaseExamResultsSchema,
} from "@/lib/validations/exams";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  const { assessment, subject } = owner.data;
  const exam = await db.examConfig.findUnique({
    where: { assessmentId: id },
    include: {
      questions: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      },
      attempts: {
        where: { status: { in: ["SUBMITTED", "GRADED"] } },
        orderBy: [{ submittedAt: "desc" }, { attemptNumber: "desc" }],
        include: {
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
      },
    },
  });

  if (!exam) {
    return jsonError("Exam not found.", 404, "ERR_EXAM_NOT_FOUND");
  }

  return NextResponse.json({
    assessment: {
      id: assessment.id,
      title: assessment.title,
      maxScore: Number(assessment.maxScore),
      subjectCode: subject.code,
      subjectSection: subject.section,
      isArchived: subject.isArchived,
    },
    exam: {
      id: exam.id,
      scorePolicy: exam.scorePolicy,
      resultsReleasedAt: exam.resultsReleasedAt,
      answerKeyReleased: exam.answerKeyReleased,
    },
    questions: exam.questions.map((q) => ({
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      points: Number(q.points),
      sortOrder: q.sortOrder,
      configJson: q.configJson,
    })),
    attempts: exam.attempts.map((att) => ({
      id: att.id,
      enrollmentId: att.enrollmentId,
      attemptNumber: att.attemptNumber,
      status: att.status,
      submittedAt: att.submittedAt,
      autoScore: att.autoScore !== null ? Number(att.autoScore) : null,
      manualScore: att.manualScore !== null ? Number(att.manualScore) : null,
      totalScore: att.totalScore !== null ? Number(att.totalScore) : null,
      tabSwitchCount: att.tabSwitchCount,
      totalAwaySeconds: att.totalAwaySeconds,
      pasteCount: att.pasteCount,
      deviceAnomalyCount: att.deviceAnomalyCount,
      student: att.enrollment.student,
      responses: att.responses.map((r) => ({
        id: r.id,
        questionId: r.questionId,
        answerJson: r.answerJson,
        autoPoints: r.autoPoints !== null ? Number(r.autoPoints) : null,
        awardedPoints:
          r.awardedPoints !== null ? Number(r.awardedPoints) : null,
        needsManualReview: r.needsManualReview,
        teacherFeedback: r.teacherFeedback,
      })),
    })),
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  if (owner.data.subject.isArchived) {
    return jsonError(
      "Cannot grade exams on an archived subject.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }

  const exam = await db.examConfig.findUnique({
    where: { assessmentId: id },
    select: { id: true },
  });
  if (!exam) {
    return jsonError("Exam not found.", 404, "ERR_EXAM_NOT_FOUND");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = manualGradeResponsesSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid grading payload.",
      400,
      "ERR_VALIDATION"
    );
  }

  const responseIds = parsed.data.updates.map((u) => u.responseId);
  const existingResponses = await db.examResponse.findMany({
    where: { id: { in: responseIds } },
    include: {
      question: { select: { points: true } },
      attempt: { select: { id: true, examId: true, enrollmentId: true } },
    },
  });

  const byId = new Map(existingResponses.map((r) => [r.id, r]));
  for (const update of parsed.data.updates) {
    const rec = byId.get(update.responseId);
    if (!rec || rec.attempt.examId !== exam.id) {
      return jsonError(
        "One or more exam responses do not belong to this exam.",
        404,
        "ERR_NOT_FOUND"
      );
    }
    if (update.awardedPoints > Number(rec.question.points)) {
      return jsonError(
        `Awarded points (${update.awardedPoints}) cannot exceed question max (${Number(
          rec.question.points
        )}).`,
        400,
        "ERR_VALIDATION"
      );
    }
  }

  const ipAddress = getClientIp(request);
  const now = new Date();

  await db.$transaction(async (tx) => {
    const touchedAttemptIds = new Set<string>();
    const touchedEnrollmentIds = new Set<string>();

    for (const update of parsed.data.updates) {
      const rec = byId.get(update.responseId)!;
      touchedAttemptIds.add(rec.attempt.id);
      touchedEnrollmentIds.add(rec.attempt.enrollmentId);

      await tx.examResponse.update({
        where: { id: rec.id },
        data: {
          awardedPoints: update.awardedPoints,
          ...(update.teacherFeedback !== undefined
            ? { teacherFeedback: update.teacherFeedback || null }
            : {}),
          needsManualReview: false,
          gradedAt: now,
        },
      });
    }

    for (const attemptId of touchedAttemptIds) {
      const allResponses = await tx.examResponse.findMany({
        where: { attemptId },
        select: {
          autoPoints: true,
          awardedPoints: true,
          needsManualReview: true,
        },
      });
      const summary = computeAttemptScoreSummary(
        allResponses.map((r) => ({
          autoPoints: r.autoPoints !== null ? Number(r.autoPoints) : null,
          awardedPoints:
            r.awardedPoints !== null ? Number(r.awardedPoints) : null,
          needsManualReview: r.needsManualReview,
        }))
      );
      await tx.examAttempt.update({
        where: { id: attemptId },
        data: {
          status: summary.status,
          autoScore: summary.autoScore,
          manualScore: summary.manualScore,
          totalScore: summary.totalScore,
        },
      });
    }

    for (const enrollmentId of touchedEnrollmentIds) {
      await syncExamScoreToGradebook(
        tx,
        exam.id,
        enrollmentId,
        owner.data.user.id
      );
    }

    await recordAuditLog(
      {
        actorUserId: owner.data.user.id,
        subjectId: owner.data.assessment.subjectId,
        action: "EXAM_RESPONSES_GRADED",
        targetType: "ExamConfig",
        targetId: exam.id,
        afterState: {
          updatedResponses: parsed.data.updates.length,
          affectedAttempts: touchedAttemptIds.size,
        },
        ipAddress,
      },
      tx
    );
  });

  return NextResponse.json({ ok: true });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  if (owner.data.subject.isArchived) {
    return jsonError(
      "Cannot release results on an archived subject.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }

  const exam = await db.examConfig.findUnique({
    where: { assessmentId: id },
  });
  if (!exam) {
    return jsonError("Exam not found.", 404, "ERR_EXAM_NOT_FOUND");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = releaseExamResultsSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid release payload.",
      400,
      "ERR_VALIDATION"
    );
  }

  const nextResultsReleasedAt =
    parsed.data.releaseResults === true
      ? exam.resultsReleasedAt ?? new Date()
      : parsed.data.releaseResults === false
        ? null
        : exam.resultsReleasedAt;
  const nextAnswerKeyReleased =
    parsed.data.answerKeyReleased !== undefined
      ? parsed.data.answerKeyReleased
      : exam.answerKeyReleased;

  const newlyReleased = !exam.resultsReleasedAt && Boolean(nextResultsReleasedAt);

  const updated = await db.$transaction(async (tx) => {
    const next = await tx.examConfig.update({
      where: { id: exam.id },
      data: {
        resultsReleasedAt: nextResultsReleasedAt,
        answerKeyReleased: nextAnswerKeyReleased,
      },
    });

    await recordAuditLog(
      {
        actorUserId: owner.data.user.id,
        subjectId: owner.data.assessment.subjectId,
        action: "EXAM_RELEASE_UPDATED",
        targetType: "ExamConfig",
        targetId: exam.id,
        afterState: {
          resultsReleasedAt: next.resultsReleasedAt?.toISOString() ?? null,
          answerKeyReleased: next.answerKeyReleased,
        },
        ipAddress: getClientIp(request),
      },
      tx
    );

    return next;
  });

  if (newlyReleased) {
    const attempts = await db.examAttempt.findMany({
      where: { examId: exam.id, status: { in: ["SUBMITTED", "GRADED"] } },
      select: {
        enrollment: { select: { studentId: true } },
      },
    });
    const studentIds = Array.from(
      new Set(attempts.map((a) => a.enrollment.studentId))
    );
    if (studentIds.length > 0) {
      await dispatchNotifications(
        studentIds.map((studentId) => ({
          userId: studentId,
          subjectId: owner.data.assessment.subjectId,
          type: "EXAM_RESULTS_RELEASED",
          title: `Exam Results Released (${owner.data.subject.code})`,
          body: `Results for "${owner.data.assessment.title}" are now available.`,
          linkUrl: `/subjects/${owner.data.assessment.subjectId}/exams/${id}/result`,
        }))
      );
    }
  }

  return NextResponse.json({
    resultsReleasedAt: updated.resultsReleasedAt,
    answerKeyReleased: updated.answerKeyReleased,
  });
}
