import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { jsonError, requireTeacherAssessmentOwner } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { syncAssessmentMaxScore } from "@/lib/exams/attempt-service";
import {
  examQuestionInputSchema,
  reorderExamQuestionsSchema,
} from "@/lib/validations/exams";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  if (owner.data.subject.isArchived) {
    return jsonError(
      "Cannot add questions to an archived subject.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }

  const exam = await db.examConfig.findUnique({
    where: { assessmentId: id },
    include: {
      _count: { select: { questions: true, attempts: true } },
    },
  });
  if (!exam) {
    return jsonError(
      "Enable Examination Mode on this assessment first.",
      404,
      "ERR_EXAM_NOT_FOUND"
    );
  }
  if (exam._count.attempts > 0) {
    return jsonError(
      "Cannot add questions after students have already started taking the exam.",
      409,
      "ERR_EXAM_LOCKED"
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = examQuestionInputSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid question payload.",
      400,
      "ERR_VALIDATION"
    );
  }

  const result = await db.$transaction(async (tx) => {
    const question = await tx.examQuestion.create({
      data: {
        examId: exam.id,
        type: parsed.data.type,
        prompt: parsed.data.prompt,
        points: parsed.data.points,
        sortOrder: exam._count.questions,
        configJson: parsed.data.configJson as Prisma.InputJsonValue,
      },
    });
    const maxScore = await syncAssessmentMaxScore(tx, id, exam.id);
    return { question, maxScore };
  });

  return NextResponse.json(
    {
      question: {
        id: result.question.id,
        examId: result.question.examId,
        type: result.question.type,
        prompt: result.question.prompt,
        points: Number(result.question.points),
        sortOrder: result.question.sortOrder,
        configJson: result.question.configJson,
      },
      maxScore: result.maxScore,
    },
    { status: 201 }
  );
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
      "Cannot reorder questions on an archived subject.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }

  const exam = await db.examConfig.findUnique({
    where: { assessmentId: id },
    include: { _count: { select: { attempts: true } } },
  });
  if (!exam) {
    return jsonError("Exam not found.", 404, "ERR_EXAM_NOT_FOUND");
  }
  if (exam._count.attempts > 0) {
    return jsonError(
      "Cannot reorder questions after students have started attempts.",
      409,
      "ERR_EXAM_LOCKED"
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = reorderExamQuestionsSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid question order.",
      400,
      "ERR_VALIDATION"
    );
  }

  const existingQuestions = await db.examQuestion.findMany({
    where: { examId: exam.id },
    select: { id: true },
  });
  const validIds = new Set(existingQuestions.map((q) => q.id));
  if (
    parsed.data.questionIds.length !== validIds.size ||
    parsed.data.questionIds.some((qid) => !validIds.has(qid))
  ) {
    return jsonError(
      "Question ID list must include every question in this exam.",
      400,
      "ERR_VALIDATION"
    );
  }

  await db.$transaction(async (tx) => {
    for (let idx = 0; idx < parsed.data.questionIds.length; idx += 1) {
      await tx.examQuestion.update({
        where: { id: parsed.data.questionIds[idx]! },
        data: { sortOrder: idx },
      });
    }
  });

  return NextResponse.json({ ok: true });
}
