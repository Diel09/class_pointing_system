"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Eye, KeyRound, Save } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { ExamQuestionTypeValue } from "@/lib/validations/exams";

interface GradingQuestionDto {
  id: string;
  type: ExamQuestionTypeValue;
  prompt: string;
  points: number;
  sortOrder: number;
  configJson: Record<string, unknown>;
}

interface GradingAttemptDto {
  id: string;
  enrollmentId: string;
  attemptNumber: number;
  status: "SUBMITTED" | "GRADED";
  submittedAt: string | null;
  autoScore: number | null;
  manualScore: number | null;
  totalScore: number | null;
  student: {
    id: string;
    fullName: string;
    email: string;
    institutionalId: string | null;
  };
  responses: {
    id: string;
    questionId: string;
    answerJson: unknown;
    autoPoints: number | null;
    awardedPoints: number | null;
    needsManualReview: boolean;
    teacherFeedback: string | null;
  }[];
}

interface GradingResponse {
  assessment: {
    id: string;
    title: string;
    maxScore: number;
    subjectCode: string;
    subjectSection: string;
    isArchived: boolean;
  };
  exam: {
    id: string;
    scorePolicy: string;
    resultsReleasedAt: string | null;
    answerKeyReleased: boolean;
  };
  questions: GradingQuestionDto[];
  attempts: GradingAttemptDto[];
}

function formatStudentAnswer(
  type: ExamQuestionTypeValue,
  answerJson: unknown,
  configJson: Record<string, unknown>
): string {
  const ans = (answerJson ?? {}) as Record<string, unknown>;
  switch (type) {
    case "MCQ_SINGLE": {
      const opts = Array.isArray(configJson.options)
        ? (configJson.options as { id: string; text: string }[])
        : [];
      const found = opts.find((o) => o.id === ans.optionId);
      return found ? found.text : "(No answer)";
    }
    case "MCQ_MULTI": {
      const opts = Array.isArray(configJson.options)
        ? (configJson.options as { id: string; text: string }[])
        : [];
      const ids = Array.isArray(ans.optionIds) ? (ans.optionIds as string[]) : [];
      if (ids.length === 0) return "(No answer)";
      return ids
        .map((id) => opts.find((o) => o.id === id)?.text ?? id)
        .join(", ");
    }
    case "TRUE_FALSE":
      return typeof ans.value === "boolean"
        ? ans.value
          ? "True"
          : "False"
        : "(No answer)";
    case "FILL_BLANK": {
      const blanks =
        ans.blanks && typeof ans.blanks === "object"
          ? (ans.blanks as Record<string, string>)
          : {};
      const entries = Object.entries(blanks);
      if (entries.length === 0) return "(No answer)";
      return entries.map(([k, v]) => `[${k}]: ${v || "—"}`).join("  |  ");
    }
    case "IDENTIFICATION": {
      if (Array.isArray(ans.items)) {
        const clean = (ans.items as string[]).filter((s) => s.trim());
        return clean.length > 0 ? clean.join(" ; ") : "(No answer)";
      }
      return typeof ans.text === "string" && ans.text.trim()
        ? ans.text
        : "(No answer)";
    }
    case "ESSAY":
      return typeof ans.text === "string" && ans.text.trim()
        ? ans.text
        : "(No answer)";
    default:
      return JSON.stringify(ans);
  }
}

export function ExamGradingPanel({
  subjectId,
  assessmentId,
}: {
  subjectId: string;
  assessmentId: string;
}) {
  const queryClient = useQueryClient();
  const [selectedQuestionId, setSelectedQuestionId] = useState<string>("");
  const [drafts, setDrafts] = useState<
    Record<string, { points: string; feedback: string }>
  >({});
  const [saving, setSaving] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const { data, isLoading } = useQuery<GradingResponse>({
    queryKey: ["exam-grading", assessmentId],
    queryFn: async () => {
      const res = await fetch(`/api/assessments/${assessmentId}/exam/grading`, {
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error("Unable to load grading queue.");
      return (await res.json()) as GradingResponse;
    },
  });

  const questions = useMemo(() => data?.questions ?? [], [data?.questions]);
  const attempts = useMemo(() => data?.attempts ?? [], [data?.attempts]);

  useEffect(() => {
    if (questions.length > 0 && !selectedQuestionId) {
      const firstEssay = questions.find((q) => q.type === "ESSAY");
      setSelectedQuestionId((firstEssay ?? questions[0]!).id);
    }
  }, [questions, selectedQuestionId]);

  useEffect(() => {
    if (!data) return;
    const next: Record<string, { points: string; feedback: string }> = {};
    for (const att of data.attempts) {
      for (const r of att.responses) {
        next[r.id] = {
          points:
            r.awardedPoints !== null && r.awardedPoints !== undefined
              ? String(r.awardedPoints)
              : "",
          feedback: r.teacherFeedback ?? "",
        };
      }
    }
    setDrafts(next);
  }, [data]);

  const activeQuestion =
    questions.find((q) => q.id === selectedQuestionId) ?? questions[0] ?? null;

  async function saveQuestionGrades() {
    if (!activeQuestion) return;
    const updates: {
      responseId: string;
      awardedPoints: number;
      teacherFeedback: string | null;
    }[] = [];

    for (const att of attempts) {
      const resp = att.responses.find((r) => r.questionId === activeQuestion.id);
      if (!resp) continue;
      const draft = drafts[resp.id];
      if (!draft || draft.points.trim() === "") continue;
      const pts = Number(draft.points);
      if (!Number.isFinite(pts)) continue;
      updates.push({
        responseId: resp.id,
        awardedPoints: pts,
        teacherFeedback: draft.feedback.trim() || null,
      });
    }

    if (updates.length === 0) return;

    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/assessments/${assessmentId}/exam/grading`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setMessage(payload.error ?? "Failed to save grades.");
        return;
      }
      setMessage("Saved grades and synced AssessmentScore.");
      await queryClient.invalidateQueries({
        queryKey: ["exam-grading", assessmentId],
      });
      await queryClient.invalidateQueries({
        queryKey: ["subject-assessments", subjectId],
      });
    } finally {
      setSaving(false);
    }
  }

  async function toggleRelease(payload: {
    releaseResults?: boolean;
    answerKeyReleased?: boolean;
  }) {
    setReleasing(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/assessments/${assessmentId}/exam/grading`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        setMessage("Release settings updated.");
        await queryClient.invalidateQueries({
          queryKey: ["exam-grading", assessmentId],
        });
      }
    } finally {
      setReleasing(false);
    }
  }

  if (isLoading || !data) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading Exam Grading Workspace...
      </div>
    );
  }

  const pendingReviewCount = attempts.filter((a) => a.status === "SUBMITTED").length;
  const resultsReleased = Boolean(data.exam.resultsReleasedAt);

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="rounded-lg bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
            {data.assessment.subjectCode} • {data.assessment.subjectSection}
          </span>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 mt-1">
            {data.assessment.title} — Essay Grading &amp; Score Release
          </h1>
          <p className="text-xs text-slate-500">
            {attempts.length} submission(s) • {pendingReviewCount} pending
            manual review
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={releasing || data.assessment.isArchived}
            onClick={() =>
              toggleRelease({ releaseResults: !resultsReleased })
            }
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold ${
              resultsReleased
                ? "bg-emerald-600 text-white hover:bg-emerald-700"
                : "border border-emerald-600 text-emerald-700 bg-emerald-50 hover:bg-emerald-100"
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            <span>
              {resultsReleased ? "Results Released (Hide)" : "Release Results"}
            </span>
          </button>

          <button
            type="button"
            disabled={releasing || !resultsReleased || data.assessment.isArchived}
            onClick={() =>
              toggleRelease({ answerKeyReleased: !data.exam.answerKeyReleased })
            }
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-50 ${
              data.exam.answerKeyReleased
                ? "bg-indigo-600 text-white"
                : "border border-slate-300 bg-white text-slate-700"
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>
              {data.exam.answerKeyReleased
                ? "Answer Key Visible"
                : "Show Answer Key"}
            </span>
          </button>

          <Link
            href={`/subjects/${subjectId}/exams/${assessmentId}/monitor`}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Monitor
          </Link>
        </div>
      </section>

      {message && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4" />
          <span>{message}</span>
        </div>
      )}

      {questions.length === 0 || attempts.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          No submitted exam attempts to grade yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          {/* Question Selector Sidebar */}
          <aside className="rounded-2xl border border-slate-200 bg-white p-3 space-y-1.5 h-fit">
            <p className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Grade by Question
            </p>
            {questions.map((q, idx) => {
              const needsReview = attempts.some((att) =>
                att.responses.some(
                  (r) => r.questionId === q.id && r.needsManualReview
                )
              );
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setSelectedQuestionId(q.id)}
                  className={`w-full text-left rounded-xl px-3 py-2 text-xs transition-colors flex items-center justify-between gap-2 ${
                    activeQuestion?.id === q.id
                      ? "bg-indigo-600 text-white font-semibold"
                      : "hover:bg-slate-100 text-slate-700"
                  }`}
                >
                  <span className="truncate">
                    Q{idx + 1}. {q.type.replace("_", " ")} ({q.points} pts)
                  </span>
                  {needsReview && (
                    <span className="h-2 w-2 rounded-full bg-amber-400 shrink-0" />
                  )}
                </button>
              );
            })}
          </aside>

          {/* Active Question Submissions */}
          {activeQuestion && (
            <div className="lg:col-span-3 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="space-y-1">
                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                    {activeQuestion.type} • Max {activeQuestion.points} pts
                  </span>
                  <p className="text-sm font-bold text-slate-900">
                    {activeQuestion.prompt}
                  </p>
                  {activeQuestion.type === "ESSAY" &&
                    typeof activeQuestion.configJson.rubric === "string" &&
                    activeQuestion.configJson.rubric && (
                      <p className="text-xs text-slate-500">
                        Rubric: {activeQuestion.configJson.rubric}
                      </p>
                    )}
                </div>

                <button
                  type="button"
                  disabled={saving || data.assessment.isArchived}
                  onClick={saveQuestionGrades}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? "Saving..." : "Save Grades"}</span>
                </button>
              </div>

              <div className="space-y-3">
                {attempts.map((att) => {
                  const resp = att.responses.find(
                    (r) => r.questionId === activeQuestion.id
                  );
                  if (!resp) return null;
                  const draft = drafts[resp.id] ?? { points: "", feedback: "" };

                  return (
                    <div
                      key={resp.id}
                      className="rounded-xl border border-slate-200 p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <strong className="text-slate-900">
                            {att.student.fullName}
                          </strong>{" "}
                          <span className="text-slate-400">
                            (Attempt #{att.attemptNumber})
                          </span>
                        </div>
                        {resp.needsManualReview ? (
                          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            Needs Review
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                            Scored: {resp.awardedPoints ?? 0} /{" "}
                            {activeQuestion.points}
                          </span>
                        )}
                      </div>

                      <div className="rounded-lg bg-slate-50 border border-slate-100 p-3 text-xs text-slate-800 whitespace-pre-wrap">
                        {formatStudentAnswer(
                          activeQuestion.type,
                          resp.answerJson,
                          activeQuestion.configJson
                        )}
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 text-xs">
                          <span className="font-semibold text-slate-700">
                            Points:
                          </span>
                          <input
                            type="number"
                            step="0.25"
                            min={0}
                            max={activeQuestion.points}
                            value={draft.points}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [resp.id]: {
                                  ...draft,
                                  points: e.target.value,
                                },
                              }))
                            }
                            className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                          />
                          <span className="text-slate-400">
                            / {activeQuestion.points}
                          </span>
                        </label>
                        <input
                          type="text"
                          placeholder="Optional feedback to student..."
                          value={draft.feedback}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [resp.id]: {
                                ...draft,
                                feedback: e.target.value,
                              },
                            }))
                          }
                          className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
