import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

const getCurrentUserMock = vi.fn();

vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: getCurrentUserMock,
}));

vi.mock("@/lib/device/token", () => ({
  getVerifiedDeviceFromCookie: vi.fn(async () => null),
  computeDeviceHash: vi.fn(() => "mock-device-hash"),
}));

describe("Examination Mode Lifecycle Integration (Real PostgreSQL)", () => {
  const suffix = randomUUID().slice(0, 8);
  let termId = "";
  let teacherId = "";
  let studentId = "";
  let subjectId = "";
  let categoryId = "";
  let enrollmentId = "";

  beforeAll(async () => {
    const teacher = await db.user.create({
      data: {
        email: `exam-t-${suffix}@classpulse.local`,
        institutionalId: `EXT-${suffix}`,
        passwordHash: "hash",
        fullName: "Exam Teacher",
        role: "TEACHER",
        status: "ACTIVE",
      },
    });
    teacherId = teacher.id;

    const student = await db.user.create({
      data: {
        email: `exam-s-${suffix}@classpulse.local`,
        institutionalId: `EXS-${suffix}`,
        passwordHash: "hash",
        fullName: "Exam Student",
        role: "STUDENT",
        status: "ACTIVE",
      },
    });
    studentId = student.id;

    const term = await db.academicTerm.create({
      data: {
        name: `Exam Term ${suffix}`,
        startDate: new Date("2026-08-01T00:00:00.000Z"),
        endDate: new Date("2026-12-20T00:00:00.000Z"),
        isActive: false,
      },
    });
    termId = term.id;

    const subject = await db.subject.create({
      data: {
        teacherId,
        termId,
        code: `EX-${suffix}`,
        title: "Exam Integration Subject",
        section: "SEC-A",
        inviteCode: `EX${suffix.toUpperCase()}`.slice(0, 12),
      },
    });
    subjectId = subject.id;

    const category = await db.gradeCategory.create({
      data: {
        subjectId,
        termKey: "DEFAULT",
        name: "Exams",
        categoryType: "ASSESSMENT",
        weightPct: 100,
      },
    });
    categoryId = category.id;

    const enrollment = await db.subjectEnrollment.create({
      data: {
        subjectId,
        studentId,
      },
    });
    enrollmentId = enrollment.id;
  });

  afterAll(async () => {
    if (subjectId) {
      await db.subject.delete({ where: { id: subjectId } }).catch(() => undefined);
    }
    if (termId) {
      await db.academicTerm.delete({ where: { id: termId } }).catch(() => undefined);
    }
    for (const uid of [teacherId, studentId]) {
      if (uid) {
        await db.user.delete({ where: { id: uid } }).catch(() => undefined);
      }
    }
  });

  it("runs full exam creation, PIN gate, silent tracking, partial auto-grading, essay grading, and score release", async () => {
    const { POST: createAssessment } = await import(
      "@/app/api/subjects/[id]/assessments/route"
    );
    const { PUT: putExamConfig } = await import(
      "@/app/api/assessments/[id]/exam/route"
    );
    const { POST: addQuestion } = await import(
      "@/app/api/assessments/[id]/exam/questions/route"
    );
    const { POST: startExam } = await import(
      "@/app/api/assessments/[id]/exam/start/route"
    );
    const { PATCH: syncAttempt } = await import(
      "@/app/api/assessments/[id]/exam/attempts/[attemptId]/sync/route"
    );
    const { POST: submitAttempt } = await import(
      "@/app/api/assessments/[id]/exam/attempts/[attemptId]/submit/route"
    );
    const {
      GET: getGrading,
      PATCH: patchGrading,
      POST: postRelease,
    } = await import("@/app/api/assessments/[id]/exam/grading/route");
    const { GET: getStudentResult } = await import(
      "@/app/api/assessments/[id]/exam/result/route"
    );

    const asTeacher = () => {
      getCurrentUserMock.mockResolvedValue({
        id: teacherId,
        email: `exam-t-${suffix}@classpulse.local`,
        institutionalId: `EXT-${suffix}`,
        fullName: "Exam Teacher",
        role: "TEACHER",
        status: "ACTIVE",
        sessionVersion: 1,
      });
    };

    const asStudent = () => {
      getCurrentUserMock.mockResolvedValue({
        id: studentId,
        email: `exam-s-${suffix}@classpulse.local`,
        institutionalId: `EXS-${suffix}`,
        fullName: "Exam Student",
        role: "STUDENT",
        status: "ACTIVE",
        sessionVersion: 1,
      });
    };

    // 1. Create Exam-mode Assessment
    asTeacher();
    const createRes = await createAssessment(
      new Request("http://localhost/api/subjects/x/assessments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categoryId,
          title: "Midterm Exam",
          maxScore: 10,
          isExamMode: true,
        }),
      }),
      { params: Promise.resolve({ id: subjectId }) }
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as {
      assessment: { id: string; isExamMode: boolean };
    };
    expect(createdJson.assessment.isExamMode).toBe(true);
    const assessmentId = createdJson.assessment.id;

    // Seed a banked SCORE_BOOST bonusPoint on AssessmentScore to verify preservation
    await db.assessmentScore.create({
      data: {
        assessmentId,
        enrollmentId,
        status: "PENDING",
        bonusPoints: 1,
        allowExtraCredit: false,
      },
    });

    // 2. Add 4 questions totaling 10 points (1 + 2 + 2 + 5)
    const q1Res = await addQuestion(
      new Request("http://localhost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "MCQ_SINGLE",
          prompt: "2 + 2 = ?",
          points: 1,
          configJson: {
            options: [
              { id: "a", text: "3" },
              { id: "b", text: "4" },
            ],
            correctOptionId: "b",
          },
        }),
      }),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    expect(q1Res.status).toBe(201);
    const q1Id = ((await q1Res.json()) as { question: { id: string } }).question.id;

    const q2Res = await addQuestion(
      new Request("http://localhost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "FILL_BLANK",
          prompt: "H2O is [[1]] and NaCl is [[2]].",
          points: 2,
          configJson: {
            templateText: "H2O is [[1]] and NaCl is [[2]].",
            blanks: [
              {
                id: "1",
                acceptedAnswers: [{ text: "water", creditPct: 100 }],
              },
              {
                id: "2",
                acceptedAnswers: [
                  { text: "salt", creditPct: 100 },
                  { text: "halite", creditPct: 50 },
                ],
              },
            ],
          },
        }),
      }),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    expect(q2Res.status).toBe(201);
    const q2Id = ((await q2Res.json()) as { question: { id: string } }).question.id;

    const q3Res = await addQuestion(
      new Request("http://localhost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "IDENTIFICATION",
          prompt: "List 2 noble gases",
          points: 2,
          configJson: {
            mode: "MULTI_ITEM",
            expectedCount: 2,
            orderMatters: false,
            acceptedItems: [
              { acceptedAnswers: [{ text: "helium", creditPct: 100 }] },
              {
                acceptedAnswers: [
                  { text: "neon", creditPct: 100 },
                  { text: "ne", creditPct: 50 },
                ],
              },
            ],
          },
        }),
      }),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    expect(q3Res.status).toBe(201);
    const q3Id = ((await q3Res.json()) as { question: { id: string } }).question.id;

    const q4Res = await addQuestion(
      new Request("http://localhost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "ESSAY",
          prompt: "Explain why HTTP is stateless.",
          points: 5,
          configJson: { rubric: "Mention request independence" },
        }),
      }),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    expect(q4Res.status).toBe(201);
    const q4Id = ((await q4Res.json()) as { question: { id: string } }).question.id;

    const updatedAssessment = await db.assessment.findUniqueOrThrow({
      where: { id: assessmentId },
    });
    expect(Number(updatedAssessment.maxScore)).toBe(10);

    // 3. Publish exam with PIN 1234
    const pubRes = await putExamConfig(
      new Request("http://localhost", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isPublished: true,
          timingMode: "FLEXIBLE_WINDOW",
          durationMinutes: 45,
          unlockMode: "PIN",
          unlockPin: "1234",
        }),
      }),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    expect(pubRes.status).toBe(200);

    // 4. Student tries wrong PIN -> 403, then right PIN -> 201
    asStudent();
    const badPinRes = await startExam(
      new Request("http://localhost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: "0000" }),
      }),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    expect(badPinRes.status).toBe(403);

    const startRes = await startExam(
      new Request("http://localhost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: "1234" }),
      }),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    expect(startRes.status).toBe(201);
    const startJson = (await startRes.json()) as {
      attempt: { id: string; attemptToken: string };
      questions: unknown[];
    };
    expect(startJson.questions).toHaveLength(4);
    expect(JSON.stringify(startJson.questions)).not.toContain("correctOptionId");

    const attemptId = startJson.attempt.id;
    const attemptToken = startJson.attempt.attemptToken;

    // 5. Batched sync with silent activity events
    const syncRes = await syncAttempt(
      new Request("http://localhost", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attemptToken,
          answers: {
            [q1Id]: { optionId: "b" }, // 1 pt
            [q2Id]: { blanks: { "1": "water", "2": "halite" } }, // 1.5 pts
          },
          events: [
            { type: "TAB_HIDDEN", at: "2026-12-01T08:01:00.000Z" },
            {
              type: "TAB_VISIBLE",
              at: "2026-12-01T08:01:12.000Z",
              awaySeconds: 12,
            },
            {
              type: "PASTE",
              at: "2026-12-01T08:02:00.000Z",
              questionId: q4Id,
              pastedLength: 180,
            },
          ],
        }),
      }),
      { params: Promise.resolve({ id: assessmentId, attemptId }) }
    );
    expect(syncRes.status).toBe(200);

    // 6. Submit final answers (q3: ["ne", "helium"] -> 1.5 pts, q4: essay)
    const submitRes = await submitAttempt(
      new Request("http://localhost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attemptToken,
          answers: {
            [q3Id]: { items: ["ne", "helium"] },
            [q4Id]: { text: "Each HTTP request is independent." },
          },
          events: [],
        }),
      }),
      { params: Promise.resolve({ id: assessmentId, attemptId }) }
    );
    expect(submitRes.status).toBe(200);
    const submitJson = (await submitRes.json()) as { status: string };
    expect(submitJson.status).toBe("SUBMITTED");

    // Verify zero teacher notifications were created on submit
    const teacherNotifs = await db.notification.count({
      where: { userId: teacherId },
    });
    expect(teacherNotifs).toBe(0);

    // Verify AssessmentScore remains PENDING while essay awaits review
    const pendingScore = await db.assessmentScore.findUniqueOrThrow({
      where: {
        assessmentId_enrollmentId: { assessmentId, enrollmentId },
      },
    });
    expect(pendingScore.status).toBe("PENDING");
    expect(Number(pendingScore.bonusPoints)).toBe(1);

    // Verify student result hides score prior to release
    const preReleaseResult = await getStudentResult(
      new Request("http://localhost"),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    const preJson = (await preReleaseResult.json()) as {
      attempts: { score: number | null }[];
    };
    expect(preJson.attempts[0]?.score).toBeNull();

    // 7. Teacher grades Essay (4 / 5) -> totalScore = 1 + 1.5 + 1.5 + 4 = 8
    asTeacher();
    const gradingQueueRes = await getGrading(
      new Request("http://localhost"),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    const gradingQueue = (await gradingQueueRes.json()) as {
      attempts: {
        id: string;
        responses: { id: string; questionId: string }[];
      }[];
    };
    const essayResp = gradingQueue.attempts[0]!.responses.find(
      (r) => r.questionId === q4Id
    )!;

    const patchGradeRes = await patchGrading(
      new Request("http://localhost", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          updates: [
            {
              responseId: essayResp.id,
              awardedPoints: 4,
              teacherFeedback: "Good explanation.",
            },
          ],
        }),
      }),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    expect(patchGradeRes.status).toBe(200);

    const syncedScore = await db.assessmentScore.findUniqueOrThrow({
      where: {
        assessmentId_enrollmentId: { assessmentId, enrollmentId },
      },
    });
    expect(syncedScore.status).toBe("GRADED");
    expect(Number(syncedScore.rawScore)).toBe(8);
    expect(Number(syncedScore.bonusPoints)).toBe(1);

    // 8. Teacher releases results & answer key
    const releaseRes = await postRelease(
      new Request("http://localhost", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          releaseResults: true,
          answerKeyReleased: true,
        }),
      }),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    expect(releaseRes.status).toBe(200);

    // 9. Student now sees final score (8 / 10) and answer keys
    asStudent();
    const postReleaseRes = await getStudentResult(
      new Request("http://localhost"),
      { params: Promise.resolve({ id: assessmentId }) }
    );
    const postJson = (await postReleaseRes.json()) as {
      attempts: {
        score: number | null;
        items: { answerKey?: unknown; teacherFeedback?: string | null }[];
      }[];
    };
    expect(postJson.attempts[0]?.score).toBe(8);
    expect(postJson.attempts[0]?.items[0]?.answerKey).toBeDefined();
    expect(postJson.attempts[0]?.items[3]?.teacherFeedback).toBe(
      "Good explanation."
    );
  }, 60_000);
});
