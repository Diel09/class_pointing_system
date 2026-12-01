import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  generateExamQuestionTemplateBuffer,
  parseExamQuestionRows,
  parseExamQuestionsWorkbookBuffer,
} from "../excel-import";

describe("excel-import", () => {
  it("generates a valid .xlsx template and round-trips filled rows of all 5 types", async () => {
    const templateBytes = await generateExamQuestionTemplateBuffer();
    expect(templateBytes.byteLength).toBeGreaterThan(1000);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      Buffer.from(templateBytes) as unknown as Parameters<
        typeof workbook.xlsx.load
      >[0]
    );
    const sheet = workbook.getWorksheet("Questions");
    expect(sheet).toBeDefined();

    sheet!.addRow([
      "MCQ_SINGLE",
      2,
      "Capital of France?",
      "Paris | Lyon | Marseille",
      "A",
      "NO",
      "",
    ]);
    sheet!.addRow([
      "MCQ_MULTI",
      3,
      "Select prime numbers",
      "2 | 3 | 4 | 5",
      "2 | 3 | 5",
      "NO",
      "",
    ]);
    sheet!.addRow(["TRUE_FALSE", 1, "2 + 2 = 4", "", "TRUE", "NO", ""]);
    sheet!.addRow([
      "FILL_BLANK",
      2,
      "[[1]] is H2O and [[2]] is NaCl.",
      "1; 1",
      "water | aqua@50; salt | table salt",
      "NO",
      "",
    ]);
    sheet!.addRow([
      "IDENTIFICATION",
      3,
      "Name 3 noble gases",
      "MULTI_ITEM:3",
      "helium; neon; argon | ar@50",
      "NO",
      "",
    ]);
    sheet!.addRow([
      "ESSAY",
      5,
      "Explain stateless HTTP.",
      "50-250",
      "",
      "NO",
      "Mention cookies",
    ]);

    const filledBuffer = await workbook.xlsx.writeBuffer();
    const parsed = await parseExamQuestionsWorkbookBuffer(
      new Uint8Array(filledBuffer)
    );

    expect(parsed.errors).toEqual([]);
    expect(parsed.questions).toHaveLength(6);
    expect(parsed.questions[0]?.type).toBe("MCQ_SINGLE");
    expect(parsed.questions[3]?.type).toBe("FILL_BLANK");
    expect(parsed.questions[4]?.type).toBe("IDENTIFICATION");
    expect(
      (
        parsed.questions[4]?.configJson as {
          mode: string;
          expectedCount: number;
          acceptedItems: { acceptedAnswers: { text: string; creditPct: number }[] }[];
        }
      ).mode
    ).toBe("MULTI_ITEM");
    expect(
      (
        parsed.questions[4]?.configJson as {
          acceptedItems: { acceptedAnswers: { text: string; creditPct: number }[] }[];
        }
      ).acceptedItems[2]?.acceptedAnswers[1]
    ).toEqual({ text: "ar", creditPct: 50 });
  });

  it("reports clear row-level errors for invalid rows", () => {
    const res = parseExamQuestionRows([
      ["Type", "Points", "Prompt", "Options", "Correct Answer(s)"],
      ["INVALID_TYPE", "1", "Prompt", "", "A"],
      ["MCQ_SINGLE", "1", "Pick one", "OnlyOneOption", "1"],
    ]);

    expect(res.questions).toHaveLength(0);
    expect(res.errors).toHaveLength(2);
    expect(res.errors[0]).toContain("Row 2");
    expect(res.errors[1]).toContain("Row 3");
  });
});
