import { NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import {
  jsonError,
  requireSubjectInstructor,
  requireTeacherAssessmentOwner,
} from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { cloneExamConfigInTransaction } from "@/lib/exams/attempt-service";

const cloneExamSchema = z.object({
  targetSubjectId: z.string().uuid("Select a valid target subject."),
  targetCategoryId: z.string().uuid("Select a valid target grade category."),
  title: z.string().trim().min(2).max(120).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  const sourceExam = await db.examConfig.findUnique({
    where: { assessmentId: id },
    select: { id: true },
  });
  if (!sourceExam) {
    return jsonError(
      "Source assessment does not have Examination Mode enabled.",
      404,
      "ERR_EXAM_NOT_FOUND"
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = cloneExamSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid clone request.",
      400,
      "ERR_VALIDATION"
    );
  }

  const targetInstructor = await requireSubjectInstructor(
    parsed.data.targetSubjectId
  );
  if (!targetInstructor.ok) return targetInstructor.response;
  if (targetInstructor.data.subject.isArchived) {
    return jsonError(
      "Cannot clone exams into an archived subject.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }

  const category = await db.gradeCategory.findUnique({
    where: { id: parsed.data.targetCategoryId },
  });
  if (!category || category.subjectId !== parsed.data.targetSubjectId) {
    return jsonError(
      "Target grade category not found in the selected subject.",
      404,
      "ERR_CATEGORY_NOT_FOUND"
    );
  }
  if (category.categoryType !== "ASSESSMENT") {
    return jsonError(
      "Exams can only be placed in Assessment-type categories.",
      400,
      "ERR_INVALID_CATEGORY_TYPE"
    );
  }

  const sourceAssessment = owner.data.assessment;
  const clonedTitle = parsed.data.title || `${sourceAssessment.title} (Copy)`;
  const ipAddress = getClientIp(request);

  const createdAssessment = await db.$transaction(async (tx) => {
    const targetAssessment = await tx.assessment.create({
      data: {
        subjectId: parsed.data.targetSubjectId,
        categoryId: category.id,
        title: clonedTitle,
        description: sourceAssessment.description,
        maxScore: sourceAssessment.maxScore,
        assessmentDate: null,
        submissionEnabled: false,
        isGroupMode: false,
      },
    });

    await cloneExamConfigInTransaction(tx, {
      sourceAssessmentId: id,
      targetAssessmentId: targetAssessment.id,
      targetSubjectId: parsed.data.targetSubjectId,
    });

    await recordAuditLog(
      {
        actorUserId: owner.data.user.id,
        subjectId: parsed.data.targetSubjectId,
        action: "EXAM_CLONED",
        targetType: "Assessment",
        targetId: targetAssessment.id,
        beforeState: { sourceAssessmentId: id },
        afterState: {
          title: targetAssessment.title,
          targetSubjectId: parsed.data.targetSubjectId,
        },
        ipAddress,
      },
      tx
    );

    return targetAssessment;
  });

  return NextResponse.json(
    {
      assessmentId: createdAssessment.id,
      subjectId: createdAssessment.subjectId,
      title: createdAssessment.title,
    },
    { status: 201 }
  );
}
