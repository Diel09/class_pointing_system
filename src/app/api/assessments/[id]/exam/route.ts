import { NextResponse } from "next/server";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { jsonError, requireTeacherAssessmentOwner } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { hashExamPin } from "@/lib/exams/pin";
import { dispatchNotifications } from "@/lib/notifications/dispatch";
import { upsertExamConfigSchema } from "@/lib/validations/exams";

function serializeExamConfig(
  exam: {
    id: string;
    assessmentId: string;
    subjectId: string;
    isPublished: boolean;
    timingMode: string;
    durationMinutes: number;
    opensAt: Date | null;
    closesAt: Date | null;
    maxAttempts: number;
    scorePolicy: string;
    layoutMode: string;
    shuffleQuestions: boolean;
    shuffleOptions: boolean;
    unlockMode: string;
    unlockPinHash: string | null;
    resultsReleasedAt: Date | null;
    answerKeyReleased: boolean;
    createdAt: Date;
    updatedAt: Date;
  },
  questionCount?: number,
  attemptCount?: number
) {
  return {
    id: exam.id,
    assessmentId: exam.assessmentId,
    subjectId: exam.subjectId,
    isPublished: exam.isPublished,
    timingMode: exam.timingMode,
    durationMinutes: exam.durationMinutes,
    opensAt: exam.opensAt,
    closesAt: exam.closesAt,
    maxAttempts: exam.maxAttempts,
    scorePolicy: exam.scorePolicy,
    layoutMode: exam.layoutMode,
    shuffleQuestions: exam.shuffleQuestions,
    shuffleOptions: exam.shuffleOptions,
    unlockMode: exam.unlockMode,
    hasUnlockPin: Boolean(exam.unlockPinHash),
    resultsReleasedAt: exam.resultsReleasedAt,
    answerKeyReleased: exam.answerKeyReleased,
    questionCount: questionCount ?? 0,
    attemptCount: attemptCount ?? 0,
    createdAt: exam.createdAt,
    updatedAt: exam.updatedAt,
  };
}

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
      _count: {
        select: { attempts: true },
      },
    },
  });

  return NextResponse.json({
    assessment: {
      id: assessment.id,
      subjectId: assessment.subjectId,
      title: assessment.title,
      description: assessment.description,
      maxScore: Number(assessment.maxScore),
      isArchived: subject.isArchived,
      subjectCode: subject.code,
      subjectTitle: subject.title,
      subjectSection: subject.section,
    },
    exam: exam
      ? serializeExamConfig(exam, exam.questions.length, exam._count.attempts)
      : null,
    questions:
      exam?.questions.map((q) => ({
        id: q.id,
        examId: q.examId,
        type: q.type,
        prompt: q.prompt,
        points: Number(q.points),
        sortOrder: q.sortOrder,
        configJson: q.configJson,
      })) ?? [],
  });
}

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  if (owner.data.subject.isArchived) {
    return jsonError(
      "Cannot modify exam settings on an archived subject.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }

  const { assessment, subject, user } = owner.data;
  if (assessment.submissionEnabled || assessment.isGroupMode) {
    return jsonError(
      "Disable Drive submissions and Group Mode before enabling Examination Mode.",
      400,
      "ERR_EXAM_MODE_CONFLICT"
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = upsertExamConfigSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid exam configuration.",
      400,
      "ERR_VALIDATION"
    );
  }

  const existing = await db.examConfig.findUnique({
    where: { assessmentId: id },
    include: { _count: { select: { questions: true, attempts: true } } },
  });

  const nextIsPublished = parsed.data.isPublished ?? existing?.isPublished ?? false;
  if (nextIsPublished && (!existing || existing._count.questions === 0)) {
    return jsonError(
      "Add at least one question before publishing this exam.",
      400,
      "ERR_NO_QUESTIONS"
    );
  }

  if (
    parsed.data.unlockMode === "PIN" &&
    !parsed.data.unlockPin &&
    !existing?.unlockPinHash
  ) {
    return jsonError(
      "Enter a 4 to 12 character Exam PIN when PIN unlock is enabled.",
      400,
      "ERR_VALIDATION"
    );
  }

  const ipAddress = getClientIp(request);
  const wasPublished = Boolean(existing?.isPublished);

  const saved = await db.$transaction(async (tx) => {
    const targetId = existing?.id ?? crypto.randomUUID();
    let unlockPinHash = existing?.unlockPinHash ?? null;
    if (parsed.data.unlockMode === "NONE") {
      unlockPinHash = null;
    } else if (parsed.data.unlockPin) {
      unlockPinHash = hashExamPin(targetId, parsed.data.unlockPin);
    }

    const exam = existing
      ? await tx.examConfig.update({
          where: { id: existing.id },
          data: {
            isPublished: nextIsPublished,
            timingMode: parsed.data.timingMode,
            durationMinutes: parsed.data.durationMinutes,
            opensAt: parsed.data.opensAt ? new Date(parsed.data.opensAt) : null,
            closesAt: parsed.data.closesAt ? new Date(parsed.data.closesAt) : null,
            maxAttempts: parsed.data.maxAttempts,
            scorePolicy: parsed.data.scorePolicy,
            layoutMode: parsed.data.layoutMode,
            shuffleQuestions: parsed.data.shuffleQuestions,
            shuffleOptions: parsed.data.shuffleOptions,
            unlockMode: parsed.data.unlockMode,
            unlockPinHash,
          },
        })
      : await tx.examConfig.create({
          data: {
            id: targetId,
            assessmentId: id,
            subjectId: assessment.subjectId,
            isPublished: nextIsPublished,
            timingMode: parsed.data.timingMode,
            durationMinutes: parsed.data.durationMinutes,
            opensAt: parsed.data.opensAt ? new Date(parsed.data.opensAt) : null,
            closesAt: parsed.data.closesAt ? new Date(parsed.data.closesAt) : null,
            maxAttempts: parsed.data.maxAttempts,
            scorePolicy: parsed.data.scorePolicy,
            layoutMode: parsed.data.layoutMode,
            shuffleQuestions: parsed.data.shuffleQuestions,
            shuffleOptions: parsed.data.shuffleOptions,
            unlockMode: parsed.data.unlockMode,
            unlockPinHash,
          },
        });

    await recordAuditLog(
      {
        actorUserId: user.id,
        subjectId: assessment.subjectId,
        action: existing ? "EXAM_CONFIG_UPDATED" : "EXAM_CONFIG_CREATED",
        targetType: "ExamConfig",
        targetId: exam.id,
        afterState: {
          isPublished: exam.isPublished,
          timingMode: exam.timingMode,
          durationMinutes: exam.durationMinutes,
          unlockMode: exam.unlockMode,
        },
        ipAddress,
      },
      tx
    );

    return exam;
  });

  if (!wasPublished && saved.isPublished) {
    const enrollments = await db.subjectEnrollment.findMany({
      where: { subjectId: assessment.subjectId },
      select: { studentId: true },
    });
    if (enrollments.length > 0) {
      await dispatchNotifications(
        enrollments.map((e) => ({
          userId: e.studentId,
          subjectId: assessment.subjectId,
          type: "EXAM_PUBLISHED",
          title: `Exam Published (${subject.code})`,
          body: `${assessment.title} is now configured (${saved.durationMinutes} min).`,
          linkUrl: `/subjects/${assessment.subjectId}`,
        }))
      );
    }
  }

  return NextResponse.json({
    exam: serializeExamConfig(
      saved,
      existing?._count.questions ?? 0,
      existing?._count.attempts ?? 0
    ),
  });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  if (owner.data.subject.isArchived) {
    return jsonError(
      "Cannot modify archived subjects.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }

  const existing = await db.examConfig.findUnique({
    where: { assessmentId: id },
    include: { _count: { select: { attempts: true } } },
  });
  if (!existing) {
    return jsonError("Exam configuration not found.", 404, "ERR_NOT_FOUND");
  }
  if (existing._count.attempts > 0) {
    return jsonError(
      "Cannot disable Examination Mode after students have started attempts.",
      409,
      "ERR_EXAM_HAS_ATTEMPTS"
    );
  }

  const ipAddress = getClientIp(request);
  await db.$transaction(async (tx) => {
    await tx.examConfig.delete({ where: { id: existing.id } });
    await recordAuditLog(
      {
        actorUserId: owner.data.user.id,
        subjectId: owner.data.assessment.subjectId,
        action: "EXAM_CONFIG_DELETED",
        targetType: "ExamConfig",
        targetId: existing.id,
        ipAddress,
      },
      tx
    );
  });

  return NextResponse.json({ ok: true });
}
