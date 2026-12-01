import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { round2 } from "@/lib/grading/computeStanding";
import type {
  ExamQuestionTypeValue,
  IntegrityEvent,
} from "@/lib/validations/exams";
import {
  computeAttemptScoreSummary,
  gradeQuestionResponse,
} from "./auto-grader";

export const EXAM_GRACE_WINDOW_MS = 60_000;
export const MAX_STORED_INTEGRITY_EVENTS = 300;

/**
 * Recomputes Assessment.maxScore from the sum of its ExamQuestion points.
 */
export async function syncAssessmentMaxScore(
  tx: Prisma.TransactionClient,
  assessmentId: string,
  examId: string
): Promise<number> {
  const questions = await tx.examQuestion.findMany({
    where: { examId },
    select: { points: true },
  });
  const totalPoints = round2(
    questions.reduce((acc, q) => acc + Number(q.points), 0)
  );
  const nextMax = totalPoints > 0 ? totalPoints : 1;

  await tx.assessment.update({
    where: { id: assessmentId },
    data: { maxScore: nextMax },
  });

  return nextMax;
}

/**
 * Synchronizes a student's finalized ExamAttempt score into AssessmentScore
 * according to ExamConfig.scorePolicy while preserving existing bonusPoints.
 */
export async function syncExamScoreToGradebook(
  tx: Prisma.TransactionClient,
  examId: string,
  enrollmentId: string,
  actorTeacherId?: string | null
): Promise<void> {
  const exam = await tx.examConfig.findUnique({
    where: { id: examId },
    select: {
      id: true,
      assessmentId: true,
      scorePolicy: true,
    },
  });
  if (!exam) return;

  const finalizedAttempts = await tx.examAttempt.findMany({
    where: {
      examId,
      enrollmentId,
      status: { in: ["SUBMITTED", "GRADED"] },
    },
    orderBy: [{ attemptNumber: "desc" }],
    select: {
      id: true,
      attemptNumber: true,
      status: true,
      totalScore: true,
      submittedAt: true,
    },
  });

  if (finalizedAttempts.length === 0) {
    return;
  }

  let selected = finalizedAttempts[0]!;
  if (exam.scorePolicy === "HIGHEST") {
    const gradedAttempts = finalizedAttempts.filter(
      (a) => a.status === "GRADED" && a.totalScore !== null
    );
    if (gradedAttempts.length > 0) {
      selected = gradedAttempts.reduce((best, curr) =>
        Number(curr.totalScore ?? 0) > Number(best.totalScore ?? 0)
          ? curr
          : best
      );
    }
  }

  if (selected.status !== "GRADED" || selected.totalScore === null) {
    await tx.assessmentScore.upsert({
      where: {
        assessmentId_enrollmentId: {
          assessmentId: exam.assessmentId,
          enrollmentId,
        },
      },
      update: {
        status: "PENDING",
        rawScore: null,
        ...(actorTeacherId ? { updatedByTeacherId: actorTeacherId } : {}),
      },
      create: {
        assessmentId: exam.assessmentId,
        enrollmentId,
        status: "PENDING",
        rawScore: null,
        bonusPoints: 0,
        allowExtraCredit: false,
        ...(actorTeacherId ? { updatedByTeacherId: actorTeacherId } : {}),
      },
    });
    return;
  }

  const rawScore = round2(Number(selected.totalScore));

  await tx.assessmentScore.upsert({
    where: {
      assessmentId_enrollmentId: {
        assessmentId: exam.assessmentId,
        enrollmentId,
      },
    },
    update: {
      status: "GRADED",
      rawScore,
      ...(actorTeacherId ? { updatedByTeacherId: actorTeacherId } : {}),
    },
    create: {
      assessmentId: exam.assessmentId,
      enrollmentId,
      status: "GRADED",
      rawScore,
      bonusPoints: 0,
      allowExtraCredit: false,
      ...(actorTeacherId ? { updatedByTeacherId: actorTeacherId } : {}),
    },
  });
}

/**
 * Merges newly synced client activity events into the capped JSON event log
 * and computes incremental summary counters.
 */
export function appendIntegrityEvents(
  existingJson: unknown,
  incomingEvents: IntegrityEvent[]
): {
  events: IntegrityEvent[];
  tabSwitchDelta: number;
  awaySecondsDelta: number;
  pasteDelta: number;
} {
  const existing = Array.isArray(existingJson)
    ? (existingJson as IntegrityEvent[])
    : [];

  let tabSwitchDelta = 0;
  let awaySecondsDelta = 0;
  let pasteDelta = 0;

  for (const ev of incomingEvents) {
    if (ev.type === "TAB_HIDDEN" || ev.type === "WINDOW_BLUR") {
      tabSwitchDelta += 1;
    }
    if (
      (ev.type === "TAB_VISIBLE" || ev.type === "WINDOW_FOCUS") &&
      typeof ev.awaySeconds === "number" &&
      Number.isFinite(ev.awaySeconds) &&
      ev.awaySeconds > 0
    ) {
      awaySecondsDelta += Math.round(ev.awaySeconds);
    }
    if (ev.type === "PASTE") {
      pasteDelta += 1;
    }
  }

  const combined = [...existing, ...incomingEvents];
  const capped =
    combined.length > MAX_STORED_INTEGRITY_EVENTS
      ? combined.slice(combined.length - MAX_STORED_INTEGRITY_EVENTS)
      : combined;

  return {
    events: capped,
    tabSwitchDelta,
    awaySecondsDelta,
    pasteDelta,
  };
}

/**
 * Finalizes and auto-grades an ExamAttempt inside an active Prisma transaction,
 * creating/updating ExamResponse rows and syncing AssessmentScore.
 */
export async function finalizeAttemptInTransaction(
  tx: Prisma.TransactionClient,
  params: {
    attemptId: string;
    examId: string;
    enrollmentId: string;
    existingDraftAnswers: unknown;
    finalAnswers?: Record<string, unknown>;
    questions: {
      id: string;
      type: ExamQuestionTypeValue;
      points: unknown;
      configJson: unknown;
    }[];
    submittedAt?: Date;
    actorTeacherId?: string | null;
  }
) {
  const baseAnswers =
    params.existingDraftAnswers &&
    typeof params.existingDraftAnswers === "object" &&
    !Array.isArray(params.existingDraftAnswers)
      ? (params.existingDraftAnswers as Record<string, unknown>)
      : {};

  const mergedAnswers: Record<string, unknown> = {
    ...baseAnswers,
    ...(params.finalAnswers ?? {}),
  };

  // Preserve previously manually graded essay points if an attempt was reopened and re-submitted
  const existingResponses = await tx.examResponse.findMany({
    where: { attemptId: params.attemptId },
    select: {
      questionId: true,
      awardedPoints: true,
      teacherFeedback: true,
      needsManualReview: true,
      gradedAt: true,
    },
  });
  const existingMap = new Map(existingResponses.map((r) => [r.questionId, r]));

  const summaryInputs: {
    autoPoints: number | null;
    awardedPoints: number | null;
    needsManualReview: boolean;
  }[] = [];

  const responseRows: {
    questionId: string;
    answerJson: Record<string, unknown>;
    autoPoints: number | null;
    awardedPoints: number | null;
    needsManualReview: boolean;
  }[] = [];

  for (const question of params.questions) {
    const answerPayload = mergedAnswers[question.id] ?? {};
    const grade = gradeQuestionResponse(
      {
        id: question.id,
        type: question.type,
        points: Number(question.points),
        configJson: question.configJson,
      },
      answerPayload
    );

    const prev = existingMap.get(question.id);
    const keepManual =
      question.type === "ESSAY" &&
      prev &&
      !prev.needsManualReview &&
      prev.awardedPoints !== null;

    const awardedPoints = keepManual
      ? Number(prev.awardedPoints)
      : grade.awardedPoints;
    const needsManualReview = keepManual ? false : grade.needsManualReview;

    responseRows.push({
      questionId: question.id,
      answerJson:
        answerPayload && typeof answerPayload === "object"
          ? (answerPayload as Record<string, unknown>)
          : { value: answerPayload },
      autoPoints: grade.autoPoints,
      awardedPoints,
      needsManualReview,
    });

    summaryInputs.push({
      autoPoints: grade.autoPoints,
      awardedPoints,
      needsManualReview,
    });
  }

  if (responseRows.length > 0) {
    if (typeof (tx as { $executeRaw?: unknown }).$executeRaw === "function") {
      const values = responseRows.map(
        (r) =>
          Prisma.sql`(${randomUUID()}::uuid, ${params.attemptId}::uuid, ${r.questionId}::uuid, ${JSON.stringify(r.answerJson)}::jsonb, ${r.autoPoints}::numeric(6,2), ${r.awardedPoints}::numeric(6,2), ${r.needsManualReview}, NOW())`
      );
      await tx.$executeRaw`
        INSERT INTO "ExamResponse" (
          "id",
          "attemptId",
          "questionId",
          "answerJson",
          "autoPoints",
          "awardedPoints",
          "needsManualReview",
          "updatedAt"
        )
        VALUES ${Prisma.join(values)}
        ON CONFLICT ("attemptId", "questionId") DO UPDATE SET
          "answerJson" = EXCLUDED."answerJson",
          "autoPoints" = EXCLUDED."autoPoints",
          "awardedPoints" = EXCLUDED."awardedPoints",
          "needsManualReview" = EXCLUDED."needsManualReview",
          "updatedAt" = NOW()
      `;
    } else {
      for (const r of responseRows) {
        await tx.examResponse.upsert({
          where: {
            attemptId_questionId: {
              attemptId: params.attemptId,
              questionId: r.questionId,
            },
          },
          update: {
            answerJson: r.answerJson as Prisma.InputJsonValue,
            autoPoints: r.autoPoints,
            awardedPoints: r.awardedPoints,
            needsManualReview: r.needsManualReview,
          },
          create: {
            attemptId: params.attemptId,
            questionId: r.questionId,
            answerJson: r.answerJson as Prisma.InputJsonValue,
            autoPoints: r.autoPoints,
            awardedPoints: r.awardedPoints,
            needsManualReview: r.needsManualReview,
          },
        });
      }
    }
  }

  const summary = computeAttemptScoreSummary(summaryInputs);
  const submittedAt = params.submittedAt ?? new Date();

  const updatedAttempt = await tx.examAttempt.update({
    where: { id: params.attemptId },
    data: {
      status: summary.status,
      submittedAt,
      draftAnswersJson: mergedAnswers as Prisma.InputJsonValue,
      autoScore: summary.autoScore,
      manualScore: summary.manualScore,
      totalScore: summary.totalScore,
    },
  });

  await syncExamScoreToGradebook(
    tx,
    params.examId,
    params.enrollmentId,
    params.actorTeacherId
  );

  return { updatedAttempt, summary };
}

/**
 * Clones an ExamConfig and its ExamQuestions onto a newly created Assessment.
 * Resets publication, dates, and release state so the copy starts safely as a draft.
 */
export async function cloneExamConfigInTransaction(
  tx: Prisma.TransactionClient,
  params: {
    sourceAssessmentId: string;
    targetAssessmentId: string;
    targetSubjectId: string;
  }
): Promise<boolean> {
  const sourceExam = await tx.examConfig.findUnique({
    where: { assessmentId: params.sourceAssessmentId },
    include: {
      questions: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      },
    },
  });
  if (!sourceExam) return false;

  const clonedExam = await tx.examConfig.create({
    data: {
      assessmentId: params.targetAssessmentId,
      subjectId: params.targetSubjectId,
      isPublished: false,
      timingMode: sourceExam.timingMode,
      durationMinutes: sourceExam.durationMinutes,
      opensAt: null,
      closesAt: null,
      maxAttempts: sourceExam.maxAttempts,
      scorePolicy: sourceExam.scorePolicy,
      layoutMode: sourceExam.layoutMode,
      shuffleQuestions: sourceExam.shuffleQuestions,
      shuffleOptions: sourceExam.shuffleOptions,
      unlockMode: sourceExam.unlockMode,
      unlockPinHash: sourceExam.unlockPinHash,
      resultsReleasedAt: null,
      answerKeyReleased: false,
    },
  });

  if (sourceExam.questions.length > 0) {
    await tx.examQuestion.createMany({
      data: sourceExam.questions.map((q) => ({
        examId: clonedExam.id,
        type: q.type,
        prompt: q.prompt,
        points: q.points,
        sortOrder: q.sortOrder,
        configJson: q.configJson as Prisma.InputJsonValue,
      })),
    });
  }

  return true;
}
