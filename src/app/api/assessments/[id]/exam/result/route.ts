import { NextResponse } from "next/server";
import { jsonError, requireStudentAssessmentMember } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import {
  sanitizeQuestionForStudent,
  type ExamQuestionTypeValue,
} from "@/lib/validations/exams";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const member = await requireStudentAssessmentMember(id);
  if (!member.ok) return member.response;

  const { assessment, subject, enrollment } = member.data;

  const exam = await db.examConfig.findUnique({
    where: { assessmentId: id },
    include: {
      questions: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      },
      attempts: {
        where: { enrollmentId: enrollment.id },
        orderBy: [{ attemptNumber: "desc" }],
        include: {
          responses: true,
        },
      },
    },
  });

  if (!exam) {
    return jsonError("Exam not found.", 404, "ERR_EXAM_NOT_FOUND");
  }

  const resultsReleased = Boolean(exam.resultsReleasedAt);
  const answerKeyReleased = resultsReleased && exam.answerKeyReleased;

  const attempts = exam.attempts.map((att) => {
    const responseMap = new Map(att.responses.map((r) => [r.questionId, r]));
    return {
      id: att.id,
      attemptNumber: att.attemptNumber,
      status: att.status,
      startedAt: att.startedAt,
      submittedAt: att.submittedAt,
      score:
        resultsReleased && att.totalScore !== null
          ? Number(att.totalScore)
          : null,
      autoScore:
        resultsReleased && att.autoScore !== null
          ? Number(att.autoScore)
          : null,
      manualScore:
        resultsReleased && att.manualScore !== null
          ? Number(att.manualScore)
          : null,
      items: resultsReleased
        ? exam.questions.map((q) => {
            const resp = responseMap.get(q.id);
            const sanitized = sanitizeQuestionForStudent({
              id: q.id,
              type: q.type as ExamQuestionTypeValue,
              prompt: q.prompt,
              points: q.points,
              sortOrder: q.sortOrder,
              configJson: q.configJson,
            });
            return {
              question: sanitized,
              studentAnswer: resp?.answerJson ?? null,
              awardedPoints:
                resp && resp.awardedPoints !== null
                  ? Number(resp.awardedPoints)
                  : null,
              needsManualReview: resp?.needsManualReview ?? false,
              teacherFeedback: resp?.teacherFeedback ?? null,
              ...(answerKeyReleased ? { answerKey: q.configJson } : {}),
            };
          })
        : [],
    };
  });

  return NextResponse.json({
    assessment: {
      id: assessment.id,
      title: assessment.title,
      maxScore: Number(assessment.maxScore),
      subjectId: subject.id,
      subjectCode: subject.code,
      subjectTitle: subject.title,
    },
    exam: {
      id: exam.id,
      maxAttempts: exam.maxAttempts,
      scorePolicy: exam.scorePolicy,
      resultsReleasedAt: exam.resultsReleasedAt,
      answerKeyReleased,
    },
    attempts,
  });
}
