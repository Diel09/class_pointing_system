import { describe, expect, it } from "vitest";
import {
  computeAttemptScoreSummary,
  gradeQuestionResponse,
} from "../auto-grader";

describe("gradeQuestionResponse", () => {
  it("grades MCQ_SINGLE accurately", () => {
    const q = {
      id: "q1",
      type: "MCQ_SINGLE" as const,
      points: 2,
      configJson: {
        options: [
          { id: "a", text: "Mercury" },
          { id: "b", text: "Venus" },
        ],
        correctOptionId: "a",
      },
    };
    expect(gradeQuestionResponse(q, { optionId: "a" }).autoPoints).toBe(2);
    expect(gradeQuestionResponse(q, { optionId: "b" }).autoPoints).toBe(0);
    expect(gradeQuestionResponse(q, {}).autoPoints).toBe(0);
  });

  it("grades MCQ_MULTI with proportional partial credit and wrong-pick penalty floored at 0", () => {
    const q = {
      id: "q2",
      type: "MCQ_MULTI" as const,
      points: 4,
      configJson: {
        options: [
          { id: "a", text: "2" },
          { id: "b", text: "3" },
          { id: "c", text: "4" },
          { id: "d", text: "6" },
        ],
        correctOptionIds: ["a", "b"],
      },
    };

    // Both correct -> 4
    expect(gradeQuestionResponse(q, { optionIds: ["a", "b"] }).autoPoints).toBe(
      4
    );
    // 1 correct, 0 wrong -> 2
    expect(gradeQuestionResponse(q, { optionIds: ["a"] }).autoPoints).toBe(2);
    // 1 correct, 1 wrong -> (1-1)/2 * 4 = 0
    expect(gradeQuestionResponse(q, { optionIds: ["a", "c"] }).autoPoints).toBe(
      0
    );
    // 0 correct, 2 wrong -> floored at 0
    expect(gradeQuestionResponse(q, { optionIds: ["c", "d"] }).autoPoints).toBe(
      0
    );
  });

  it("grades TRUE_FALSE accurately", () => {
    const q = {
      id: "q3",
      type: "TRUE_FALSE" as const,
      points: 1,
      configJson: { correctValue: false },
    };
    expect(gradeQuestionResponse(q, { value: false }).autoPoints).toBe(1);
    expect(gradeQuestionResponse(q, { value: true }).autoPoints).toBe(0);
  });

  it("grades FILL_BLANK with weighted blanks, aliases, and tiered partial credit", () => {
    const q = {
      id: "q4",
      type: "FILL_BLANK" as const,
      points: 3,
      configJson: {
        templateText: "Powerhouse: [[1]]; Energy: [[2]]",
        blanks: [
          {
            id: "1",
            weight: 1,
            caseSensitive: false,
            acceptedAnswers: [
              { text: "mitochondria", creditPct: 100 },
              { text: "cell powerhouse", creditPct: 50 },
            ],
          },
          {
            id: "2",
            weight: 2,
            caseSensitive: true,
            acceptedAnswers: [{ text: "ATP", creditPct: 100 }],
          },
        ],
      },
    };

    // Blank 1 partial (50% of weight 1 = 0.5) + Blank 2 full (100% of weight 2 = 2) -> 2.5 / 3 * 3 = 2.5
    const res = gradeQuestionResponse(q, {
      blanks: { "1": "  Cell   Powerhouse ", "2": "ATP" },
    });
    expect(res.autoPoints).toBe(2.5);

    // Case-sensitive mismatch on blank 2
    const res2 = gradeQuestionResponse(q, {
      blanks: { "1": "mitochondria", "2": "atp" },
    });
    expect(res2.autoPoints).toBe(1);
  });

  it("grades IDENTIFICATION in SINGLE mode with tiered partial credit", () => {
    const q = {
      id: "q5",
      type: "IDENTIFICATION" as const,
      points: 2,
      configJson: {
        mode: "SINGLE",
        caseSensitive: false,
        acceptedItems: [
          {
            acceptedAnswers: [
              { text: "Photosynthesis", creditPct: 100 },
              { text: "Light reaction", creditPct: 50 },
            ],
          },
        ],
      },
    };

    expect(
      gradeQuestionResponse(q, { text: "photosynthesis" }).autoPoints
    ).toBe(2);
    expect(
      gradeQuestionResponse(q, { text: "light reaction" }).autoPoints
    ).toBe(1);
    expect(gradeQuestionResponse(q, { text: "respiration" }).autoPoints).toBe(
      0
    );
  });

  it("grades IDENTIFICATION in MULTI_ITEM mode order-independently and deduplicates repeated entries", () => {
    const q = {
      id: "q6",
      type: "IDENTIFICATION" as const,
      points: 3,
      configJson: {
        mode: "MULTI_ITEM",
        expectedCount: 3,
        orderMatters: false,
        caseSensitive: false,
        acceptedItems: [
          { acceptedAnswers: [{ text: "helium", creditPct: 100 }] },
          { acceptedAnswers: [{ text: "neon", creditPct: 100 }] },
          {
            acceptedAnswers: [
              { text: "argon", creditPct: 100 },
              { text: "ar", creditPct: 50 },
            ],
          },
        ],
      },
    };

    // Repeating "helium" 3 times only earns 1 out of 3
    expect(
      gradeQuestionResponse(q, { items: ["helium", "Helium", "HELIUM"] })
        .autoPoints
    ).toBe(1);

    // Out-of-order with 1 partial tier: neon (1) + helium (1) + ar (0.5) => 2.5 / 3 * 3 = 2.5
    expect(
      gradeQuestionResponse(q, { items: ["neon", "ar", "helium"] }).autoPoints
    ).toBe(2.5);
  });

  it("marks ESSAY as needing manual review and computes hybrid attempt summary", () => {
    const essay = {
      id: "q7",
      type: "ESSAY" as const,
      points: 5,
      configJson: { rubric: "Explain clearly" },
    };
    const res = gradeQuestionResponse(essay, { text: "My essay answer" });
    expect(res).toEqual({
      autoPoints: null,
      awardedPoints: null,
      needsManualReview: true,
    });

    const pendingSummary = computeAttemptScoreSummary([
      { autoPoints: 4, awardedPoints: 4, needsManualReview: false },
      res,
    ]);
    expect(pendingSummary).toEqual({
      autoScore: 4,
      manualScore: 0,
      totalScore: 4,
      hasPendingManualReview: true,
      status: "SUBMITTED",
    });

    const gradedSummary = computeAttemptScoreSummary([
      { autoPoints: 4, awardedPoints: 4, needsManualReview: false },
      { autoPoints: null, awardedPoints: 4.5, needsManualReview: false },
    ]);
    expect(gradedSummary).toEqual({
      autoScore: 4,
      manualScore: 4.5,
      totalScore: 8.5,
      hasPendingManualReview: false,
      status: "GRADED",
    });
  });
});
