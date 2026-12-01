"use client";

import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  KeyRound,
  Send,
  WifiOff,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
} from "react";
import { useExamActivityTracker } from "@/hooks/use-exam-activity-tracker";
import { useOnlineStatus } from "@/hooks/use-online-status";
import {
  deleteLocalExamDraft,
  getLocalExamDraft,
  saveLocalExamDraft,
} from "@/lib/exams/client-store";
import type {
  ExamQuestionTypeValue,
  SanitizedStudentQuestion,
} from "@/lib/validations/exams";

interface SubjectAssessmentSummary {
  id: string;
  title: string;
  description: string | null;
  maxScore: number;
  isExamMode?: boolean;
  examConfig?: {
    id: string;
    isPublished: boolean;
    timingMode: "SYNCHRONIZED" | "FLEXIBLE_WINDOW";
    durationMinutes: number;
    opensAt: string | null;
    closesAt: string | null;
    maxAttempts: number;
    layoutMode: "ALL_AT_ONCE" | "ONE_BY_ONE";
    unlockMode: "NONE" | "PIN";
    questionCount: number;
    myAttemptSummary?: {
      attemptCount: number;
      activeAttemptId: string | null;
      latestStatus: string | null;
    };
  } | null;
}

interface StartExamPayload {
  assessment: {
    id: string;
    title: string;
    description: string | null;
    maxScore: number;
    subjectCode: string;
    subjectTitle: string;
  };
  exam: {
    id: string;
    timingMode: "SYNCHRONIZED" | "FLEXIBLE_WINDOW";
    durationMinutes: number;
    layoutMode: "ALL_AT_ONCE" | "ONE_BY_ONE";
    maxAttempts: number;
  };
  attempt: {
    id: string;
    attemptNumber: number;
    attemptToken: string;
    startedAt: string;
    expiresAt: string;
    draftAnswers: Record<string, unknown>;
  };
  questions: SanitizedStudentQuestion[];
  serverTime: string;
  resumed: boolean;
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0
    ? `${hrs}:${pad(mins)}:${pad(secs)}`
    : `${pad(mins)}:${pad(secs)}`;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function ExamRunner({
  subjectId,
  assessmentId,
}: {
  subjectId: string;
  assessmentId: string;
}) {
  const router = useRouter();
  const isOnline = useOnlineStatus();

  const { data: metaData, isLoading: loadingMeta } = useQuery<{
    assessments: SubjectAssessmentSummary[];
  }>({
    queryKey: ["subject-assessments", subjectId],
    queryFn: async () => {
      const res = await fetch(`/api/subjects/${subjectId}/assessments`, {
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error("Unable to load exam details.");
      return (await res.json()) as { assessments: SubjectAssessmentSummary[] };
    },
  });

  const examSummary = useMemo(
    () =>
      metaData?.assessments.find((a) => a.id === assessmentId) ?? null,
    [metaData, assessmentId]
  );

  const [pinInput, setPinInput] = useState("");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const [session, setSession] = useState<StartExamPayload | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [flaggedIds, setFlaggedIds] = useState<Set<string>>(new Set());
  const [currentIndex, setCurrentIndex] = useState(0);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const [syncStatus, setSyncStatus] = useState<
    "synced" | "saving" | "local" | "offline"
  >("synced");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const dirtyRef = useRef(false);
  const answersRef = useRef<Record<string, unknown>>({});
  const autoSubmitTriggeredRef = useRef(false);
  const sessionRef = useRef<StartExamPayload | null>(null);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const tracker = useExamActivityTracker({
    attemptId: session?.attempt.id ?? null,
    active: Boolean(session && !submitting),
  });

  const persistLocal = useCallback(
    async (nextAnswers: Record<string, unknown>, isDirty: boolean) => {
      const cur = sessionRef.current;
      if (!cur) return;
      await saveLocalExamDraft({
        attemptId: cur.attempt.id,
        attemptToken: cur.attempt.attemptToken,
        draftAnswers: nextAnswers,
        pendingEvents: [],
        dirty: isDirty,
        updatedAt: Date.now(),
      });
    },
    []
  );

  const flushSync = useCallback(
    async (force = false) => {
      const cur = sessionRef.current;
      if (!cur) return;
      const pendingEvents = tracker.drainEvents();
      if (!force && !dirtyRef.current && pendingEvents.length === 0) {
        return;
      }

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        tracker.requeueEvents(pendingEvents);
        setSyncStatus("offline");
        return;
      }

      setSyncStatus("saving");
      const snapshot = answersRef.current;
      dirtyRef.current = false;

      try {
        const res = await fetch(
          `/api/assessments/${assessmentId}/exam/attempts/${cur.attempt.id}/sync`,
          {
            method: "PATCH",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              attemptToken: cur.attempt.attemptToken,
              answers: snapshot,
              events: pendingEvents,
            }),
          }
        );

        if (!res.ok) {
          dirtyRef.current = true;
          tracker.requeueEvents(pendingEvents);
          setSyncStatus("local");
          return;
        }

        const payload = (await res.json()) as {
          expiresAt?: string;
          serverTime?: string;
        };
        if (payload.expiresAt) {
          setSession((prev) =>
            prev
              ? {
                  ...prev,
                  attempt: {
                    ...prev.attempt,
                    expiresAt: payload.expiresAt!,
                  },
                }
              : prev
          );
        }
        if (payload.serverTime) {
          setClockOffsetMs(
            new Date(payload.serverTime).getTime() - Date.now()
          );
        }

        await persistLocal(snapshot, false);
        setSyncStatus("synced");
      } catch {
        dirtyRef.current = true;
        tracker.requeueEvents(pendingEvents);
        setSyncStatus("offline");
      }
    },
    [assessmentId, persistLocal, tracker]
  );

  const submitExam = useCallback(
    async (isAuto = false) => {
      const cur = sessionRef.current;
      if (!cur || submitting) return;
      setSubmitting(true);
      setSubmitError(null);

      if (isAuto) {
        // 0-3s random jitter on synchronized auto-submit to avoid 200-client spike
        const jitterMs = Math.floor(Math.random() * 3000);
        await new Promise((r) => setTimeout(r, jitterMs));
      }

      const pendingEvents = tracker.drainEvents();
      try {
        const res = await fetch(
          `/api/assessments/${assessmentId}/exam/attempts/${cur.attempt.id}/submit`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              attemptToken: cur.attempt.attemptToken,
              answers: answersRef.current,
              events: pendingEvents,
            }),
          }
        );
        const payload = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        if (!res.ok) {
          tracker.requeueEvents(pendingEvents);
          setSubmitError(
            payload.error ?? "Submission failed. Your answers are saved locally—please retry."
          );
          setSubmitting(false);
          return;
        }

        await deleteLocalExamDraft(cur.attempt.id);
        router.replace(
          `/subjects/${subjectId}/exams/${assessmentId}/result`
        );
      } catch {
        tracker.requeueEvents(pendingEvents);
        setSubmitError(
          "Network error while submitting. Your answers are saved locally—please retry."
        );
        setSubmitting(false);
      }
    },
    [assessmentId, router, subjectId, submitting, tracker]
  );

  // 25-second dirty-only batched sync loop
  useEffect(() => {
    if (!session) return;
    const timer = setInterval(() => {
      void flushSync(false);
    }, 25_000);
    return () => clearInterval(timer);
  }, [session, flushSync]);

  // Keepalive flush on tab hide / page exit
  useEffect(() => {
    if (!session) return;
    const handlePageHide = () => {
      const cur = sessionRef.current;
      if (!cur || !dirtyRef.current) return;
      const pendingEvents = tracker.drainEvents();
      void fetch(
        `/api/assessments/${assessmentId}/exam/attempts/${cur.attempt.id}/sync`,
        {
          method: "PATCH",
          credentials: "same-origin",
          keepalive: true,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            attemptToken: cur.attempt.attemptToken,
            answers: answersRef.current,
            events: pendingEvents,
          }),
        }
      );
    };
    window.addEventListener("pagehide", handlePageHide);
    return () => window.removeEventListener("pagehide", handlePageHide);
  }, [assessmentId, session, tracker]);

  // Countdown tick synced to server clock
  useEffect(() => {
    if (!session) return;
    const updateTick = () => {
      const serverNow = Date.now() + clockOffsetMs;
      const expiresMs = new Date(session.attempt.expiresAt).getTime();
      const diff = expiresMs - serverNow;
      setRemainingMs(Math.max(0, diff));
      if (diff <= 0 && !autoSubmitTriggeredRef.current) {
        autoSubmitTriggeredRef.current = true;
        void submitExam(true);
      }
    };
    updateTick();
    const id = setInterval(updateTick, 1000);
    return () => clearInterval(id);
  }, [session, clockOffsetMs, submitExam]);

  // Track question views when navigating in ONE_BY_ONE mode
  useEffect(() => {
    if (!session || session.questions.length === 0) return;
    const q = session.questions[currentIndex];
    if (q) {
      tracker.recordQuestionView(q.id);
    }
  }, [session, currentIndex, tracker]);

  async function handleStartExam() {
    setStarting(true);
    setStartError(null);
    try {
      // Stagger synchronized fresh starts slightly (0-2.5s) to smooth 200-student burst
      if (
        examSummary?.examConfig?.timingMode === "SYNCHRONIZED" &&
        !examSummary.examConfig.myAttemptSummary?.activeAttemptId
      ) {
        const jitter = Math.floor(Math.random() * 2500);
        await new Promise((r) => setTimeout(r, jitter));
      }

      const res = await fetch(
        `/api/assessments/${assessmentId}/exam/start`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(pinInput.trim() ? { pin: pinInput.trim() } : {}),
          }),
        }
      );
      const payload = (await res.json().catch(() => ({}))) as StartExamPayload & {
        error?: string;
      };
      if (!res.ok) {
        setStartError(payload.error ?? "Unable to start exam.");
        return;
      }

      const serverOffset =
        new Date(payload.serverTime).getTime() - Date.now();
      setClockOffsetMs(serverOffset);

      let mergedAnswers = { ...(payload.attempt.draftAnswers ?? {}) };
      const local = await getLocalExamDraft(payload.attempt.id);
      if (local && local.dirty) {
        mergedAnswers = { ...mergedAnswers, ...local.draftAnswers };
        dirtyRef.current = true;
        setSyncStatus("local");
      }

      setAnswers(mergedAnswers);
      answersRef.current = mergedAnswers;
      setSession(payload);
    } finally {
      setStarting(false);
    }
  }

  function updateAnswer(questionId: string, nextVal: unknown) {
    setAnswers((prev) => {
      const updated = { ...prev, [questionId]: nextVal };
      answersRef.current = updated;
      dirtyRef.current = true;
      setSyncStatus(isOnline ? "local" : "offline");
      void persistLocal(updated, true);
      return updated;
    });
    tracker.recordAnswerChange(questionId);
  }

  function handleClipboard(
    eventType: "COPY" | "CUT" | "PASTE",
    questionId: string,
    e: ClipboardEvent<HTMLElement>
  ) {
    const pastedLen =
      eventType === "PASTE"
        ? e.clipboardData?.getData("text")?.length ?? 0
        : undefined;
    tracker.recordClipboardEvent(eventType, questionId, pastedLen);
  }

  function isQuestionAnswered(q: SanitizedStudentQuestion): boolean {
    const val = answers[q.id] as Record<string, unknown> | undefined;
    if (!val) return false;
    switch (q.type as ExamQuestionTypeValue) {
      case "MCQ_SINGLE":
        return typeof val.optionId === "string" && val.optionId.length > 0;
      case "MCQ_MULTI":
        return Array.isArray(val.optionIds) && val.optionIds.length > 0;
      case "TRUE_FALSE":
        return typeof val.value === "boolean";
      case "FILL_BLANK": {
        const blanks = val.blanks as Record<string, string> | undefined;
        return Boolean(
          blanks && Object.values(blanks).some((v) => v && v.trim().length > 0)
        );
      }
      case "IDENTIFICATION": {
        if (Array.isArray(val.items)) {
          return (val.items as string[]).some((s) => s && s.trim().length > 0);
        }
        return typeof val.text === "string" && val.text.trim().length > 0;
      }
      case "ESSAY":
        return typeof val.text === "string" && val.text.trim().length > 0;
      default:
        return false;
    }
  }

  function renderQuestionCard(q: SanitizedStudentQuestion, idx: number) {
    const val = (answers[q.id] ?? {}) as Record<string, unknown>;
    const cfg = q.studentConfig;
    const isFlagged = flaggedIds.has(q.id);

    return (
      <div
        key={q.id}
        onCopy={(e) => handleClipboard("COPY", q.id, e)}
        onCut={(e) => handleClipboard("CUT", q.id, e)}
        onPaste={(e) => handleClipboard("PASTE", q.id, e)}
        className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-6 px-2 items-center justify-center rounded-lg bg-indigo-50 text-xs font-bold text-indigo-700">
                Question {idx + 1}
              </span>
              <span className="text-xs font-semibold text-slate-500">
                {q.points} pt{q.points === 1 ? "" : "s"}
              </span>
            </div>
            {q.type !== "FILL_BLANK" && (
              <p className="text-sm sm:text-base font-medium text-slate-900 whitespace-pre-wrap">
                {q.prompt}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              setFlaggedIds((prev) => {
                const next = new Set(prev);
                if (next.has(q.id)) next.delete(q.id);
                else next.add(q.id);
                return next;
              })
            }
            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold border ${
              isFlagged
                ? "border-amber-300 bg-amber-50 text-amber-800"
                : "border-slate-200 text-slate-500 hover:bg-slate-50"
            }`}
          >
            <Flag className="h-3.5 w-3.5" />
            <span>{isFlagged ? "Flagged" : "Flag"}</span>
          </button>
        </div>

        {/* MCQ_SINGLE */}
        {q.type === "MCQ_SINGLE" && (
          <div className="space-y-2">
            {((cfg.options as { id: string; text: string }[]) ?? []).map(
              (opt) => {
                const checked = val.optionId === opt.id;
                return (
                  <label
                    key={opt.id}
                    className={`flex items-center gap-3 rounded-xl border p-3 cursor-pointer text-sm transition-colors ${
                      checked
                        ? "border-indigo-500 bg-indigo-50/70 text-indigo-950 font-medium"
                        : "border-slate-200 hover:bg-slate-50 text-slate-800"
                    }`}
                  >
                    <input
                      type="radio"
                      name={`q_${q.id}`}
                      checked={checked}
                      onChange={() => updateAnswer(q.id, { optionId: opt.id })}
                    />
                    <span>{opt.text}</span>
                  </label>
                );
              }
            )}
          </div>
        )}

        {/* MCQ_MULTI */}
        {q.type === "MCQ_MULTI" && (
          <div className="space-y-2">
            <p className="text-xs text-slate-500">Select all that apply.</p>
            {((cfg.options as { id: string; text: string }[]) ?? []).map(
              (opt) => {
                const selectedIds = Array.isArray(val.optionIds)
                  ? (val.optionIds as string[])
                  : [];
                const checked = selectedIds.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`flex items-center gap-3 rounded-xl border p-3 cursor-pointer text-sm transition-colors ${
                      checked
                        ? "border-indigo-500 bg-indigo-50/70 text-indigo-950 font-medium"
                        : "border-slate-200 hover:bg-slate-50 text-slate-800"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...selectedIds, opt.id]
                          : selectedIds.filter((id) => id !== opt.id);
                        updateAnswer(q.id, { optionIds: next });
                      }}
                    />
                    <span>{opt.text}</span>
                  </label>
                );
              }
            )}
          </div>
        )}

        {/* TRUE_FALSE */}
        {q.type === "TRUE_FALSE" && (
          <div className="grid grid-cols-2 gap-3 max-w-sm">
            {[
              { label: "True", value: true },
              { label: "False", value: false },
            ].map((item) => {
              const checked = val.value === item.value;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => updateAnswer(q.id, { value: item.value })}
                  className={`rounded-xl border px-4 py-3 text-sm font-semibold transition-colors ${
                    checked
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        )}

        {/* FILL_BLANK */}
        {q.type === "FILL_BLANK" && (
          <div className="space-y-3">
            {(() => {
              const template = String(cfg.templateText ?? q.prompt);
              const blanksList = (cfg.blanks as { id: string }[]) ?? [];
              const blankValues =
                val.blanks && typeof val.blanks === "object"
                  ? (val.blanks as Record<string, string>)
                  : {};
              const parts = template.split(/(\[\[[^\]]+\]\])/g);
              const renderedInlineIds = new Set<string>();

              return (
                <>
                  <div className="text-sm sm:text-base text-slate-900 leading-relaxed flex flex-wrap items-center gap-y-2">
                    {parts.map((part, pIdx) => {
                      const match = part.match(/^\[\[([^\]]+)\]\]$/);
                      if (!match) {
                        return (
                          <Fragment key={pIdx}>
                            <span className="whitespace-pre-wrap">{part}</span>
                          </Fragment>
                        );
                      }
                      const bId = match[1]!.trim();
                      renderedInlineIds.add(bId);
                      return (
                        <input
                          key={pIdx}
                          type="text"
                          aria-label={`Blank ${bId}`}
                          placeholder={`Blank ${bId}`}
                          value={blankValues[bId] ?? ""}
                          onChange={(e) =>
                            updateAnswer(q.id, {
                              blanks: {
                                ...blankValues,
                                [bId]: e.target.value,
                              },
                            })
                          }
                          className="mx-1.5 inline-block w-36 sm:w-44 rounded-lg border border-indigo-300 bg-indigo-50/40 px-2.5 py-1 text-sm font-medium text-slate-900 focus:border-indigo-600 focus:bg-white focus:outline-none"
                        />
                      );
                    })}
                  </div>

                  {blanksList
                    .filter((b) => !renderedInlineIds.has(b.id))
                    .map((b) => (
                      <label key={b.id} className="block space-y-1 text-xs">
                        <span className="font-semibold text-slate-600">
                          Blank {b.id}
                        </span>
                        <input
                          type="text"
                          value={blankValues[b.id] ?? ""}
                          onChange={(e) =>
                            updateAnswer(q.id, {
                              blanks: {
                                ...blankValues,
                                [b.id]: e.target.value,
                              },
                            })
                          }
                          className="w-full max-w-md rounded-xl border border-slate-300 px-3 py-2 text-sm"
                        />
                      </label>
                    ))}
                </>
              );
            })()}
          </div>
        )}

        {/* IDENTIFICATION */}
        {q.type === "IDENTIFICATION" && (
          <div className="space-y-2.5">
            {cfg.mode === "MULTI_ITEM" ? (
              (() => {
                const count =
                  typeof cfg.expectedCount === "number" ? cfg.expectedCount : 1;
                const items = Array.isArray(val.items)
                  ? (val.items as string[])
                  : [];
                return Array.from({ length: count }).map((_, itemIdx) => (
                  <label
                    key={itemIdx}
                    className="flex items-center gap-2.5 text-sm"
                  >
                    <span className="w-6 text-xs font-bold text-slate-500">
                      #{itemIdx + 1}
                    </span>
                    <input
                      type="text"
                      placeholder={`Answer ${itemIdx + 1}`}
                      value={items[itemIdx] ?? ""}
                      onChange={(e) => {
                        const next = Array.from({ length: count }).map(
                          (__, j) => (j === itemIdx ? e.target.value : items[j] ?? "")
                        );
                        updateAnswer(q.id, { items: next });
                      }}
                      className="flex-1 max-w-md rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  </label>
                ));
              })()
            ) : (
              <input
                type="text"
                placeholder="Type your answer..."
                value={typeof val.text === "string" ? val.text : ""}
                onChange={(e) => updateAnswer(q.id, { text: e.target.value })}
                className="w-full max-w-lg rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
            )}
          </div>
        )}

        {/* ESSAY */}
        {q.type === "ESSAY" && (
          <div className="space-y-2">
            {typeof cfg.rubric === "string" && cfg.rubric && (
              <p className="text-xs text-slate-500 bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                Guidance: {cfg.rubric}
              </p>
            )}
            <textarea
              rows={6}
              placeholder="Write your response..."
              value={typeof val.text === "string" ? val.text : ""}
              onChange={(e) => updateAnswer(q.id, { text: e.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>
                Word count:{" "}
                <strong>
                  {countWords(typeof val.text === "string" ? val.text : "")}
                </strong>
              </span>
              {Boolean(cfg.minWords || cfg.maxWords) && (
                <span>
                  Target:{" "}
                  {typeof cfg.minWords === "number"
                    ? `min ${cfg.minWords}`
                    : ""}{" "}
                  {typeof cfg.maxWords === "number"
                    ? `max ${cfg.maxWords}`
                    : ""}{" "}
                  words
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  // Pre-start Gate
  if (!session) {
    const cfg = examSummary?.examConfig;
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-sm p-6 space-y-5">
          <Link
            href={`/subjects/${subjectId}`}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Subject</span>
          </Link>

          {loadingMeta ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              Loading exam details...
            </p>
          ) : !examSummary || !cfg ? (
            <p className="text-sm text-rose-700">
              Examination Mode is not configured for this assessment.
            </p>
          ) : (
            <>
              <div className="space-y-1">
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                  {cfg.timingMode === "SYNCHRONIZED"
                    ? "Synchronized Exam"
                    : "Timed Exam"}
                </span>
                <h1 className="text-xl font-bold text-slate-900">
                  {examSummary.title}
                </h1>
                {examSummary.description && (
                  <p className="text-xs text-slate-600">
                    {examSummary.description}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs">
                <div>
                  <span className="text-slate-500 block">Duration</span>
                  <strong className="text-slate-900">
                    {cfg.durationMinutes} minutes
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Questions</span>
                  <strong className="text-slate-900">
                    {cfg.questionCount} ({examSummary.maxScore} pts)
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Attempts Used</span>
                  <strong className="text-slate-900">
                    {cfg.myAttemptSummary?.attemptCount ?? 0} / {cfg.maxAttempts}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500 block">Closes At</span>
                  <strong className="text-slate-900">
                    {cfg.closesAt
                      ? new Date(cfg.closesAt).toLocaleString()
                      : "No fixed close"}
                  </strong>
                </div>
              </div>

              {cfg.unlockMode === "PIN" && (
                <label className="block space-y-1.5 text-xs">
                  <span className="font-semibold text-slate-700 inline-flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-indigo-600" />
                    <span>Enter Exam PIN provided by your teacher</span>
                  </span>
                  <input
                    type="text"
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder="Exam PIN"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                  />
                </label>
              )}

              {startError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                  {startError}
                </div>
              )}

              <button
                type="button"
                disabled={starting || !cfg.isPublished}
                onClick={handleStartExam}
                className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {starting
                  ? "Starting Exam..."
                  : cfg.myAttemptSummary?.activeAttemptId
                    ? "Resume In-Progress Exam"
                    : "Start Exam"}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const questions = session.questions;
  const isOneByOne = session.exam.layoutMode === "ONE_BY_ONE";
  const answeredCount = questions.filter((q) => isQuestionAnswered(q)).length;

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      {/* Distraction-free Sticky Exam Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur px-4 py-3">
        <div className="mx-auto max-w-5xl flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-indigo-600">
              {session.assessment.subjectCode} • Attempt #
              {session.attempt.attemptNumber}
            </p>
            <h1 className="text-sm sm:text-base font-bold text-slate-900 truncate">
              {session.assessment.title}
            </h1>
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                syncStatus === "offline"
                  ? "bg-amber-50 text-amber-800 border border-amber-200"
                  : "bg-slate-100 text-slate-600"
              }`}
            >
              {syncStatus === "offline" ? (
                <>
                  <WifiOff className="h-3 w-3" />
                  <span>Offline (saved locally)</span>
                </>
              ) : syncStatus === "saving" ? (
                <span>Syncing...</span>
              ) : syncStatus === "local" ? (
                <span>Saved locally</span>
              ) : (
                <>
                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                  <span>Synced</span>
                </>
              )}
            </span>

            {remainingMs !== null && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold tabular-nums ${
                  remainingMs <= 300_000
                    ? "bg-rose-50 text-rose-700 border border-rose-200"
                    : "bg-slate-900 text-white"
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>{formatCountdown(remainingMs)}</span>
              </span>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                const unanswered = questions.length - answeredCount;
                const msg =
                  unanswered > 0
                    ? `You still have ${unanswered} unanswered question(s). Submit exam now?`
                    : "Submit your exam now? You cannot edit answers afterward.";
                if (typeof window === "undefined" || window.confirm(msg)) {
                  void submitExam(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{submitting ? "Submitting..." : "Submit"}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pt-6 grid grid-cols-1 lg:grid-cols-4 gap-6">
        {submitError && (
          <div className="lg:col-span-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
            {submitError}
          </div>
        )}

        {/* Question Navigator */}
        <aside className="lg:col-span-1 rounded-2xl border border-slate-200 bg-white p-4 h-fit space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-slate-800">Questions</span>
            <span className="text-slate-500">
              {answeredCount}/{questions.length} answered
            </span>
          </div>
          <div className="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-4 gap-1.5">
            {questions.map((q, idx) => {
              const answered = isQuestionAnswered(q);
              const flagged = flaggedIds.has(q.id);
              const active = isOneByOne && currentIndex === idx;
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => {
                    if (isOneByOne) {
                      setCurrentIndex(idx);
                    } else {
                      document
                        .getElementById(`question_${q.id}`)
                        ?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }
                  }}
                  className={`relative h-9 rounded-lg text-xs font-bold border transition-colors ${
                    active
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : answered
                        ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {idx + 1}
                  {flagged && (
                    <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-amber-400 border border-white" />
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Questions Canvas */}
        <div className="lg:col-span-3 space-y-4">
          {isOneByOne ? (
            <>
              {questions[currentIndex] &&
                renderQuestionCard(questions[currentIndex]!, currentIndex)}
              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                  <span>Previous</span>
                </button>
                <button
                  type="button"
                  disabled={currentIndex >= questions.length - 1}
                  onClick={() =>
                    setCurrentIndex((i) =>
                      Math.min(questions.length - 1, i + 1)
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  <span>Next</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </>
          ) : (
            questions.map((q, idx) => (
              <div key={q.id} id={`question_${q.id}`}>
                {renderQuestionCard(q, idx)}
              </div>
            ))
          )}
        </div>
      </main>
    </div>
  );
}
