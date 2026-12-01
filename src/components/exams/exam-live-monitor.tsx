"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Clock,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { IntegrityEvent } from "@/lib/validations/exams";

interface MonitorRosterRow {
  enrollmentId: string;
  student: {
    id: string;
    fullName: string;
    email: string;
    institutionalId: string | null;
  };
  attemptCount: number;
  latestAttempt: {
    id: string;
    attemptNumber: number;
    status: "IN_PROGRESS" | "SUBMITTED" | "GRADED";
    startedAt: string;
    expiresAt: string;
    extendedMinutes: number;
    submittedAt: string | null;
    reopenedCount: number;
    totalScore: number | null;
    autoScore: number | null;
    manualScore: number | null;
    tabSwitchCount: number;
    totalAwaySeconds: number;
    pasteCount: number;
    deviceAnomalyCount: number;
    lastSyncedAt: string | null;
  } | null;
}

interface MonitorResponse {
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
    isPublished: boolean;
    timingMode: string;
    durationMinutes: number;
    opensAt: string | null;
    closesAt: string | null;
    maxAttempts: number;
    unlockMode: string;
    resultsReleasedAt: string | null;
    questionCount: number;
  };
  roster: MonitorRosterRow[];
  serverTime: string;
}

interface AttemptDetailResponse {
  attempt: {
    id: string;
    attemptNumber: number;
    status: string;
    startedAt: string;
    expiresAt: string;
    submittedAt: string | null;
    tabSwitchCount: number;
    totalAwaySeconds: number;
    pasteCount: number;
    deviceAnomalyCount: number;
    integrityEvents: IntegrityEvent[];
    startIp: string | null;
    lastIp: string | null;
    startDeviceHash: string | null;
    lastDeviceHash: string | null;
    student: {
      fullName: string;
      email: string;
      institutionalId: string | null;
    };
  };
}

function formatEventLabel(ev: IntegrityEvent): string {
  switch (ev.type) {
    case "TAB_HIDDEN":
      return "Switched away from exam tab";
    case "TAB_VISIBLE":
      return `Returned to exam tab (${ev.awaySeconds ?? 0}s away)`;
    case "WINDOW_BLUR":
      return "Window lost focus";
    case "WINDOW_FOCUS":
      return `Window regained focus (${ev.awaySeconds ?? 0}s away)`;
    case "WINDOW_RESIZE":
      return `Window resized / split-screen (${ev.detail ?? ""})`;
    case "PASTE":
      return `Pasted text (${ev.pastedLength ?? 0} chars)`;
    case "COPY":
      return "Copied text";
    case "CUT":
      return "Cut text";
    case "CONCURRENT_TAB":
      return "Duplicate exam tab opened in browser";
    case "QUESTION_VIEW":
      return "Viewed question";
    case "ANSWER_CHANGE":
      return "Updated answer";
    default:
      return ev.type;
  }
}

export function ExamLiveMonitor({
  subjectId,
  assessmentId,
}: {
  subjectId: string;
  assessmentId: string;
}) {
  const queryClient = useQueryClient();
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"ALL" | "IN_PROGRESS" | "FLAGGED">("ALL");
  const [busyAttemptId, setBusyAttemptId] = useState<string | null>(null);
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(
    null
  );

  const { data, isLoading, isFetching, refetch } = useQuery<MonitorResponse>({
    queryKey: ["exam-monitor", assessmentId],
    queryFn: async () => {
      const res = await fetch(
        `/api/assessments/${assessmentId}/exam/monitor`,
        { credentials: "same-origin" }
      );
      if (!res.ok) throw new Error("Unable to load monitor.");
      return (await res.json()) as MonitorResponse;
    },
    refetchInterval: autoRefresh ? 15_000 : false,
    refetchIntervalInBackground: false,
  });

  const { data: detailData, isLoading: loadingDetail } =
    useQuery<AttemptDetailResponse>({
      queryKey: ["exam-attempt-detail", assessmentId, selectedAttemptId],
      queryFn: async () => {
        const res = await fetch(
          `/api/assessments/${assessmentId}/exam/attempts/${selectedAttemptId}`,
          { credentials: "same-origin" }
        );
        if (!res.ok) throw new Error("Unable to load activity timeline.");
        return (await res.json()) as AttemptDetailResponse;
      },
      enabled: Boolean(selectedAttemptId),
    });

  const roster = useMemo(() => data?.roster ?? [], [data?.roster]);

  const stats = useMemo(() => {
    let notStarted = 0;
    let inProgress = 0;
    let submitted = 0;
    let graded = 0;
    let flagged = 0;

    for (const row of roster) {
      const att = row.latestAttempt;
      if (!att) {
        notStarted += 1;
        continue;
      }
      if (att.status === "IN_PROGRESS") inProgress += 1;
      else if (att.status === "SUBMITTED") submitted += 1;
      else if (att.status === "GRADED") graded += 1;

      if (
        att.tabSwitchCount > 0 ||
        att.pasteCount > 0 ||
        att.deviceAnomalyCount > 0
      ) {
        flagged += 1;
      }
    }

    return { notStarted, inProgress, submitted, graded, flagged };
  }, [roster]);

  const filteredRoster = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roster.filter((row) => {
      const att = row.latestAttempt;
      if (filter === "IN_PROGRESS" && att?.status !== "IN_PROGRESS") {
        return false;
      }
      if (
        filter === "FLAGGED" &&
        (!att ||
          (att.tabSwitchCount === 0 &&
            att.pasteCount === 0 &&
            att.deviceAnomalyCount === 0))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        row.student.fullName.toLowerCase().includes(q) ||
        row.student.email.toLowerCase().includes(q) ||
        (row.student.institutionalId ?? "").toLowerCase().includes(q)
      );
    });
  }, [roster, search, filter]);

  async function runAttemptAction(
    attemptId: string,
    payload:
      | { action: "EXTEND_TIME"; extraMinutes: number }
      | { action: "REOPEN"; extraMinutes: number }
      | { action: "FORCE_SUBMIT" }
  ) {
    setBusyAttemptId(attemptId);
    try {
      const res = await fetch(
        `/api/assessments/${assessmentId}/exam/attempts/${attemptId}`,
        {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      if (res.ok) {
        await queryClient.invalidateQueries({
          queryKey: ["exam-monitor", assessmentId],
        });
      }
    } finally {
      setBusyAttemptId(null);
    }
  }

  if (isLoading || !data) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading Exam Monitor...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="rounded-lg bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
            {data.assessment.subjectCode} • {data.assessment.subjectSection}
          </span>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 mt-1">
            {data.assessment.title} — Live Monitor &amp; Activity Tracker
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            <span>Auto-refresh (15s)</span>
          </label>
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
          <Link
            href={`/subjects/${subjectId}/exams/${assessmentId}/builder`}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Builder
          </Link>
          <Link
            href={`/subjects/${subjectId}/exams/${assessmentId}/grade`}
            className="rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            Grade &amp; Release
          </Link>
        </div>
      </section>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: "Not Started", val: stats.notStarted, cls: "text-slate-700" },
          { label: "In Progress", val: stats.inProgress, cls: "text-indigo-700" },
          { label: "Pending Review", val: stats.submitted, cls: "text-amber-700" },
          { label: "Graded", val: stats.graded, cls: "text-emerald-700" },
          { label: "With Activity Flags", val: stats.flagged, cls: "text-rose-700" },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm"
          >
            <p className="text-[11px] font-semibold text-slate-500">
              {card.label}
            </p>
            <p className={`text-2xl font-bold mt-0.5 ${card.cls}`}>
              {card.val}
            </p>
          </div>
        ))}
      </div>

      {/* Filter Toolbar */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search student name, email, or ID..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-xl border border-slate-300 pl-8 pr-3 py-2 text-xs"
            />
          </div>

          <div className="flex items-center gap-1.5 text-xs">
            {(["ALL", "IN_PROGRESS", "FLAGGED"] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-xl px-3 py-1.5 font-semibold ${
                  filter === key
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                {key === "ALL"
                  ? "All Students"
                  : key === "IN_PROGRESS"
                    ? "In Progress"
                    : "Flagged Activity"}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 pr-3 font-semibold">Student</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold">Score</th>
                <th className="py-2.5 px-3 font-semibold">Silent Activity</th>
                <th className="py-2.5 pl-3 font-semibold text-right">
                  Controls
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRoster.map((row) => {
                const att = row.latestAttempt;
                const hasFlags = Boolean(
                  att &&
                    (att.tabSwitchCount > 0 ||
                      att.pasteCount > 0 ||
                      att.deviceAnomalyCount > 0)
                );

                return (
                  <tr key={row.enrollmentId} className="hover:bg-slate-50/70">
                    <td className="py-3 pr-3">
                      <p className="font-semibold text-slate-900">
                        {row.student.fullName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {row.student.institutionalId || row.student.email}
                      </p>
                    </td>
                    <td className="py-3 px-3">
                      {!att ? (
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                          Not Started
                        </span>
                      ) : att.status === "IN_PROGRESS" ? (
                        <div className="space-y-0.5">
                          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                            <Clock className="h-3 w-3" />
                            In Progress (#{att.attemptNumber})
                          </span>
                          <p className="text-[10px] text-slate-500">
                            Ends {new Date(att.expiresAt).toLocaleTimeString()}
                          </p>
                        </div>
                      ) : att.status === "SUBMITTED" ? (
                        <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                          Needs Review (#{att.attemptNumber})
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                          Graded (#{att.attemptNumber})
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 font-semibold text-slate-800">
                      {att && att.totalScore !== null
                        ? `${att.totalScore} / ${data.assessment.maxScore}`
                        : "—"}
                    </td>
                    <td className="py-3 px-3">
                      {!att ? (
                        <span className="text-slate-400">—</span>
                      ) : !hasFlags ? (
                        <button
                          type="button"
                          onClick={() => setSelectedAttemptId(att.id)}
                          className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
                        >
                          <ShieldCheck className="h-3 w-3" />
                          <span>Clean • View Log</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSelectedAttemptId(att.id)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          <span>
                            {att.tabSwitchCount} blur ({att.totalAwaySeconds}s)
                            {att.pasteCount > 0
                              ? ` • ${att.pasteCount} paste`
                              : ""}
                            {att.deviceAnomalyCount > 0
                              ? ` • IP/Dev`
                              : ""}
                          </span>
                        </button>
                      )}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      {att && !data.assessment.isArchived && (
                        <div className="inline-flex items-center gap-1.5">
                          {att.status === "IN_PROGRESS" ? (
                            <>
                              <button
                                type="button"
                                disabled={busyAttemptId === att.id}
                                onClick={() =>
                                  runAttemptAction(att.id, {
                                    action: "EXTEND_TIME",
                                    extraMinutes: 10,
                                  })
                                }
                                className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                +10m
                              </button>
                              <button
                                type="button"
                                disabled={busyAttemptId === att.id}
                                onClick={() =>
                                  runAttemptAction(att.id, {
                                    action: "FORCE_SUBMIT",
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                              >
                                <Send className="h-3 w-3" />
                                <span>Force Submit</span>
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={busyAttemptId === att.id}
                              onClick={() =>
                                runAttemptAction(att.id, {
                                  action: "REOPEN",
                                  extraMinutes: 15,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Reopen (+15m)</span>
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Activity Timeline Modal */}
      {selectedAttemptId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-xl p-5 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-indigo-600" />
                <h3 className="text-base font-bold text-slate-900">
                  Student Activity Timeline
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAttemptId(null)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {loadingDetail || !detailData ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                Loading activity timeline...
              </p>
            ) : (
              <div className="space-y-4 overflow-y-auto pr-1">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <span className="text-slate-500 block">Student</span>
                    <strong className="text-slate-900">
                      {detailData.attempt.student.fullName}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Tab Switches</span>
                    <strong className="text-slate-900">
                      {detailData.attempt.tabSwitchCount} (
                      {detailData.attempt.totalAwaySeconds}s away)
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Pastes</span>
                    <strong className="text-slate-900">
                      {detailData.attempt.pasteCount}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Start / Last IP</span>
                    <strong className="text-slate-900">
                      {detailData.attempt.startIp ?? "—"} /{" "}
                      {detailData.attempt.lastIp ?? "—"}
                    </strong>
                  </div>
                </div>

                {detailData.attempt.integrityEvents.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-6">
                    No activity events recorded for this attempt.
                  </p>
                ) : (
                  <ul className="space-y-2 text-xs">
                    {detailData.attempt.integrityEvents.map((ev, idx) => (
                      <li
                        key={idx}
                        className="flex items-start justify-between gap-3 rounded-xl border border-slate-100 px-3 py-2"
                      >
                        <span
                          className={
                            ev.type === "PASTE" ||
                            ev.type === "CONCURRENT_TAB" ||
                            ev.type === "TAB_HIDDEN" ||
                            ev.type === "WINDOW_BLUR"
                              ? "font-semibold text-rose-700"
                              : "text-slate-700"
                          }
                        >
                          {formatEventLabel(ev)}
                        </span>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {new Date(ev.at).toLocaleTimeString()}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
