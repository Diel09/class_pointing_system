import { randomBytes } from "crypto";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { jsonError, requireStudentAssessmentMember } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import {
  computeDeviceHash,
  getVerifiedDeviceFromCookie,
} from "@/lib/device/token";
import { getServerEnv } from "@/lib/env";
import {
  EXAM_GRACE_WINDOW_MS,
  finalizeAttemptInTransaction,
} from "@/lib/exams/attempt-service";
import { shuffleArray, verifyExamPin } from "@/lib/exams/pin";
import {
  sanitizeQuestionForStudent,
  startExamSchema,
  type ExamOption,
  type ExamQuestionTypeValue,
} from "@/lib/validations/exams";

function buildOrderedSanitizedQuestions(
  questions: {
    id: string;
    type: string;
    prompt: string;
    points: unknown;
    sortOrder: number;
    configJson: unknown;
  }[],
  questionOrder: string[],
  optionOrders: Record<string, string[]>
) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const ordered = [];
  for (const qid of questionOrder) {
    const q = byId.get(qid);
    if (q) {
      ordered.push(
        sanitizeQuestionForStudent(
          {
            id: q.id,
            type: q.type as ExamQuestionTypeValue,
            prompt: q.prompt,
            points: q.points,
            sortOrder: q.sortOrder,
            configJson: q.configJson,
          },
          optionOrders[q.id]
        )
      );
      byId.delete(qid);
    }
  }
  for (const leftover of byId.values()) {
    ordered.push(
      sanitizeQuestionForStudent(
        {
          id: leftover.id,
          type: leftover.type as ExamQuestionTypeValue,
          prompt: leftover.prompt,
          points: leftover.points,
          sortOrder: leftover.sortOrder,
          configJson: leftover.configJson,
        },
        optionOrders[leftover.id]
      )
    );
  }
  return ordered;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const member = await requireStudentAssessmentMember(id);
  if (!member.ok) return member.response;

  const { assessment, subject, enrollment, user } = member.data;
  if (subject.isArchived) {
    return jsonError(
      "This subject is archived and no longer accepts exam attempts.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }

  let body: unknown = {};
  try {
    const text = await request.text();
    if (text.trim()) {
      body = JSON.parse(text);
    }
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = startExamSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid exam start payload.",
      400,
      "ERR_VALIDATION"
    );
  }

  const exam = await db.examConfig.findUnique({
    where: { assessmentId: id },
    include: {
      questions: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      },
    },
  });

  if (!exam || !exam.isPublished || exam.questions.length === 0) {
    return jsonError(
      "This exam is not currently published.",
      404,
      "ERR_EXAM_UNAVAILABLE"
    );
  }

  const now = new Date();
  if (exam.opensAt && now.getTime() < exam.opensAt.getTime()) {
    return jsonError(
      `This exam opens at ${exam.opensAt.toISOString()}.`,
      403,
      "ERR_EXAM_NOT_OPEN"
    );
  }

  if (exam.unlockMode === "PIN") {
    if (!exam.unlockPinHash) {
      return jsonError(
        "Exam PIN is not configured by the teacher.",
        500,
        "ERR_PIN_UNCONFIGURED"
      );
    }
    const providedPin = parsed.data.pin ?? "";
    if (!providedPin || !verifyExamPin(exam.id, providedPin, exam.unlockPinHash)) {
      return jsonError(
        "Invalid or missing Exam PIN.",
        403,
        "ERR_INVALID_PIN"
      );
    }
  }

  const ipAddress = getClientIp(request);
  const deviceCookie = await getVerifiedDeviceFromCookie();
  const env = getServerEnv();
  const deviceHash = deviceCookie
    ? computeDeviceHash(deviceCookie.deviceId, env.DEVICE_PEPPER)
    : null;

  let attempts = await db.examAttempt.findMany({
    where: { examId: exam.id, enrollmentId: enrollment.id },
    orderBy: [{ attemptNumber: "desc" }],
  });

  // Auto-finalize stale IN_PROGRESS attempt if its grace window has already elapsed
  const activeAttempt = attempts.find((a) => a.status === "IN_PROGRESS");
  if (
    activeAttempt &&
    now.getTime() > activeAttempt.expiresAt.getTime() + EXAM_GRACE_WINDOW_MS
  ) {
    await db.$transaction((tx) =>
      finalizeAttemptInTransaction(tx, {
        attemptId: activeAttempt.id,
        examId: exam.id,
        enrollmentId: enrollment.id,
        existingDraftAnswers: activeAttempt.draftAnswersJson,
        questions: exam.questions.map((q) => ({
          id: q.id,
          type: q.type as ExamQuestionTypeValue,
          points: q.points,
          configJson: q.configJson,
        })),
        submittedAt: activeAttempt.expiresAt,
      })
    );
    attempts = await db.examAttempt.findMany({
      where: { examId: exam.id, enrollmentId: enrollment.id },
      orderBy: [{ attemptNumber: "desc" }],
    });
  }

  const resumable = attempts.find((a) => a.status === "IN_PROGRESS");
  if (resumable) {
    const qOrder = Array.isArray(resumable.questionOrderJson)
      ? (resumable.questionOrderJson as string[])
      : exam.questions.map((q) => q.id);
    const optOrders =
      resumable.optionOrdersJson &&
      typeof resumable.optionOrdersJson === "object" &&
      !Array.isArray(resumable.optionOrdersJson)
        ? (resumable.optionOrdersJson as Record<string, string[]>)
        : {};

    return NextResponse.json({
      assessment: {
        id: assessment.id,
        title: assessment.title,
        description: assessment.description,
        maxScore: Number(assessment.maxScore),
        subjectCode: subject.code,
        subjectTitle: subject.title,
      },
      exam: {
        id: exam.id,
        timingMode: exam.timingMode,
        durationMinutes: exam.durationMinutes,
        layoutMode: exam.layoutMode,
        maxAttempts: exam.maxAttempts,
      },
      attempt: {
        id: resumable.id,
        attemptNumber: resumable.attemptNumber,
        attemptToken: resumable.attemptToken,
        startedAt: resumable.startedAt,
        expiresAt: resumable.expiresAt,
        draftAnswers: resumable.draftAnswersJson ?? {},
      },
      questions: buildOrderedSanitizedQuestions(
        exam.questions,
        qOrder,
        optOrders
      ),
      serverTime: now.toISOString(),
      resumed: true,
    });
  }

  if (exam.closesAt && now.getTime() >= exam.closesAt.getTime()) {
    return jsonError(
      "This exam window has already closed.",
      403,
      "ERR_EXAM_CLOSED"
    );
  }

  if (attempts.length >= exam.maxAttempts) {
    return jsonError(
      `You have already used all ${exam.maxAttempts} allowed attempt(s).`,
      409,
      "ERR_MAX_ATTEMPTS"
    );
  }

  const nextAttemptNumber = (attempts[0]?.attemptNumber ?? 0) + 1;
  const durationDeadlineMs = now.getTime() + exam.durationMinutes * 60_000;
  const expiresAtMs =
    exam.timingMode === "SYNCHRONIZED" && exam.closesAt
      ? exam.closesAt.getTime()
      : exam.closesAt
        ? Math.min(durationDeadlineMs, exam.closesAt.getTime())
        : durationDeadlineMs;

  if (expiresAtMs <= now.getTime()) {
    return jsonError(
      "Not enough time remains in the exam window to start a new attempt.",
      403,
      "ERR_EXAM_CLOSED"
    );
  }

  const rawQuestionIds = exam.questions.map((q) => q.id);
  const questionOrder = exam.shuffleQuestions
    ? shuffleArray(rawQuestionIds)
    : rawQuestionIds;

  const optionOrders: Record<string, string[]> = {};
  for (const q of exam.questions) {
    if (q.type === "MCQ_SINGLE" || q.type === "MCQ_MULTI") {
      const opts = Array.isArray((q.configJson as { options?: unknown })?.options)
        ? ((q.configJson as { options: ExamOption[] }).options)
        : [];
      const optIds = opts.map((o) => o.id);
      optionOrders[q.id] = exam.shuffleOptions ? shuffleArray(optIds) : optIds;
    }
  }

  const attemptToken = randomBytes(24).toString("hex");
  const expiresAt = new Date(expiresAtMs);

  const createdAttempt = await db.$transaction(async (tx) => {
    const att = await tx.examAttempt.create({
      data: {
        examId: exam.id,
        enrollmentId: enrollment.id,
        attemptNumber: nextAttemptNumber,
        attemptToken,
        status: "IN_PROGRESS",
        startedAt: now,
        expiresAt,
        questionOrderJson: questionOrder as Prisma.InputJsonValue,
        optionOrdersJson: optionOrders as Prisma.InputJsonValue,
        draftAnswersJson: {},
        integrityEventsJson: [],
        startIp: ipAddress,
        lastIp: ipAddress,
        startDeviceHash: deviceHash,
        lastDeviceHash: deviceHash,
      },
    });

    await recordAuditLog(
      {
        actorUserId: user.id,
        subjectId: assessment.subjectId,
        action: "EXAM_ATTEMPT_STARTED",
        targetType: "ExamAttempt",
        targetId: att.id,
        afterState: {
          attemptNumber: nextAttemptNumber,
          expiresAt: expiresAt.toISOString(),
        },
        ipAddress,
      },
      tx
    );

    return att;
  });

  return NextResponse.json(
    {
      assessment: {
        id: assessment.id,
        title: assessment.title,
        description: assessment.description,
        maxScore: Number(assessment.maxScore),
        subjectCode: subject.code,
        subjectTitle: subject.title,
      },
      exam: {
        id: exam.id,
        timingMode: exam.timingMode,
        durationMinutes: exam.durationMinutes,
        layoutMode: exam.layoutMode,
        maxAttempts: exam.maxAttempts,
      },
      attempt: {
        id: createdAttempt.id,
        attemptNumber: createdAttempt.attemptNumber,
        attemptToken: createdAttempt.attemptToken,
        startedAt: createdAttempt.startedAt,
        expiresAt: createdAttempt.expiresAt,
        draftAnswers: {},
      },
      questions: buildOrderedSanitizedQuestions(
        exam.questions,
        questionOrder,
        optionOrders
      ),
      serverTime: now.toISOString(),
      resumed: false,
    },
    { status: 201 }
  );
}
