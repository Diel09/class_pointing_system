import { round2 } from "@/lib/grading/computeStanding";
import type {
  AcceptedAnswerTier,
  ExamQuestionTypeValue,
  FillBlankConfig,
  IdentificationConfig,
  McqMultiConfig,
  McqSingleConfig,
  TrueFalseConfig,
} from "@/lib/validations/exams";

export interface QuestionGradeResult {
  autoPoints: number | null;
  awardedPoints: number | null;
  needsManualReview: boolean;
}

export interface GradableQuestionInput {
  id: string;
  type: ExamQuestionTypeValue;
  points: number;
  configJson: unknown;
}

/**
 * Normalizes student or key text by collapsing internal whitespace and trimming.
 */
export function normalizeAnswerText(
  value: string,
  caseSensitive: boolean
): string {
  const collapsed = value.trim().replace(/\s+/g, " ");
  return caseSensitive ? collapsed : collapsed.toLowerCase();
}

function getBestTierCreditPct(
  studentRaw: string,
  acceptedAnswers: AcceptedAnswerTier[],
  caseSensitive: boolean
): number {
  const normalized = normalizeAnswerText(studentRaw, caseSensitive);
  if (!normalized) return 0;

  let best = 0;
  for (const tier of acceptedAnswers) {
    if (normalizeAnswerText(tier.text, caseSensitive) === normalized) {
      best = Math.max(best, tier.creditPct ?? 100);
    }
  }
  return best;
}

/**
 * Exact maximum-weight bipartite matching (Bellman-Ford/SPFA min-cost max-flow style
 * or Hungarian via shortest augmenting path) for small N <= 20 identification slots.
 */
function maxWeightMatchingSum(weights: number[][]): number {
  const rows = weights.length;
  const cols = rows > 0 ? weights[0]!.length : 0;
  if (rows === 0 || cols === 0) return 0;

  // Pad to square matrix of size n = max(rows, cols) with 0 weights
  const n = Math.max(rows, cols);
  const a: number[][] = Array.from({ length: n + 1 }, () =>
    Array<number>(n + 1).fill(0)
  );
  for (let i = 0; i < rows; i += 1) {
    for (let j = 0; j < cols; j += 1) {
      // Negate for min-cost assignment
      a[i + 1]![j + 1] = -(weights[i]![j] ?? 0);
    }
  }

  const u = Array<number>(n + 1).fill(0);
  const v = Array<number>(n + 1).fill(0);
  const p = Array<number>(n + 1).fill(0);
  const way = Array<number>(n + 1).fill(0);

  for (let i = 1; i <= n; i += 1) {
    p[0] = i;
    let j0 = 0;
    const minv = Array<number>(n + 1).fill(Number.POSITIVE_INFINITY);
    const used = Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0]!;
      let delta = Number.POSITIVE_INFINITY;
      let j1 = 0;
      for (let j = 1; j <= n; j += 1) {
        if (!used[j]) {
          const cur = a[i0]![j]! - u[i0]! - v[j]!;
          if (cur < minv[j]!) {
            minv[j] = cur;
            way[j] = j0;
          }
          if (minv[j]! < delta) {
            delta = minv[j]!;
            j1 = j;
          }
        }
      }
      for (let j = 0; j <= n; j += 1) {
        if (used[j]) {
          u[p[j]!]! += delta;
          v[j]! -= delta;
        } else {
          minv[j]! -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }

  // Max weight = v[0] (since we negated weights, -cost = v[0])
  return Math.max(0, v[0]!);
}

/**
 * Deterministically grades a single exam question response.
 */
export function gradeQuestionResponse(
  question: GradableQuestionInput,
  answerPayload: unknown
): QuestionGradeResult {
  const maxPoints = Number(question.points);
  if (!Number.isFinite(maxPoints) || maxPoints <= 0) {
    return {
      autoPoints: question.type === "ESSAY" ? null : 0,
      awardedPoints: question.type === "ESSAY" ? null : 0,
      needsManualReview: question.type === "ESSAY",
    };
  }

  if (question.type === "ESSAY") {
    return {
      autoPoints: null,
      awardedPoints: null,
      needsManualReview: true,
    };
  }

  const config = (question.configJson ?? {}) as Record<string, unknown>;

  switch (question.type) {
    case "MCQ_SINGLE": {
      const typed = config as unknown as McqSingleConfig;
      const selected =
        typeof answerPayload === "string"
          ? answerPayload
          : typeof (answerPayload as { optionId?: unknown } | null)?.optionId ===
              "string"
            ? (answerPayload as { optionId: string }).optionId
            : null;
      const earned =
        selected && selected === typed.correctOptionId ? round2(maxPoints) : 0;
      return {
        autoPoints: earned,
        awardedPoints: earned,
        needsManualReview: false,
      };
    }

    case "MCQ_MULTI": {
      const typed = config as unknown as McqMultiConfig;
      const validIds = new Set((typed.options ?? []).map((o) => o.id));
      const correctIds = new Set(typed.correctOptionIds ?? []);
      const rawSelected = Array.isArray(
        (answerPayload as { optionIds?: unknown } | null)?.optionIds
      )
        ? ((answerPayload as { optionIds: unknown[] }).optionIds.filter(
            (id): id is string => typeof id === "string" && validIds.has(id)
          ))
        : [];
      const uniqueSelected = new Set(rawSelected);

      if (correctIds.size === 0 || uniqueSelected.size === 0) {
        return { autoPoints: 0, awardedPoints: 0, needsManualReview: false };
      }

      let correctPicked = 0;
      let wrongPicked = 0;
      for (const id of uniqueSelected) {
        if (correctIds.has(id)) correctPicked += 1;
        else wrongPicked += 1;
      }

      const ratio = Math.max(
        0,
        Math.min(1, (correctPicked - wrongPicked) / correctIds.size)
      );
      const earned = round2(ratio * maxPoints);
      return {
        autoPoints: earned,
        awardedPoints: earned,
        needsManualReview: false,
      };
    }

    case "TRUE_FALSE": {
      const typed = config as unknown as TrueFalseConfig;
      const selected =
        typeof answerPayload === "boolean"
          ? answerPayload
          : typeof (answerPayload as { value?: unknown } | null)?.value ===
              "boolean"
            ? (answerPayload as { value: boolean }).value
            : null;
      const earned =
        selected !== null && selected === typed.correctValue
          ? round2(maxPoints)
          : 0;
      return {
        autoPoints: earned,
        awardedPoints: earned,
        needsManualReview: false,
      };
    }

    case "FILL_BLANK": {
      const typed = config as unknown as FillBlankConfig;
      const blanks = typed.blanks ?? [];
      if (blanks.length === 0) {
        return { autoPoints: 0, awardedPoints: 0, needsManualReview: false };
      }

      const rawMap =
        answerPayload &&
        typeof answerPayload === "object" &&
        (answerPayload as { blanks?: unknown }).blanks &&
        typeof (answerPayload as { blanks: unknown }).blanks === "object"
          ? ((answerPayload as { blanks: Record<string, unknown> }).blanks)
          : {};

      const totalWeight = blanks.reduce(
        (acc, b) => acc + (typeof b.weight === "number" && b.weight > 0 ? b.weight : 1),
        0
      );

      let earnedWeight = 0;
      for (const blank of blanks) {
        const w =
          typeof blank.weight === "number" && blank.weight > 0 ? blank.weight : 1;
        const studentText =
          typeof rawMap[blank.id] === "string" ? (rawMap[blank.id] as string) : "";
        const bestPct = getBestTierCreditPct(
          studentText,
          blank.acceptedAnswers ?? [],
          Boolean(blank.caseSensitive)
        );
        earnedWeight += (bestPct / 100) * w;
      }

      const earned = round2(
        Math.min(maxPoints, Math.max(0, (earnedWeight / totalWeight) * maxPoints))
      );
      return {
        autoPoints: earned,
        awardedPoints: earned,
        needsManualReview: false,
      };
    }

    case "IDENTIFICATION": {
      const typed = config as unknown as IdentificationConfig;
      const caseSensitive = Boolean(typed.caseSensitive);
      const items = typed.acceptedItems ?? [];
      if (items.length === 0) {
        return { autoPoints: 0, awardedPoints: 0, needsManualReview: false };
      }

      const mode = typed.mode === "MULTI_ITEM" ? "MULTI_ITEM" : "SINGLE";

      if (mode === "SINGLE") {
        const rawText =
          typeof answerPayload === "string"
            ? answerPayload
            : typeof (answerPayload as { text?: unknown } | null)?.text === "string"
              ? (answerPayload as { text: string }).text
              : Array.isArray((answerPayload as { items?: unknown } | null)?.items)
                ? String((answerPayload as { items: unknown[] }).items[0] ?? "")
                : "";
        const bestPct = getBestTierCreditPct(
          rawText,
          items[0]?.acceptedAnswers ?? [],
          caseSensitive
        );
        const earned = round2((bestPct / 100) * maxPoints);
        return {
          autoPoints: earned,
          awardedPoints: earned,
          needsManualReview: false,
        };
      }

      const expectedCount = Math.max(
        1,
        Math.min(items.length, typed.expectedCount ?? items.length)
      );

      const rawItems = Array.isArray(
        (answerPayload as { items?: unknown } | null)?.items
      )
        ? ((answerPayload as { items: unknown[] }).items.map((v) =>
            typeof v === "string" ? v : ""
          ))
        : typeof (answerPayload as { text?: unknown } | null)?.text === "string"
          ? [(answerPayload as { text: string }).text]
          : [];

      if (typed.orderMatters) {
        let totalRatio = 0;
        for (let i = 0; i < expectedCount; i += 1) {
          const studentEntry = rawItems[i] ?? "";
          const bestPct = getBestTierCreditPct(
            studentEntry,
            items[i]?.acceptedAnswers ?? [],
            caseSensitive
          );
          totalRatio += bestPct / 100;
        }
        const earned = round2(
          Math.min(maxPoints, (totalRatio / expectedCount) * maxPoints)
        );
        return {
          autoPoints: earned,
          awardedPoints: earned,
          needsManualReview: false,
        };
      }

      // Order-independent: deduplicate normalized student entries and cap at expectedCount
      const seenNormalized = new Set<string>();
      const uniqueEntries: string[] = [];
      for (const entry of rawItems.slice(0, expectedCount)) {
        const norm = normalizeAnswerText(entry, caseSensitive);
        if (!norm || seenNormalized.has(norm)) continue;
        seenNormalized.add(norm);
        uniqueEntries.push(entry);
      }

      if (uniqueEntries.length === 0) {
        return { autoPoints: 0, awardedPoints: 0, needsManualReview: false };
      }

      const matrix: number[][] = uniqueEntries.map((entry) =>
        items.map(
          (slot) =>
            getBestTierCreditPct(entry, slot.acceptedAnswers ?? [], caseSensitive) /
            100
        )
      );
      const matchedCreditSum = maxWeightMatchingSum(matrix);
      const earned = round2(
        Math.min(maxPoints, (matchedCreditSum / expectedCount) * maxPoints)
      );
      return {
        autoPoints: earned,
        awardedPoints: earned,
        needsManualReview: false,
      };
    }

    default:
      return { autoPoints: 0, awardedPoints: 0, needsManualReview: false };
  }
}

export interface AttemptSummaryInputResponse {
  autoPoints: number | null;
  awardedPoints: number | null;
  needsManualReview: boolean;
}

export interface AttemptScoreSummary {
  autoScore: number;
  manualScore: number;
  totalScore: number;
  hasPendingManualReview: boolean;
  status: "SUBMITTED" | "GRADED";
}

/**
 * Aggregates question responses into attempt auto/manual/total scores and status.
 */
export function computeAttemptScoreSummary(
  responses: AttemptSummaryInputResponse[]
): AttemptScoreSummary {
  let autoScore = 0;
  let manualScore = 0;
  let totalScore = 0;
  let hasPendingManualReview = false;

  for (const r of responses) {
    if (r.needsManualReview) {
      hasPendingManualReview = true;
    }
    if (r.autoPoints !== null && r.autoPoints !== undefined) {
      autoScore += r.autoPoints;
    } else if (r.awardedPoints !== null && r.awardedPoints !== undefined) {
      manualScore += r.awardedPoints;
    }

    if (r.awardedPoints !== null && r.awardedPoints !== undefined) {
      totalScore += r.awardedPoints;
    } else if (r.autoPoints !== null && r.autoPoints !== undefined) {
      totalScore += r.autoPoints;
    }
  }

  return {
    autoScore: round2(autoScore),
    manualScore: round2(manualScore),
    totalScore: round2(totalScore),
    hasPendingManualReview,
    status: hasPendingManualReview ? "SUBMITTED" : "GRADED",
  };
}
