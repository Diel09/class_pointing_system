import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { jsonError, requireTeacherAssessmentOwner } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { syncAssessmentMaxScore } from "@/lib/exams/attempt-service";
import {
  parseQuestionConfigByType,
  updateExamQuestionInputSchema,
  type ExamQuestionTypeValue,
} from "@/lib/validations/exams";

const uuidSchema = z.string().uuid();

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; questionId: string }> }
) {
  const { id, questionId } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  if (owner.data.subject.isArchived) {
    return jsonError(
      "Cannot edit questions on an archived subject.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }
  if (!uuidSchema.safeParse(questionId).success) {
    return jsonError("Question not found.", 404, "ERR_NOT_FOUND");
  }

  const question = await db.examQuestion.findUnique({
    where: { id: questionId },
    include: {
      exam: {
        include: { _count: { select: { attempts: true } } },
      },
    },
  });
  if (!question || question.exam.assessmentId !== id) {
    return jsonError("Question not found.", 404, "ERR_NOT_FOUND");
  }
  if (question.exam._count.attempts > 0) {
    return jsonError(
      "Cannot modify question definitions after students have started attempts.",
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

  const parsed = updateExamQuestionInputSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid question update.",
      400,
      "ERR_VALIDATION"
    );
  }

  const nextType = (parsed.data.type ?? question.type) as ExamQuestionTypeValue;
  const nextRawConfig =
    parsed.data.configJson !== undefined
      ? parsed.data.configJson
      : question.configJson;

  const validatedConfig = parseQuestionConfigByType(nextType, nextRawConfig);
  if (!validatedConfig.ok) {
    return jsonError(validatedConfig.message, 400, "ERR_VALIDATION");
  }

  const result = await db.$transaction(async (tx) => {
    const updated = await tx.examQuestion.update({
      where: { id: questionId },
      data: {
        type: nextType,
        ...(parsed.data.prompt !== undefined ? { prompt: parsed.data.prompt } : {}),
        ...(parsed.data.points !== undefined ? { points: parsed.data.points } : {}),
        configJson: validatedConfig.data as Prisma.InputJsonValue,
      },
    });
    const maxScore = await syncAssessmentMaxScore(tx, id, question.examId);
    return { updated, maxScore };
  });

  return NextResponse.json({
    question: {
      id: result.updated.id,
      examId: result.updated.examId,
      type: result.updated.type,
      prompt: result.updated.prompt,
      points: Number(result.updated.points),
      sortOrder: result.updated.sortOrder,
      configJson: result.updated.configJson,
    },
    maxScore: result.maxScore,
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; questionId: string }> }
) {
  const { id, questionId } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  if (owner.data.subject.isArchived) {
    return jsonError(
      "Cannot delete questions on an archived subject.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }
  if (!uuidSchema.safeParse(questionId).success) {
    return jsonError("Question not found.", 404, "ERR_NOT_FOUND");
  }

  const question = await db.examQuestion.findUnique({
    where: { id: questionId },
    include: {
      exam: {
        include: { _count: { select: { attempts: true } } },
      },
    },
  });
  if (!question || question.exam.assessmentId !== id) {
    return jsonError("Question not found.", 404, "ERR_NOT_FOUND");
  }
  if (question.exam._count.attempts > 0) {
    return jsonError(
      "Cannot delete questions after students have started attempts.",
      409,
      "ERR_EXAM_LOCKED"
    );
  }

  const maxScore = await db.$transaction(async (tx) => {
    await tx.examQuestion.delete({ where: { id: questionId } });
    return syncAssessmentMaxScore(tx, id, question.examId);
  });

  return NextResponse.json({ ok: true, maxScore });
}
