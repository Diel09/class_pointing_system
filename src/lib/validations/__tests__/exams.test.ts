import { describe, expect, it } from "vitest";
import {
  sanitizeQuestionForStudent,
  upsertExamConfigSchema,
} from "../exams";

describe("exam validations & sanitization", () => {
  it("requires open and close times for SYNCHRONIZED exams", () => {
    const invalid = upsertExamConfigSchema.safeParse({
      timingMode: "SYNCHRONIZED",
      durationMinutes: 60,
    });
    expect(invalid.success).toBe(false);

    const valid = upsertExamConfigSchema.safeParse({
      timingMode: "SYNCHRONIZED",
      durationMinutes: 60,
      opensAt: "2026-12-01T08:00:00.000Z",
      closesAt: "2026-12-01T09:00:00.000Z",
    });
    expect(valid.success).toBe(true);
  });

  it("strips answer keys while keeping safe student layout metadata", () => {
    const mcq = sanitizeQuestionForStudent(
      {
        id: "q1",
        type: "MCQ_SINGLE",
        prompt: "Pick one",
        points: 1,
        sortOrder: 0,
        configJson: {
          options: [
            { id: "a", text: "Alpha" },
            { id: "b", text: "Beta" },
          ],
          correctOptionId: "b",
        },
      },
      ["b", "a"]
    );
    expect(mcq.studentConfig).toEqual({
      options: [
        { id: "b", text: "Beta" },
        { id: "a", text: "Alpha" },
      ],
    });
    expect(JSON.stringify(mcq)).not.toContain("correctOptionId");

    const idMulti = sanitizeQuestionForStudent({
      id: "q2",
      type: "IDENTIFICATION",
      prompt: "List 3 colors",
      points: 3,
      sortOrder: 1,
      configJson: {
        mode: "MULTI_ITEM",
        expectedCount: 3,
        acceptedItems: [
          { acceptedAnswers: [{ text: "red", creditPct: 100 }] },
          { acceptedAnswers: [{ text: "blue", creditPct: 100 }] },
          { acceptedAnswers: [{ text: "green", creditPct: 100 }] },
        ],
      },
    });
    expect(idMulti.studentConfig).toEqual({
      mode: "MULTI_ITEM",
      expectedCount: 3,
    });
    expect(JSON.stringify(idMulti)).not.toContain("red");
  });
});
