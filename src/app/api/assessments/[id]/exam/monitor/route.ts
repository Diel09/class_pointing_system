import { NextResponse } from "next/server";
import { jsonError, requireTeacherAssessmentOwner } from "@/lib/auth/guards";
import { db } from "@/lib/db";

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
    include: { _count: { select: { questions: true } } },
  });
  if (!exam) {
    return jsonError("Exam not found.", 404, "ERR_EXAM_NOT_FOUND");
  }

  const [enrollments, attempts] = await Promise.all([
    db.subjectEnrollment.findMany({
      where: { subjectId: assessment.subjectId },
      orderBy: { student: { fullName: "asc" } },
      select: {
        id: true,
        student: {
          select: {
            id: true,
            fullName: true,
            email: true,
            institutionalId: true,
          },
        },
      },
    }),
    db.examAttempt.findMany({
      where: { examId: exam.id },
      orderBy: [{ attemptNumber: "desc" }],
      select: {
        id: true,
        enrollmentId: true,
        attemptNumber: true,
        status: true,
        startedAt: true,
        expiresAt: true,
        extendedMinutes: true,
        submittedAt: true,
        reopenedCount: true,
        totalScore: true,
        autoScore: true,
        manualScore: true,
        tabSwitchCount: true,
        totalAwaySeconds: true,
        pasteCount: true,
        deviceAnomalyCount: true,
        lastSyncedAt: true,
      },
    }),
  ]);

  const attemptsByEnrollment = new Map<string, typeof attempts>();
  for (const att of attempts) {
    const list = attemptsByEnrollment.get(att.enrollmentId) ?? [];
    list.push(att);
    attemptsByEnrollment.set(att.enrollmentId, list);
  }

  const roster = enrollments.map((enr) => {
    const studentAttempts = attemptsByEnrollment.get(enr.id) ?? [];
    const latest = studentAttempts[0] ?? null;
    return {
      enrollmentId: enr.id,
      student: enr.student,
      attemptCount: studentAttempts.length,
      latestAttempt: latest
        ? {
            id: latest.id,
            attemptNumber: latest.attemptNumber,
            status: latest.status,
            startedAt: latest.startedAt,
            expiresAt: latest.expiresAt,
            extendedMinutes: latest.extendedMinutes,
            submittedAt: latest.submittedAt,
            reopenedCount: latest.reopenedCount,
            totalScore:
              latest.totalScore !== null ? Number(latest.totalScore) : null,
            autoScore:
              latest.autoScore !== null ? Number(latest.autoScore) : null,
            manualScore:
              latest.manualScore !== null ? Number(latest.manualScore) : null,
            tabSwitchCount: latest.tabSwitchCount,
            totalAwaySeconds: latest.totalAwaySeconds,
            pasteCount: latest.pasteCount,
            deviceAnomalyCount: latest.deviceAnomalyCount,
            lastSyncedAt: latest.lastSyncedAt,
          }
        : null,
    };
  });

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
      isPublished: exam.isPublished,
      timingMode: exam.timingMode,
      durationMinutes: exam.durationMinutes,
      opensAt: exam.opensAt,
      closesAt: exam.closesAt,
      maxAttempts: exam.maxAttempts,
      unlockMode: exam.unlockMode,
      resultsReleasedAt: exam.resultsReleasedAt,
      questionCount: exam._count.questions,
    },
    roster,
    serverTime: new Date().toISOString(),
  });
}
