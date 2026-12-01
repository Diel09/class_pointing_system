"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, Clock } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import type { SanitizedStudentQuestion } from "@/lib/validations/exams";

interface ExamResultResponse {
  assessment: {
    id: string;
    title: string;
    maxScore: number;
    subjectId: string;
    subjectCode: string;
    subjectTitle: string;
  };
  exam: {
    id: string;
    maxAttempts: number;
    scorePolicy: string;
    resultsReleasedAt: string | null;
    answerKeyReleased: boolean;
  };
  attempts: {
    id: string;
    attemptNumber: number;
    status: "IN_PROGRESS" | "SUBMITTED" | "GRADED";
    startedAt: string;
    submittedAt: string | null;
    score: number | null;
    autoScore: number | null;
    manualScore: number | null;
    items: {
      question: SanitizedStudentQuestion;
      studentAnswer: unknown;
      awardedPoints: number | null;
      needsManualReview: boolean;
      teacherFeedback: string | null;
      answerKey?: Record<string, unknown>;
    }[];
  }[];
}

function formatAnswerPreview(
  q: SanitizedStudentQuestion,
  ansObj: unknown
): string {
  const ans = (ansObj ?? {}) as Record<string, unknown>;
  if (q.type === "MCQ_SINGLE") {
    const opts = (q.studentConfig.options as { id: string; text: string }[]) ?? [];
    return opts.find((o) => o.id === ans.optionId)?.text ?? "No answer";
  }
  if (q.type === "MCQ_MULTI") {
    const opts = (q.studentConfig.options as { id: string; text: string }[]) ?? [];
    const ids = Array.isArray(ans.optionIds) ? (ans.optionIds as string[]) : [];
    return ids.length > 0
      ? ids.map((id) => opts.find((o) => o.id === id)?.text ?? id).join(", ")
      : "No answer";
  }
  if (q.type === "TRUE_FALSE") {
    return typeof ans.value === "boolean"
      ? ans.value
        ? "True"
        : "False"
      : "No answer";
  }
  if (q.type === "FILL_BLANK") {
    const blanks = (ans.blanks as Record<string, string>) ?? {};
    const entries = Object.entries(blanks);
    return entries.length > 0
      ? entries.map(([k, v]) => `[${k}]: ${v || "—"}`).join(" | ")
      : "No answer";
  }
  if (q.type === "IDENTIFICATION") {
    if (Array.isArray(ans.items)) {
      const clean = (ans.items as string[]).filter((s) => s.trim());
      return clean.length > 0 ? clean.join(" ; ") : "No answer";
    }
    return typeof ans.text === "string" && ans.text.trim()
      ? ans.text
      : "No answer";
  }
  return typeof ans.text === "string" && ans.text.trim()
    ? ans.text
    : "No answer";
}

function formatAnswerKeyPreview(
  q: SanitizedStudentQuestion,
  keyObj: Record<string, unknown>
): string {
  if (q.type === "MCQ_SINGLE") {
    const opts = (q.studentConfig.options as { id: string; text: string }[]) ?? [];
    return (
      opts.find((o) => o.id === keyObj.correctOptionId)?.text ??
      String(keyObj.correctOptionId ?? "")
    );
  }
  if (q.type === "MCQ_MULTI") {
    const opts = (q.studentConfig.options as { id: string; text: string }[]) ?? [];
    const ids = Array.isArray(keyObj.correctOptionIds)
      ? (keyObj.correctOptionIds as string[])
      : [];
    return ids.map((id) => opts.find((o) => o.id === id)?.text ?? id).join(", ");
  }
  if (q.type === "TRUE_FALSE") {
    return keyObj.correctValue ? "True" : "False";
  }
  if (q.type === "FILL_BLANK") {
    const blanks = Array.isArray(keyObj.blanks)
      ? (keyObj.blanks as {
          id: string;
          acceptedAnswers: { text: string; creditPct: number }[];
        }[])
      : [];
    return blanks
      .map(
        (b) =>
          `[${b.id}]: ${b.acceptedAnswers
            .map((a) => `${a.text}${a.creditPct < 100 ? ` (${a.creditPct}%)` : ""}`)
            .join(" / ")}`
      )
      .join(" ; ");
  }
  if (q.type === "IDENTIFICATION") {
    const items = Array.isArray(keyObj.acceptedItems)
      ? (keyObj.acceptedItems as {
          acceptedAnswers: { text: string; creditPct: number }[];
        }[])
      : [];
    return items
      .map((it) =>
        it.acceptedAnswers
          .map((a) => `${a.text}${a.creditPct < 100 ? ` (${a.creditPct}%)` : ""}`)
          .join(" / ")
      )
      .join(" ; ");
  }
  return "Manually graded essay";
}

export default function ExamResultPage() {
  const params = useParams<{ id: string; assessmentId: string }>();
  const subjectId = params.id;
  const assessmentId = params.assessmentId;

  const { data, isLoading, error } = useQuery<ExamResultResponse>({
    queryKey: ["exam-result", assessmentId],
    queryFn: async () => {
      const res = await fetch(
        `/api/assessments/${assessmentId}/exam/result`,
        { credentials: "same-origin" }
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? "Unable to load exam result.");
      }
      return (await res.json()) as ExamResultResponse;
    },
  });

  const latest = data?.attempts[0] ?? null;

  return (
    <AppShell>
      <div className="space-y-5 max-w-4xl mx-auto">
        <Link
          href={`/subjects/${subjectId}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Subject Assessments</span>
        </Link>

        {isLoading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading exam results...
          </div>
        ) : error || !data ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
            {error instanceof Error ? error.message : "Result not available."}
          </div>
        ) : (
          <>
            <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-3">
              <span className="rounded-lg bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                {data.assessment.subjectCode} • {data.assessment.subjectTitle}
              </span>
              <h1 className="text-xl font-bold text-slate-900">
                {data.assessment.title}
              </h1>

              {!latest ? (
                <p className="text-sm text-slate-600">
                  You have not submitted any attempts for this exam yet.
                </p>
              ) : !data.exam.resultsReleasedAt ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-center gap-2.5">
                  <Clock className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>
                    Attempt #{latest.attemptNumber} submitted
                    {latest.submittedAt
                      ? ` at ${new Date(latest.submittedAt).toLocaleString()}`
                      : ""}
                    . Scores and feedback will appear here once your teacher
                    releases the results.
                  </span>
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5 text-emerald-900">
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                    <div>
                      <p className="text-xs font-semibold">
                        Attempt #{latest.attemptNumber} ({latest.status})
                      </p>
                      <p className="text-xs text-emerald-700">
                        Submitted{" "}
                        {latest.submittedAt
                          ? new Date(latest.submittedAt).toLocaleString()
                          : ""}
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-emerald-700 font-semibold">
                      Final Score
                    </p>
                    <p className="text-2xl font-bold text-emerald-900">
                      {latest.score ?? "Pending"} / {data.assessment.maxScore}
                    </p>
                  </div>
                </div>
              )}
            </section>

            {latest && data.exam.resultsReleasedAt && latest.items.length > 0 && (
              <section className="space-y-3">
                {latest.items.map((item, idx) => (
                  <div
                    key={item.question.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-indigo-700">
                        Question {idx + 1} ({item.question.type})
                      </span>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-800">
                        {item.awardedPoints !== null
                          ? `${item.awardedPoints} / ${item.question.points} pts`
                          : "Pending Review"}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-slate-900">
                      {item.question.prompt}
                    </p>
                    <div className="rounded-xl bg-slate-50 border border-slate-100 p-3 text-xs text-slate-700">
                      <span className="font-semibold text-slate-900">
                        Your Answer:{" "}
                      </span>
                      {formatAnswerPreview(item.question, item.studentAnswer)}
                    </div>
                    {item.teacherFeedback && (
                      <div className="rounded-xl bg-indigo-50 border border-indigo-100 p-3 text-xs text-indigo-900">
                        <span className="font-semibold">Teacher Feedback: </span>
                        {item.teacherFeedback}
                      </div>
                    )}
                    {item.answerKey && (
                      <div className="rounded-xl bg-emerald-50 border border-emerald-100 p-3 text-xs text-emerald-900">
                        <span className="font-semibold">Answer Key: </span>
                        {formatAnswerKeyPreview(item.question, item.answerKey)}
                      </div>
                    )}
                  </div>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
