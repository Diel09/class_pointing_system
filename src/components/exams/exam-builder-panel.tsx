"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Lock,
  Pencil,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import type { ExamQuestionTypeValue } from "@/lib/validations/exams";

interface ExamConfigDto {
  id: string;
  assessmentId: string;
  subjectId: string;
  isPublished: boolean;
  timingMode: "SYNCHRONIZED" | "FLEXIBLE_WINDOW";
  durationMinutes: number;
  opensAt: string | null;
  closesAt: string | null;
  maxAttempts: number;
  scorePolicy: "HIGHEST" | "LATEST";
  layoutMode: "ALL_AT_ONCE" | "ONE_BY_ONE";
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  unlockMode: "NONE" | "PIN";
  hasUnlockPin: boolean;
  resultsReleasedAt: string | null;
  answerKeyReleased: boolean;
  questionCount: number;
  attemptCount: number;
}

interface ExamQuestionDto {
  id: string;
  examId: string;
  type: ExamQuestionTypeValue;
  prompt: string;
  points: number;
  sortOrder: number;
  configJson: Record<string, unknown>;
}

interface ExamBuilderResponse {
  assessment: {
    id: string;
    subjectId: string;
    title: string;
    description: string | null;
    maxScore: number;
    isArchived: boolean;
    subjectCode: string;
    subjectTitle: string;
    subjectSection: string;
  };
  exam: ExamConfigDto | null;
  questions: ExamQuestionDto[];
}

interface TeacherSubjectOption {
  id: string;
  code: string;
  title: string;
  section: string;
  isArchived: boolean;
}

interface GradeCategoryOption {
  id: string;
  name: string;
  termKey: string;
  categoryType: string;
}

interface TierDraft {
  text: string;
  creditPct: number;
}

interface BlankDraft {
  id: string;
  weight: string;
  caseSensitive: boolean;
  acceptedAnswers: TierDraft[];
}

interface IdentificationItemDraft {
  acceptedAnswers: TierDraft[];
}

const QUESTION_TYPE_LABELS: Record<ExamQuestionTypeValue, string> = {
  MCQ_SINGLE: "Multiple Choice (Single)",
  MCQ_MULTI: "Multiple Choice (Multi-Select)",
  TRUE_FALSE: "True / False",
  FILL_BLANK: "Fill in the Blanks",
  IDENTIFICATION: "Identification / Short Answer",
  ESSAY: "Essay",
};

function toLocalDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function toIsoOrNull(localVal: string): string | null {
  if (!localVal.trim()) return null;
  const d = new Date(localVal);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function ExamBuilderPanel({
  subjectId,
  assessmentId,
}: {
  subjectId: string;
  assessmentId: string;
}) {
  const queryClient = useQueryClient();

  const { data, isLoading, error } = useQuery<ExamBuilderResponse>({
    queryKey: ["exam-builder", assessmentId],
    queryFn: async () => {
      const res = await fetch(`/api/assessments/${assessmentId}/exam`, {
        credentials: "same-origin",
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error ?? "Failed to load exam builder.");
      }
      return (await res.json()) as ExamBuilderResponse;
    },
  });

  // Settings form state
  const [isPublished, setIsPublished] = useState(false);
  const [timingMode, setTimingMode] = useState<"SYNCHRONIZED" | "FLEXIBLE_WINDOW">(
    "FLEXIBLE_WINDOW"
  );
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [opensAt, setOpensAt] = useState("");
  const [closesAt, setClosesAt] = useState("");
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [scorePolicy, setScorePolicy] = useState<"HIGHEST" | "LATEST">("HIGHEST");
  const [layoutMode, setLayoutMode] = useState<"ALL_AT_ONCE" | "ONE_BY_ONE">(
    "ALL_AT_ONCE"
  );
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [unlockMode, setUnlockMode] = useState<"NONE" | "PIN">("NONE");
  const [unlockPin, setUnlockPin] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  // Question editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [qType, setQType] = useState<ExamQuestionTypeValue>("MCQ_SINGLE");
  const [qPrompt, setQPrompt] = useState("");
  const [qPoints, setQPoints] = useState(1);
  const [qOptions, setQOptions] = useState<{ id: string; text: string }[]>([
    { id: "opt_1", text: "" },
    { id: "opt_2", text: "" },
    { id: "opt_3", text: "" },
    { id: "opt_4", text: "" },
  ]);
  const [qCorrectOptionId, setQCorrectOptionId] = useState("opt_1");
  const [qCorrectOptionIds, setQCorrectOptionIds] = useState<string[]>(["opt_1"]);
  const [qTrueFalse, setQTrueFalse] = useState(true);
  const [qBlanks, setQBlanks] = useState<BlankDraft[]>([
    {
      id: "1",
      weight: "",
      caseSensitive: false,
      acceptedAnswers: [{ text: "", creditPct: 100 }],
    },
  ]);
  const [qIdMode, setQIdMode] = useState<"SINGLE" | "MULTI_ITEM">("SINGLE");
  const [qIdExpectedCount, setQIdExpectedCount] = useState(1);
  const [qIdOrderMatters, setQIdOrderMatters] = useState(false);
  const [qIdCaseSensitive, setQIdCaseSensitive] = useState(false);
  const [qIdItems, setQIdItems] = useState<IdentificationItemDraft[]>([
    { acceptedAnswers: [{ text: "", creditPct: 100 }] },
  ]);
  const [qEssayRubric, setQEssayRubric] = useState("");
  const [qEssayMinWords, setQEssayMinWords] = useState("");
  const [qEssayMaxWords, setQEssayMaxWords] = useState("");
  const [savingQuestion, setSavingQuestion] = useState(false);
  const [questionError, setQuestionError] = useState<string | null>(null);

  // Import modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importErrorsList, setImportErrorsList] = useState<string[]>([]);

  // Clone modal state
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneSubjectId, setCloneSubjectId] = useState(subjectId);
  const [cloneCategoryId, setCloneCategoryId] = useState("");
  const [cloneTitle, setCloneTitle] = useState("");
  const [cloning, setCloning] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);
  const [cloneSuccess, setCloneSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!data?.exam) return;
    const e = data.exam;
    setIsPublished(e.isPublished);
    setTimingMode(e.timingMode);
    setDurationMinutes(e.durationMinutes);
    setOpensAt(toLocalDateTimeInput(e.opensAt));
    setClosesAt(toLocalDateTimeInput(e.closesAt));
    setMaxAttempts(e.maxAttempts);
    setScorePolicy(e.scorePolicy);
    setLayoutMode(e.layoutMode);
    setShuffleQuestions(e.shuffleQuestions);
    setShuffleOptions(e.shuffleOptions);
    setUnlockMode(e.unlockMode);
  }, [data?.exam]);

  const { data: subjectsData } = useQuery<{ subjects: TeacherSubjectOption[] }>({
    queryKey: ["teacher-subjects-list"],
    queryFn: async () => {
      const res = await fetch("/api/subjects", { credentials: "same-origin" });
      if (!res.ok) return { subjects: [] };
      return (await res.json()) as { subjects: TeacherSubjectOption[] };
    },
    enabled: cloneOpen,
  });

  const { data: cloneCatsData } = useQuery<{ categories: GradeCategoryOption[] }>({
    queryKey: ["subject-computation", cloneSubjectId],
    queryFn: async () => {
      const res = await fetch(`/api/subjects/${cloneSubjectId}/computation`, {
        credentials: "same-origin",
      });
      if (!res.ok) return { categories: [] };
      return (await res.json()) as { categories: GradeCategoryOption[] };
    },
    enabled: cloneOpen && Boolean(cloneSubjectId),
  });

  const targetAssessmentCats = (cloneCatsData?.categories ?? []).filter(
    (c) => c.categoryType === "ASSESSMENT"
  );

  useEffect(() => {
    if (
      cloneOpen &&
      targetAssessmentCats.length > 0 &&
      !targetAssessmentCats.some((c) => c.id === cloneCategoryId)
    ) {
      setCloneCategoryId(targetAssessmentCats[0]!.id);
    }
  }, [cloneOpen, targetAssessmentCats, cloneCategoryId]);

  const exam = data?.exam ?? null;
  const questions = data?.questions ?? [];
  const assessment = data?.assessment;
  const isArchived = Boolean(assessment?.isArchived);
  const hasAttempts = Boolean(exam && exam.attemptCount > 0);
  const lockedForEdits = isArchived || hasAttempts;

  async function saveSettings(overridePublish?: boolean) {
    setSavingSettings(true);
    setSettingsMsg(null);
    try {
      const nextPublish =
        overridePublish !== undefined ? overridePublish : isPublished;
      const res = await fetch(`/api/assessments/${assessmentId}/exam`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          isPublished: nextPublish,
          timingMode,
          durationMinutes: Number(durationMinutes),
          opensAt: toIsoOrNull(opensAt),
          closesAt: toIsoOrNull(closesAt),
          maxAttempts: Number(maxAttempts),
          scorePolicy,
          layoutMode,
          shuffleQuestions,
          shuffleOptions,
          unlockMode,
          unlockPin:
            unlockMode === "PIN" && unlockPin.trim() ? unlockPin.trim() : null,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        exam?: ExamConfigDto;
      };
      if (!res.ok) {
        setSettingsMsg({
          type: "err",
          text: payload.error ?? "Failed to save settings.",
        });
        return;
      }
      setIsPublished(Boolean(payload.exam?.isPublished));
      setUnlockPin("");
      setSettingsMsg({
        type: "ok",
        text: nextPublish
          ? "Exam settings saved & published."
          : "Exam settings saved as draft.",
      });
      await queryClient.invalidateQueries({
        queryKey: ["exam-builder", assessmentId],
      });
      await queryClient.invalidateQueries({
        queryKey: ["subject-assessments", subjectId],
      });
    } finally {
      setSavingSettings(false);
    }
  }

  function resetQuestionEditor() {
    setEditingQuestionId(null);
    setQType("MCQ_SINGLE");
    setQPrompt("");
    setQPoints(1);
    setQOptions([
      { id: "opt_1", text: "" },
      { id: "opt_2", text: "" },
      { id: "opt_3", text: "" },
      { id: "opt_4", text: "" },
    ]);
    setQCorrectOptionId("opt_1");
    setQCorrectOptionIds(["opt_1"]);
    setQTrueFalse(true);
    setQBlanks([
      {
        id: "1",
        weight: "",
        caseSensitive: false,
        acceptedAnswers: [{ text: "", creditPct: 100 }],
      },
    ]);
    setQIdMode("SINGLE");
    setQIdExpectedCount(1);
    setQIdOrderMatters(false);
    setQIdCaseSensitive(false);
    setQIdItems([{ acceptedAnswers: [{ text: "", creditPct: 100 }] }]);
    setQEssayRubric("");
    setQEssayMinWords("");
    setQEssayMaxWords("");
    setQuestionError(null);
  }

  function openNewQuestion() {
    resetQuestionEditor();
    setEditorOpen(true);
  }

  function openEditQuestion(q: ExamQuestionDto) {
    resetQuestionEditor();
    setEditingQuestionId(q.id);
    setQType(q.type);
    setQPrompt(q.prompt);
    setQPoints(q.points);
    const cfg = q.configJson ?? {};

    if (q.type === "MCQ_SINGLE" || q.type === "MCQ_MULTI") {
      const opts = Array.isArray(cfg.options)
        ? (cfg.options as { id: string; text: string }[])
        : [];
      setQOptions(
        opts.length >= 2
          ? opts
          : [
              { id: "opt_1", text: "" },
              { id: "opt_2", text: "" },
            ]
      );
      if (q.type === "MCQ_SINGLE") {
        setQCorrectOptionId(
          typeof cfg.correctOptionId === "string"
            ? cfg.correctOptionId
            : opts[0]?.id ?? "opt_1"
        );
      } else {
        setQCorrectOptionIds(
          Array.isArray(cfg.correctOptionIds)
            ? (cfg.correctOptionIds as string[])
            : []
        );
      }
    } else if (q.type === "TRUE_FALSE") {
      setQTrueFalse(Boolean(cfg.correctValue));
    } else if (q.type === "FILL_BLANK") {
      const blanks = Array.isArray(cfg.blanks)
        ? (cfg.blanks as {
            id: string;
            weight?: number;
            caseSensitive?: boolean;
            acceptedAnswers?: TierDraft[];
          }[])
        : [];
      setQBlanks(
        blanks.length > 0
          ? blanks.map((b) => ({
              id: b.id,
              weight: b.weight ? String(b.weight) : "",
              caseSensitive: Boolean(b.caseSensitive),
              acceptedAnswers:
                b.acceptedAnswers && b.acceptedAnswers.length > 0
                  ? b.acceptedAnswers.map((t) => ({
                      text: t.text,
                      creditPct: t.creditPct ?? 100,
                    }))
                  : [{ text: "", creditPct: 100 }],
            }))
          : [
              {
                id: "1",
                weight: "",
                caseSensitive: false,
                acceptedAnswers: [{ text: "", creditPct: 100 }],
              },
            ]
      );
    } else if (q.type === "IDENTIFICATION") {
      const mode = cfg.mode === "MULTI_ITEM" ? "MULTI_ITEM" : "SINGLE";
      setQIdMode(mode);
      setQIdOrderMatters(Boolean(cfg.orderMatters));
      setQIdCaseSensitive(Boolean(cfg.caseSensitive));
      const items = Array.isArray(cfg.acceptedItems)
        ? (cfg.acceptedItems as { acceptedAnswers?: TierDraft[] }[])
        : [];
      setQIdItems(
        items.length > 0
          ? items.map((it) => ({
              acceptedAnswers:
                it.acceptedAnswers && it.acceptedAnswers.length > 0
                  ? it.acceptedAnswers.map((t) => ({
                      text: t.text,
                      creditPct: t.creditPct ?? 100,
                    }))
                  : [{ text: "", creditPct: 100 }],
            }))
          : [{ acceptedAnswers: [{ text: "", creditPct: 100 }] }]
      );
      setQIdExpectedCount(
        typeof cfg.expectedCount === "number"
          ? cfg.expectedCount
          : Math.max(1, items.length)
      );
    } else if (q.type === "ESSAY") {
      setQEssayRubric(typeof cfg.rubric === "string" ? cfg.rubric : "");
      setQEssayMinWords(
        typeof cfg.minWords === "number" ? String(cfg.minWords) : ""
      );
      setQEssayMaxWords(
        typeof cfg.maxWords === "number" ? String(cfg.maxWords) : ""
      );
    }

    setEditorOpen(true);
  }

  function syncBlanksFromPrompt() {
    const matches = Array.from(qPrompt.matchAll(/\[\[([^\]]+)\]\]/g)).map(
      (m) => m[1]!.trim()
    );
    const uniqueIds = Array.from(new Set(matches.filter(Boolean)));
    if (uniqueIds.length === 0) return;

    setQBlanks((prev) => {
      const byId = new Map(prev.map((b) => [b.id, b]));
      return uniqueIds.map(
        (id) =>
          byId.get(id) ?? {
            id,
            weight: "",
            caseSensitive: false,
            acceptedAnswers: [{ text: "", creditPct: 100 }],
          }
      );
    });
  }

  async function handleSaveQuestion(e: FormEvent) {
    e.preventDefault();
    setSavingQuestion(true);
    setQuestionError(null);

    try {
      // Ensure ExamConfig exists first if teacher clicked Add Question before saving settings
      if (!exam) {
        const initRes = await fetch(`/api/assessments/${assessmentId}/exam`, {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            isPublished: false,
            timingMode,
            durationMinutes: Number(durationMinutes),
          }),
        });
        if (!initRes.ok) {
          setQuestionError("Please save Exam Settings first.");
          return;
        }
      }

      let configJson: Record<string, unknown> = {};
      if (qType === "MCQ_SINGLE") {
        const cleanOpts = qOptions.filter((o) => o.text.trim());
        configJson = {
          options: cleanOpts.map((o) => ({ id: o.id, text: o.text.trim() })),
          correctOptionId: qCorrectOptionId,
        };
      } else if (qType === "MCQ_MULTI") {
        const cleanOpts = qOptions.filter((o) => o.text.trim());
        const validIds = new Set(cleanOpts.map((o) => o.id));
        configJson = {
          options: cleanOpts.map((o) => ({ id: o.id, text: o.text.trim() })),
          correctOptionIds: qCorrectOptionIds.filter((id) => validIds.has(id)),
        };
      } else if (qType === "TRUE_FALSE") {
        configJson = { correctValue: qTrueFalse };
      } else if (qType === "FILL_BLANK") {
        configJson = {
          templateText: qPrompt.trim(),
          blanks: qBlanks.map((b) => ({
            id: b.id.trim(),
            ...(b.weight.trim() && Number(b.weight) > 0
              ? { weight: Number(b.weight) }
              : {}),
            caseSensitive: b.caseSensitive,
            acceptedAnswers: b.acceptedAnswers
              .filter((a) => a.text.trim())
              .map((a) => ({
                text: a.text.trim(),
                creditPct: Number(a.creditPct) || 100,
              })),
          })),
        };
      } else if (qType === "IDENTIFICATION") {
        const cleanedItems = (
          qIdMode === "SINGLE" ? qIdItems.slice(0, 1) : qIdItems
        ).map((item) => ({
          acceptedAnswers: item.acceptedAnswers
            .filter((a) => a.text.trim())
            .map((a) => ({
              text: a.text.trim(),
              creditPct: Number(a.creditPct) || 100,
            })),
        }));
        configJson = {
          mode: qIdMode,
          ...(qIdMode === "MULTI_ITEM"
            ? {
                expectedCount: Math.max(
                  1,
                  Math.min(cleanedItems.length, Number(qIdExpectedCount) || 1)
                ),
                orderMatters: qIdOrderMatters,
              }
            : {}),
          acceptedItems: cleanedItems,
          caseSensitive: qIdCaseSensitive,
        };
      } else {
        configJson = {
          rubric: qEssayRubric.trim() || null,
          minWords: qEssayMinWords.trim() ? Number(qEssayMinWords) : null,
          maxWords: qEssayMaxWords.trim() ? Number(qEssayMaxWords) : null,
        };
      }

      const url = editingQuestionId
        ? `/api/assessments/${assessmentId}/exam/questions/${editingQuestionId}`
        : `/api/assessments/${assessmentId}/exam/questions`;

      const res = await fetch(url, {
        method: editingQuestionId ? "PATCH" : "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: qType,
          prompt: qPrompt.trim(),
          points: Number(qPoints),
          configJson,
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setQuestionError(payload.error ?? "Failed to save question.");
        return;
      }

      setEditorOpen(false);
      await queryClient.invalidateQueries({
        queryKey: ["exam-builder", assessmentId],
      });
    } finally {
      setSavingQuestion(false);
    }
  }

  async function handleDeleteQuestion(questionId: string) {
    if (
      typeof window !== "undefined" &&
      !window.confirm("Delete this question from the exam?")
    ) {
      return;
    }
    const res = await fetch(
      `/api/assessments/${assessmentId}/exam/questions/${questionId}`,
      {
        method: "DELETE",
        credentials: "same-origin",
      }
    );
    if (res.ok) {
      await queryClient.invalidateQueries({
        queryKey: ["exam-builder", assessmentId],
      });
    }
  }

  async function handleMoveQuestion(index: number, direction: -1 | 1) {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= questions.length) return;
    const ids = questions.map((q) => q.id);
    [ids[index], ids[targetIdx]] = [ids[targetIdx]!, ids[index]!];

    await fetch(`/api/assessments/${assessmentId}/exam/questions`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ questionIds: ids }),
    });
    await queryClient.invalidateQueries({
      queryKey: ["exam-builder", assessmentId],
    });
  }

  async function handleImportUpload(e: FormEvent) {
    e.preventDefault();
    if (!importFile) {
      setImportError("Please select the filled .xlsx template or .csv file.");
      return;
    }
    setImporting(true);
    setImportError(null);
    setImportErrorsList([]);

    try {
      const formData = new FormData();
      formData.append("file", importFile);
      formData.append("replaceExisting", replaceExisting ? "true" : "false");

      const res = await fetch(`/api/assessments/${assessmentId}/exam/import`, {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        errors?: string[];
      };
      if (!res.ok) {
        setImportError(payload.error ?? "Failed to import questions.");
        setImportErrorsList(payload.errors ?? []);
        return;
      }

      setImportOpen(false);
      setImportFile(null);
      await queryClient.invalidateQueries({
        queryKey: ["exam-builder", assessmentId],
      });
    } finally {
      setImporting(false);
    }
  }

  async function handleCloneExam(e: FormEvent) {
    e.preventDefault();
    setCloning(true);
    setCloneError(null);
    setCloneSuccess(null);

    try {
      const res = await fetch(`/api/assessments/${assessmentId}/exam/clone`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetSubjectId: cloneSubjectId,
          targetCategoryId: cloneCategoryId,
          title: cloneTitle.trim() || undefined,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        title?: string;
      };
      if (!res.ok) {
        setCloneError(payload.error ?? "Unable to clone exam.");
        return;
      }
      setCloneSuccess(`Cloned "${payload.title}" as a draft exam.`);
      await queryClient.invalidateQueries({
        queryKey: ["subject-assessments", cloneSubjectId],
      });
    } finally {
      setCloning(false);
    }
  }

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Loading Exam Builder...
      </div>
    );
  }

  if (error || !assessment) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">
        {error instanceof Error ? error.message : "Exam not found."}
      </div>
    );
  }

  const totalQuestionPoints = questions.reduce((acc, q) => acc + q.points, 0);

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="rounded-lg bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
              {assessment.subjectCode} • {assessment.subjectSection}
            </span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                exam?.isPublished
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  : "bg-amber-50 text-amber-800 border border-amber-200"
              }`}
            >
              {exam?.isPublished ? "Published" : "Draft"}
            </span>
            <span className="text-xs text-slate-500">
              {questions.length} questions • {totalQuestionPoints} total pts
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">
            {assessment.title} — Exam Builder
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setCloneTitle(`${assessment.title} (Copy)`);
              setCloneSuccess(null);
              setCloneError(null);
              setCloneOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>Clone Exam</span>
          </button>
          <Link
            href={`/subjects/${subjectId}/exams/${assessmentId}/monitor`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            <span>Live Monitor</span>
          </Link>
          <Link
            href={`/subjects/${subjectId}/exams/${assessmentId}/grade`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <span>Grade &amp; Release</span>
          </Link>
        </div>
      </section>

      {hasAttempts && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-center gap-2.5">
          <Lock className="h-4 w-4 shrink-0 text-amber-700" />
          <span>
            {exam?.attemptCount} student attempt(s) have already started.
            Questions are locked so existing responses stay consistent, though
            you can still adjust settings, open/close times, or extend timers in
            the Live Monitor.
          </span>
        </div>
      )}

      {/* Exam Settings */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Exam Timing, Security &amp; Delivery
            </h2>
            <p className="text-xs text-slate-500">
              Supports Synchronized rooms (up to 200 concurrent students) or
              Flexible availability windows.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={savingSettings || isArchived}
              onClick={() => saveSettings(false)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>Save Draft</span>
            </button>
            <button
              type="button"
              disabled={savingSettings || isArchived}
              onClick={() => saveSettings(!isPublished)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{isPublished ? "Unpublish" : "Save & Publish"}</span>
            </button>
          </div>
        </div>

        {settingsMsg && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
              settingsMsg.type === "ok"
                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                : "bg-rose-50 text-rose-700 border border-rose-200"
            }`}
          >
            {settingsMsg.text}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="space-y-1 text-xs">
            <span className="font-semibold text-slate-700">Timing Mode</span>
            <select
              value={timingMode}
              disabled={isArchived}
              onChange={(e) =>
                setTimingMode(
                  e.target.value as "SYNCHRONIZED" | "FLEXIBLE_WINDOW"
                )
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="FLEXIBLE_WINDOW">
                Flexible Window (personal timer)
              </option>
              <option value="SYNCHRONIZED">
                Synchronized (fixed start &amp; end)
              </option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-semibold text-slate-700">
              Duration (minutes)
            </span>
            <input
              type="number"
              min={1}
              max={480}
              disabled={isArchived}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-semibold text-slate-700">
              Opens At {timingMode === "SYNCHRONIZED" ? "*" : "(optional)"}
            </span>
            <input
              type="datetime-local"
              disabled={isArchived}
              value={opensAt}
              onChange={(e) => setOpensAt(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-semibold text-slate-700">
              Closes At {timingMode === "SYNCHRONIZED" ? "*" : "(optional)"}
            </span>
            <input
              type="datetime-local"
              disabled={isArchived}
              value={closesAt}
              onChange={(e) => setClosesAt(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-semibold text-slate-700">Max Attempts</span>
            <input
              type="number"
              min={1}
              max={10}
              disabled={isArchived}
              value={maxAttempts}
              onChange={(e) => setMaxAttempts(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-semibold text-slate-700">
              Multi-Attempt Score Policy
            </span>
            <select
              value={scorePolicy}
              disabled={isArchived}
              onChange={(e) =>
                setScorePolicy(e.target.value as "HIGHEST" | "LATEST")
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="HIGHEST">Keep Highest Score</option>
              <option value="LATEST">Keep Latest Attempt</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-semibold text-slate-700">
              Runner Navigation Layout
            </span>
            <select
              value={layoutMode}
              disabled={isArchived}
              onChange={(e) =>
                setLayoutMode(e.target.value as "ALL_AT_ONCE" | "ONE_BY_ONE")
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="ALL_AT_ONCE">All Questions Scrollable</option>
              <option value="ONE_BY_ONE">One Question at a Time</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-semibold text-slate-700">Access Gate</span>
            <select
              value={unlockMode}
              disabled={isArchived}
              onChange={(e) => setUnlockMode(e.target.value as "NONE" | "PIN")}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            >
              <option value="NONE">Open to Enrolled Students</option>
              <option value="PIN">Require Exam PIN</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-6 pt-1 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={shuffleQuestions}
              disabled={isArchived}
              onChange={(e) => setShuffleQuestions(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600"
            />
            <span className="font-medium text-slate-700">
              Shuffle Question Order
            </span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={shuffleOptions}
              disabled={isArchived}
              onChange={(e) => setShuffleOptions(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600"
            />
            <span className="font-medium text-slate-700">
              Shuffle MCQ Options
            </span>
          </label>

          {unlockMode === "PIN" && (
            <label className="inline-flex items-center gap-2">
              <span className="font-semibold text-slate-700">Exam PIN:</span>
              <input
                type="text"
                placeholder={
                  exam?.hasUnlockPin ? "PIN set (enter to change)" : "4-12 chars"
                }
                value={unlockPin}
                disabled={isArchived}
                onChange={(e) => setUnlockPin(e.target.value)}
                className="w-44 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
              />
            </label>
          )}
        </div>
      </section>

      {/* Questions Section */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Exam Questions ({questions.length})
            </h2>
            <p className="text-xs text-slate-500">
              Supports MCQ (single/multi), True/False, Fill in the Blanks,
              Identification (single or multi-item with partial credit), and
              Essays.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/api/assessments/${assessmentId}/exam/import`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5 text-emerald-600" />
              <span>Download .xlsx Template</span>
            </a>
            <button
              type="button"
              disabled={lockedForEdits}
              onClick={() => {
                setImportError(null);
                setImportErrorsList([]);
                setImportOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5 text-indigo-600" />
              <span>Upload Template</span>
            </button>
            <button
              type="button"
              disabled={lockedForEdits}
              onClick={openNewQuestion}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Question</span>
            </button>
          </div>
        </div>

        {questions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500 space-y-2">
            <FileSpreadsheet className="h-8 w-8 mx-auto text-slate-400" />
            <p className="font-medium text-slate-700">No questions added yet.</p>
            <p>
              Click <strong>Add Question</strong> or{" "}
              <strong>Download .xlsx Template</strong>, fill it in Excel/Sheets,
              and upload it right back here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {questions.map((q, index) => (
              <div
                key={q.id}
                className="rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 hover:border-slate-300 transition-colors"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-slate-100 text-xs font-bold text-slate-700">
                      {index + 1}
                    </span>
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                      {QUESTION_TYPE_LABELS[q.type]}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      {q.points} pt{q.points === 1 ? "" : "s"}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 whitespace-pre-wrap break-words">
                    {q.prompt}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={lockedForEdits || index === 0}
                    onClick={() => handleMoveQuestion(index, -1)}
                    title="Move Up"
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={lockedForEdits || index === questions.length - 1}
                    onClick={() => handleMoveQuestion(index, 1)}
                    title="Move Down"
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={lockedForEdits}
                    onClick={() => openEditQuestion(q)}
                    title="Edit Question"
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={lockedForEdits}
                    onClick={() => handleDeleteQuestion(q.id)}
                    title="Delete Question"
                    className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Question Editor Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveQuestion}
            className="w-full max-w-2xl rounded-2xl bg-white shadow-xl border border-slate-200 p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingQuestionId ? "Edit Question" : "New Question"}
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {questionError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
                {questionError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="sm:col-span-2 space-y-1 text-xs">
                <span className="font-semibold text-slate-700">
                  Question Type
                </span>
                <select
                  value={qType}
                  onChange={(e) =>
                    setQType(e.target.value as ExamQuestionTypeValue)
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                >
                  {Object.entries(QUESTION_TYPE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs">
                <span className="font-semibold text-slate-700">Points</span>
                <input
                  type="number"
                  step="0.25"
                  min={0.25}
                  max={1000}
                  value={qPoints}
                  onChange={(e) => setQPoints(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-slate-700">
                Question Prompt{" "}
                {qType === "FILL_BLANK"
                  ? "(use [[1]], [[2]] for blanks)"
                  : ""}
              </span>
              <textarea
                rows={3}
                required
                value={qPrompt}
                onChange={(e) => setQPrompt(e.target.value)}
                placeholder={
                  qType === "FILL_BLANK"
                    ? "Example: The powerhouse of the cell is [[1]], and energy currency is [[2]]."
                    : "Enter the question text..."
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </label>

            {/* MCQ Single / Multi */}
            {(qType === "MCQ_SINGLE" || qType === "MCQ_MULTI") && (
              <div className="space-y-2 rounded-xl border border-slate-200 p-3 bg-slate-50/50">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    Options (mark{" "}
                    {qType === "MCQ_SINGLE"
                      ? "the correct option"
                      : "all correct options — partial credit applies"}
                    )
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setQOptions((prev) => [
                        ...prev,
                        { id: `opt_${Date.now()}`, text: "" },
                      ])
                    }
                    className="text-xs font-semibold text-indigo-600 hover:underline"
                  >
                    + Add Option
                  </button>
                </div>
                {qOptions.map((opt, idx) => (
                  <div key={opt.id} className="flex items-center gap-2">
                    {qType === "MCQ_SINGLE" ? (
                      <input
                        type="radio"
                        name="correct-mcq"
                        checked={qCorrectOptionId === opt.id}
                        onChange={() => setQCorrectOptionId(opt.id)}
                      />
                    ) : (
                      <input
                        type="checkbox"
                        checked={qCorrectOptionIds.includes(opt.id)}
                        onChange={(e) => {
                          setQCorrectOptionIds((prev) =>
                            e.target.checked
                              ? [...prev, opt.id]
                              : prev.filter((id) => id !== opt.id)
                          );
                        }}
                      />
                    )}
                    <input
                      type="text"
                      value={opt.text}
                      placeholder={`Option ${idx + 1}`}
                      onChange={(e) =>
                        setQOptions((prev) =>
                          prev.map((o) =>
                            o.id === opt.id ? { ...o, text: e.target.value } : o
                          )
                        )
                      }
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    {qOptions.length > 2 && (
                      <button
                        type="button"
                        onClick={() =>
                          setQOptions((prev) =>
                            prev.filter((o) => o.id !== opt.id)
                          )
                        }
                        className="text-rose-500 hover:text-rose-700 p-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* True/False */}
            {qType === "TRUE_FALSE" && (
              <div className="flex items-center gap-4 rounded-xl border border-slate-200 p-3 text-xs">
                <span className="font-semibold text-slate-700">
                  Correct Answer:
                </span>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="radio"
                    checked={qTrueFalse === true}
                    onChange={() => setQTrueFalse(true)}
                  />
                  <span>True</span>
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="radio"
                    checked={qTrueFalse === false}
                    onChange={() => setQTrueFalse(false)}
                  />
                  <span>False</span>
                </label>
              </div>
            )}

            {/* Fill in the Blanks */}
            {qType === "FILL_BLANK" && (
              <div className="space-y-3 rounded-xl border border-slate-200 p-3 bg-slate-50/50">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Blanks &amp; Accepted Answers (with % Partial Credit)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={syncBlanksFromPrompt}
                      className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700"
                    >
                      Detect [[N]] from Prompt
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setQBlanks((prev) => [
                          ...prev,
                          {
                            id: String(prev.length + 1),
                            weight: "",
                            caseSensitive: false,
                            acceptedAnswers: [{ text: "", creditPct: 100 }],
                          },
                        ])
                      }
                      className="text-xs font-semibold text-indigo-600"
                    >
                      + Add Blank
                    </button>
                  </div>
                </div>

                {qBlanks.map((blank, bIdx) => (
                  <div
                    key={`${blank.id}-${bIdx}`}
                    className="rounded-xl border border-slate-200 bg-white p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-800">
                          Blank [[{blank.id}]]
                        </span>
                        <input
                          type="number"
                          step="0.5"
                          min="0.1"
                          placeholder="Weight (equal)"
                          value={blank.weight}
                          onChange={(e) =>
                            setQBlanks((prev) =>
                              prev.map((b, i) =>
                                i === bIdx
                                  ? { ...b, weight: e.target.value }
                                  : b
                              )
                            )
                          }
                          className="w-28 rounded-lg border border-slate-300 px-2 py-1 text-[11px]"
                        />
                        <label className="inline-flex items-center gap-1 text-[11px]">
                          <input
                            type="checkbox"
                            checked={blank.caseSensitive}
                            onChange={(e) =>
                              setQBlanks((prev) =>
                                prev.map((b, i) =>
                                  i === bIdx
                                    ? { ...b, caseSensitive: e.target.checked }
                                    : b
                                )
                              )
                            }
                          />
                          <span>Case-sensitive</span>
                        </label>
                      </div>
                      {qBlanks.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setQBlanks((prev) =>
                              prev.filter((_, i) => i !== bIdx)
                            )
                          }
                          className="text-rose-500 text-[11px] font-semibold"
                        >
                          Remove Blank
                        </button>
                      )}
                    </div>

                    {blank.acceptedAnswers.map((tier, tIdx) => (
                      <div key={tIdx} className="flex items-center gap-2">
                        <input
                          type="text"
                          placeholder="Accepted answer / alias"
                          value={tier.text}
                          onChange={(e) =>
                            setQBlanks((prev) =>
                              prev.map((b, i) =>
                                i === bIdx
                                  ? {
                                      ...b,
                                      acceptedAnswers: b.acceptedAnswers.map(
                                        (t, j) =>
                                          j === tIdx
                                            ? { ...t, text: e.target.value }
                                            : t
                                      ),
                                    }
                                  : b
                              )
                            )
                          }
                          className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                        />
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={tier.creditPct}
                          onChange={(e) =>
                            setQBlanks((prev) =>
                              prev.map((b, i) =>
                                i === bIdx
                                  ? {
                                      ...b,
                                      acceptedAnswers: b.acceptedAnswers.map(
                                        (t, j) =>
                                          j === tIdx
                                            ? {
                                                ...t,
                                                creditPct: Number(
                                                  e.target.value
                                                ),
                                              }
                                            : t
                                      ),
                                    }
                                  : b
                              )
                            )
                          }
                          className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs"
                          title="Credit %"
                        />
                        <span className="text-[11px] text-slate-500">%</span>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        setQBlanks((prev) =>
                          prev.map((b, i) =>
                            i === bIdx
                              ? {
                                  ...b,
                                  acceptedAnswers: [
                                    ...b.acceptedAnswers,
                                    { text: "", creditPct: 100 },
                                  ],
                                }
                              : b
                          )
                        )
                      }
                      className="text-[11px] font-semibold text-indigo-600"
                    >
                      + Add Alias / Partial Tier
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Identification */}
            {qType === "IDENTIFICATION" && (
              <div className="space-y-3 rounded-xl border border-slate-200 p-3 bg-slate-50/50 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 font-semibold">
                    <input
                      type="radio"
                      checked={qIdMode === "SINGLE"}
                      onChange={() => setQIdMode("SINGLE")}
                    />
                    <span>Single Answer</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 font-semibold">
                    <input
                      type="radio"
                      checked={qIdMode === "MULTI_ITEM"}
                      onChange={() => setQIdMode("MULTI_ITEM")}
                    />
                    <span>Multi-Item / Enumeration (Partial Credit)</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={qIdCaseSensitive}
                      onChange={(e) => setQIdCaseSensitive(e.target.checked)}
                    />
                    <span>Case-sensitive</span>
                  </label>
                </div>

                {qIdMode === "MULTI_ITEM" && (
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-2">
                      <span className="font-semibold text-slate-700">
                        Expected Answers:
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={qIdExpectedCount}
                        onChange={(e) =>
                          setQIdExpectedCount(Number(e.target.value))
                        }
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={qIdOrderMatters}
                        onChange={(e) => setQIdOrderMatters(e.target.checked)}
                      />
                      <span>Order matters</span>
                    </label>
                  </div>
                )}

                {(qIdMode === "SINGLE" ? qIdItems.slice(0, 1) : qIdItems).map(
                  (item, itemIdx) => (
                    <div
                      key={itemIdx}
                      className="rounded-xl border border-slate-200 bg-white p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-slate-800">
                          {qIdMode === "SINGLE"
                            ? "Accepted Answers & Partial Credit Tiers"
                            : `Accepted Item #${itemIdx + 1}`}
                        </span>
                        {qIdMode === "MULTI_ITEM" && qIdItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setQIdItems((prev) =>
                                prev.filter((_, i) => i !== itemIdx)
                              )
                            }
                            className="text-rose-500 text-[11px] font-semibold"
                          >
                            Remove Item
                          </button>
                        )}
                      </div>
                      {item.acceptedAnswers.map((tier, tIdx) => (
                        <div key={tIdx} className="flex items-center gap-2">
                          <input
                            type="text"
                            placeholder="Accepted answer / alias"
                            value={tier.text}
                            onChange={(e) =>
                              setQIdItems((prev) =>
                                prev.map((it, i) =>
                                  i === itemIdx
                                    ? {
                                        ...it,
                                        acceptedAnswers: it.acceptedAnswers.map(
                                          (t, j) =>
                                            j === tIdx
                                              ? { ...t, text: e.target.value }
                                              : t
                                        ),
                                      }
                                    : it
                                )
                              )
                            }
                            className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                          />
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={tier.creditPct}
                            onChange={(e) =>
                              setQIdItems((prev) =>
                                prev.map((it, i) =>
                                  i === itemIdx
                                    ? {
                                        ...it,
                                        acceptedAnswers: it.acceptedAnswers.map(
                                          (t, j) =>
                                            j === tIdx
                                              ? {
                                                  ...t,
                                                  creditPct: Number(
                                                    e.target.value
                                                  ),
                                                }
                                              : t
                                        ),
                                      }
                                    : it
                                )
                              )
                            }
                            className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs"
                          />
                          <span className="text-[11px] text-slate-500">%</span>
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() =>
                          setQIdItems((prev) =>
                            prev.map((it, i) =>
                              i === itemIdx
                                ? {
                                    ...it,
                                    acceptedAnswers: [
                                      ...it.acceptedAnswers,
                                      { text: "", creditPct: 100 },
                                    ],
                                  }
                                : it
                            )
                          )
                        }
                        className="text-[11px] font-semibold text-indigo-600"
                      >
                        + Add Alias / Partial Tier
                      </button>
                    </div>
                  )
                )}

                {qIdMode === "MULTI_ITEM" && (
                  <button
                    type="button"
                    onClick={() =>
                      setQIdItems((prev) => [
                        ...prev,
                        { acceptedAnswers: [{ text: "", creditPct: 100 }] },
                      ])
                    }
                    className="text-xs font-semibold text-indigo-600"
                  >
                    + Add Another Accepted Item
                  </button>
                )}
              </div>
            )}

            {/* Essay */}
            {qType === "ESSAY" && (
              <div className="space-y-3 rounded-xl border border-slate-200 p-3 bg-slate-50/50 text-xs">
                <label className="block space-y-1">
                  <span className="font-semibold text-slate-700">
                    Grading Rubric / Notes (optional)
                  </span>
                  <textarea
                    rows={2}
                    value={qEssayRubric}
                    onChange={(e) => setQEssayRubric(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">
                      Min Words (optional)
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={qEssayMinWords}
                      onChange={(e) => setQEssayMinWords(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="font-semibold text-slate-700">
                      Max Words (optional)
                    </span>
                    <input
                      type="number"
                      min={1}
                      value={qEssayMaxWords}
                      onChange={(e) => setQEssayMaxWords(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingQuestion}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {savingQuestion ? "Saving..." : "Save Question"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Upload Template Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleImportUpload}
            className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Upload Filled Question Template
              </h3>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              Download the <strong>.xlsx Template</strong> first, fill your
              questions in the <code>Questions</code> tab (see{" "}
              <code>Instructions &amp; Examples</code> inside the workbook), and
              upload the same file here.
            </p>

            {importError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 space-y-1 max-h-40 overflow-y-auto">
                <p className="font-semibold">{importError}</p>
                {importErrorsList.length > 1 && (
                  <ul className="list-disc pl-4 space-y-0.5">
                    {importErrorsList.map((err, i) => (
                      <li key={i}>{err}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <input
              type="file"
              accept=".xlsx,.csv"
              onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
              className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-indigo-700"
            />

            <label className="inline-flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
              />
              <span>Replace all existing questions on this exam</span>
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={importing}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {importing ? "Importing..." : "Import Questions"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Clone Exam Modal */}
      {cloneOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleCloneExam}
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-5 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Clone Exam to Section
              </h3>
              <button
                type="button"
                onClick={() => setCloneOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {cloneError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
                {cloneError}
              </div>
            )}
            {cloneSuccess && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-700">
                {cloneSuccess}
              </div>
            )}

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-slate-700">
                Target Subject / Section
              </span>
              <select
                value={cloneSubjectId}
                onChange={(e) => setCloneSubjectId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              >
                {(subjectsData?.subjects ?? [])
                  .filter((s) => !s.isArchived)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} ({s.section}) — {s.title}
                    </option>
                  ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-slate-700">
                Target Assessment Category
              </span>
              <select
                value={cloneCategoryId}
                onChange={(e) => setCloneCategoryId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              >
                {targetAssessmentCats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.termKey})
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-slate-700">New Title</span>
              <input
                type="text"
                required
                value={cloneTitle}
                onChange={(e) => setCloneTitle(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCloneOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={cloning || !cloneCategoryId}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {cloning ? "Cloning..." : "Clone Exam"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
