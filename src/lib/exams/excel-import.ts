import ExcelJS from "exceljs";
import {
  examQuestionInputSchema,
  type AcceptedAnswerTier,
  type ExamQuestionInput,
  type ExamQuestionTypeValue,
} from "@/lib/validations/exams";

export interface ParsedExcelImportResult {
  questions: ExamQuestionInput[];
  errors: string[];
}

const VALID_TYPES: ExamQuestionTypeValue[] = [
  "MCQ_SINGLE",
  "MCQ_MULTI",
  "TRUE_FALSE",
  "FILL_BLANK",
  "IDENTIFICATION",
  "ESSAY",
];

function parseTierToken(raw: string): AcceptedAnswerTier | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^(.*)@(\d+(?:\.\d+)?)$/);
  if (match) {
    const text = match[1]!.trim();
    const creditPct = Number(match[2]);
    if (!text || !Number.isFinite(creditPct) || creditPct < 1 || creditPct > 100) {
      return null;
    }
    return { text, creditPct };
  }
  return { text: trimmed, creditPct: 100 };
}

function parseTierList(rawSegment: string): AcceptedAnswerTier[] {
  return rawSegment
    .split("|")
    .map((part) => parseTierToken(part))
    .filter((item): item is AcceptedAnswerTier => item !== null);
}

function resolveOptionIndex(
  token: string,
  options: { id: string; text: string }[]
): string | null {
  const cleaned = token.trim();
  if (!cleaned) return null;

  const exact = options.find(
    (opt) => opt.text.toLowerCase() === cleaned.toLowerCase()
  );
  if (exact) return exact.id;

  if (/^\d+$/.test(cleaned)) {
    const idx = Number.parseInt(cleaned, 10) - 1;
    if (idx >= 0 && idx < options.length) {
      return options[idx]!.id;
    }
  }

  if (/^[A-Za-z]$/.test(cleaned)) {
    const idx = cleaned.toUpperCase().charCodeAt(0) - 65;
    if (idx >= 0 && idx < options.length) {
      return options[idx]!.id;
    }
  }

  return null;
}

function parseBooleanCell(raw: string): boolean | null {
  const normalized = raw.trim().toLowerCase();
  if (["true", "t", "yes", "y", "1"].includes(normalized)) return true;
  if (["false", "f", "no", "n", "0"].includes(normalized)) return false;
  return null;
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    if ("text" in value && typeof value.text === "string") {
      return value.text;
    }
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("");
    }
    if ("result" in value && value.result !== undefined) {
      return String(value.result);
    }
  }
  return "";
}

/**
 * Generates a downloadable .xlsx question import template with data validation
 * dropdowns on Sheet 1 ("Questions") and instructions + copy-ready examples on Sheet 2.
 */
export async function generateExamQuestionTemplateBuffer(): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Pointing System Exam Builder";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Questions", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  sheet.columns = [
    { header: "Type", key: "type", width: 18 },
    { header: "Points", key: "points", width: 10 },
    { header: "Prompt", key: "prompt", width: 48 },
    { header: "Options", key: "options", width: 38 },
    { header: "Correct Answer(s)", key: "correctAnswers", width: 42 },
    { header: "Case Sensitive", key: "caseSensitive", width: 15 },
    { header: "Rubric / Notes", key: "rubric", width: 36 },
  ];

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF4338CA" },
  };
  headerRow.alignment = { vertical: "middle", horizontal: "left" };
  headerRow.height = 24;

  // Apply Excel dropdown validations to rows 2..301 so teachers can fill & re-upload the same file
  for (let rowIdx = 2; rowIdx <= 301; rowIdx += 1) {
    sheet.getCell(`A${rowIdx}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ['"MCQ_SINGLE,MCQ_MULTI,TRUE_FALSE,FILL_BLANK,IDENTIFICATION,ESSAY"'],
      showErrorMessage: true,
      errorTitle: "Invalid Question Type",
      error: "Select one of: MCQ_SINGLE, MCQ_MULTI, TRUE_FALSE, FILL_BLANK, IDENTIFICATION, ESSAY.",
    };
    sheet.getCell(`F${rowIdx}`).dataValidation = {
      type: "list",
      allowBlank: true,
      formulae: ['"NO,YES"'],
      showErrorMessage: true,
      errorTitle: "Invalid Case Sensitivity",
      error: "Select NO or YES.",
    };
  }

  const guideSheet = workbook.addWorksheet("Instructions & Examples");
  guideSheet.columns = [
    { header: "Type", key: "type", width: 18 },
    { header: "Points", key: "points", width: 10 },
    { header: "Prompt", key: "prompt", width: 48 },
    { header: "Options", key: "options", width: 38 },
    { header: "Correct Answer(s)", key: "correctAnswers", width: 42 },
    { header: "Case Sensitive", key: "caseSensitive", width: 15 },
    { header: "Rubric / Notes", key: "rubric", width: 44 },
  ];

  const guideHeader = guideSheet.getRow(1);
  guideHeader.font = { bold: true, color: { argb: "FFFFFFFF" } };
  guideHeader.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF0F172A" },
  };
  guideHeader.height = 24;

  const sampleRows = [
    [
      "MCQ_SINGLE",
      1,
      "Which planet is closest to the Sun?",
      "Mercury | Venus | Earth | Mars",
      "Mercury",
      "NO",
      "You can also put option letter (A) or number (1) in Correct Answer(s).",
    ],
    [
      "MCQ_MULTI",
      2,
      "Select all prime numbers below.",
      "2 | 3 | 4 | 5",
      "2 | 3 | 5",
      "NO",
      "Separate multiple correct options with |. Partial credit applies automatically.",
    ],
    [
      "TRUE_FALSE",
      1,
      "Water boils at 100°C at standard sea-level pressure.",
      "",
      "TRUE",
      "NO",
      "Use TRUE or FALSE in Correct Answer(s).",
    ],
    [
      "FILL_BLANK",
      2,
      "The powerhouse of the cell is [[1]], and energy currency is [[2]].",
      "1; 1",
      "mitochondria | mitochondrion | powerhouse@50; ATP | adenosine triphosphate",
      "NO",
      "Use [[1]], [[2]] in Prompt. Separate blanks with ;, aliases with |, partial % with @50. Optional weights in Options.",
    ],
    [
      "IDENTIFICATION",
      1,
      "What process do plants use to convert light into chemical energy?",
      "",
      "photosynthesis | light reaction@50",
      "NO",
      "Single answer with optional aliases (|) and partial credit (@50).",
    ],
    [
      "IDENTIFICATION",
      3,
      "List any 3 noble gases.",
      "MULTI_ITEM:3",
      "helium | He; neon | Ne; argon | Ar; krypton | Kr",
      "NO",
      "Options=MULTI_ITEM:N (or MULTI_ITEM:3:ORDERED). Separate accepted items with ;.",
    ],
    [
      "ESSAY",
      5,
      "Explain why HTTP is stateless and how cookies preserve sessions.",
      "50-300",
      "",
      "NO",
      "Options can specify min-max word count (e.g. 50-300). Rubric/Notes holds grading guide.",
    ],
  ];

  for (const row of sampleRows) {
    guideSheet.addRow(row);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

/**
 * Parses a row-oriented question sheet (from the downloadable .xlsx template or matching .csv).
 */
export function parseExamQuestionRows(
  rows: string[][]
): ParsedExcelImportResult {
  const questions: ExamQuestionInput[] = [];
  const errors: string[] = [];

  rows.forEach((rawCells, idx) => {
    const rowNumber = idx + 1;
    const cells = rawCells.map((c) => c.trim());
    if (cells.every((c) => c === "")) {
      return;
    }

    // Skip header row
    if (
      rowNumber === 1 &&
      ["type", "question_type", "question type"].includes(
        (cells[0] ?? "").toLowerCase()
      )
    ) {
      return;
    }

    const rawType = (cells[0] ?? "").toUpperCase() as ExamQuestionTypeValue;
    if (!VALID_TYPES.includes(rawType)) {
      errors.push(
        `Row ${rowNumber}: Unknown Type "${cells[0] ?? ""}". Expected one of ${VALID_TYPES.join(", ")}.`
      );
      return;
    }

    const rawPoints = cells[1] ?? "1";
    const points = rawPoints === "" ? 1 : Number(rawPoints);
    if (!Number.isFinite(points) || points < 0.25 || points > 1000) {
      errors.push(
        `Row ${rowNumber}: Points "${rawPoints}" must be a number between 0.25 and 1000.`
      );
      return;
    }

    const prompt = cells[2] ?? "";
    const optionsCell = cells[3] ?? "";
    const correctCell = cells[4] ?? "";
    const caseSensitiveCell = cells[5] ?? "";
    const rubricCell = cells[6] ?? "";

    const caseSensitive = parseBooleanCell(caseSensitiveCell) ?? false;

    let configJson: Record<string, unknown> = {};

    switch (rawType) {
      case "MCQ_SINGLE": {
        const optionTexts = optionsCell
          .split("|")
          .map((s) => s.trim())
          .filter(Boolean);
        if (optionTexts.length < 2) {
          errors.push(
            `Row ${rowNumber}: MCQ_SINGLE requires at least 2 options separated by "|" in the Options column.`
          );
          return;
        }
        const options = optionTexts.map((text, optIdx) => ({
          id: `opt_${optIdx + 1}`,
          text,
        }));
        const correctOptionId = resolveOptionIndex(correctCell, options);
        if (!correctOptionId) {
          errors.push(
            `Row ${rowNumber}: Correct Answer "${correctCell}" does not match any option text, letter (A-J), or number (1-${options.length}).`
          );
          return;
        }
        configJson = { options, correctOptionId };
        break;
      }

      case "MCQ_MULTI": {
        const optionTexts = optionsCell
          .split("|")
          .map((s) => s.trim())
          .filter(Boolean);
        if (optionTexts.length < 2) {
          errors.push(
            `Row ${rowNumber}: MCQ_MULTI requires at least 2 options separated by "|" in the Options column.`
          );
          return;
        }
        const options = optionTexts.map((text, optIdx) => ({
          id: `opt_${optIdx + 1}`,
          text,
        }));
        const tokens = correctCell
          .split("|")
          .map((s) => s.trim())
          .filter(Boolean);
        const correctOptionIds: string[] = [];
        for (const token of tokens) {
          const id = resolveOptionIndex(token, options);
          if (!id) {
            errors.push(
              `Row ${rowNumber}: Correct Answer token "${token}" does not match any option.`
            );
            return;
          }
          if (!correctOptionIds.includes(id)) {
            correctOptionIds.push(id);
          }
        }
        if (correctOptionIds.length === 0) {
          errors.push(
            `Row ${rowNumber}: MCQ_MULTI requires at least one correct option separated by "|".`
          );
          return;
        }
        configJson = { options, correctOptionIds };
        break;
      }

      case "TRUE_FALSE": {
        const boolVal = parseBooleanCell(correctCell);
        if (boolVal === null) {
          errors.push(
            `Row ${rowNumber}: TRUE_FALSE requires TRUE or FALSE in Correct Answer(s).`
          );
          return;
        }
        configJson = { correctValue: boolVal };
        break;
      }

      case "FILL_BLANK": {
        const blankSegments = correctCell
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean);
        if (blankSegments.length === 0) {
          errors.push(
            `Row ${rowNumber}: FILL_BLANK requires at least one blank answer in Correct Answer(s) (separate blanks with ";").`
          );
          return;
        }
        const weightTokens = optionsCell
          ? optionsCell.split(";").map((s) => Number(s.trim()))
          : [];
        const blanks = blankSegments.map((seg, bIdx) => {
          const tiers = parseTierList(seg);
          const weightVal = weightTokens[bIdx];
          return {
            id: String(bIdx + 1),
            ...(Number.isFinite(weightVal) && weightVal! > 0
              ? { weight: weightVal }
              : {}),
            acceptedAnswers: tiers,
            caseSensitive,
          };
        });
        if (blanks.some((b) => b.acceptedAnswers.length === 0)) {
          errors.push(
            `Row ${rowNumber}: Each FILL_BLANK segment needs valid accepted answer text (partial syntax: answer@50).`
          );
          return;
        }
        configJson = {
          templateText: prompt,
          blanks,
        };
        break;
      }

      case "IDENTIFICATION": {
        const segments = correctCell
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean);
        if (segments.length === 0) {
          errors.push(
            `Row ${rowNumber}: IDENTIFICATION requires at least one accepted answer.`
          );
          return;
        }

        const optUpper = optionsCell.toUpperCase();
        const isExplicitMulti = optUpper.startsWith("MULTI_ITEM");
        const mode =
          isExplicitMulti || segments.length > 1 ? "MULTI_ITEM" : "SINGLE";
        const orderMatters = optUpper.includes("ORDERED");
        let expectedCount: number | undefined;
        const countMatch = optUpper.match(/MULTI_ITEM:(\d+)/);
        if (countMatch) {
          expectedCount = Number.parseInt(countMatch[1]!, 10);
        }

        const acceptedItems = segments.map((seg) => ({
          acceptedAnswers: parseTierList(seg),
        }));
        if (acceptedItems.some((item) => item.acceptedAnswers.length === 0)) {
          errors.push(
            `Row ${rowNumber}: Invalid IDENTIFICATION answer format (use | for aliases and @pct for partial credit).`
          );
          return;
        }

        configJson = {
          mode,
          ...(mode === "MULTI_ITEM"
            ? {
                expectedCount: expectedCount ?? acceptedItems.length,
                orderMatters,
              }
            : {}),
          acceptedItems,
          caseSensitive,
        };
        break;
      }

      case "ESSAY": {
        let minWords: number | null = null;
        let maxWords: number | null = null;
        if (optionsCell) {
          const rangeMatch = optionsCell.match(/^(\d+)\s*-\s*(\d+)$/);
          if (rangeMatch) {
            minWords = Number.parseInt(rangeMatch[1]!, 10);
            maxWords = Number.parseInt(rangeMatch[2]!, 10);
          } else if (/^\d+$/.test(optionsCell)) {
            minWords = Number.parseInt(optionsCell, 10);
          } else {
            errors.push(
              `Row ${rowNumber}: ESSAY Options column should be blank or "min-max" words (e.g., "50-300").`
            );
            return;
          }
        }
        configJson = {
          rubric: rubricCell || null,
          minWords,
          maxWords,
        };
        break;
      }
    }

    const validated = examQuestionInputSchema.safeParse({
      type: rawType,
      prompt,
      points,
      configJson,
    });
    if (!validated.success) {
      errors.push(
        `Row ${rowNumber}: ${validated.error.issues[0]?.message ?? "Invalid question data."}`
      );
      return;
    }

    questions.push(validated.data);
  });

  if (questions.length === 0 && errors.length === 0) {
    errors.push(
      'No question rows found in the "Questions" sheet. Add rows below the header and upload again.'
    );
  }

  return { questions, errors };
}

/**
 * Loads an uploaded .xlsx file buffer using the Questions worksheet (or first sheet).
 */
export async function parseExamQuestionsWorkbookBuffer(
  buffer: ArrayBuffer | Uint8Array
): Promise<ParsedExcelImportResult> {
  const workbook = new ExcelJS.Workbook();
  const nodeBuffer = Buffer.from(
    buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  );
  await workbook.xlsx.load(nodeBuffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);

  const sheet =
    workbook.getWorksheet("Questions") ?? workbook.worksheets[0];
  if (!sheet) {
    return {
      questions: [],
      errors: ["Uploaded workbook does not contain any worksheets."],
    };
  }

  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    // Ensure row index preserves line numbers nicely
    while (rows.length < rowNumber - 1) {
      rows.push([]);
    }
    const cells: string[] = [];
    for (let col = 1; col <= 7; col += 1) {
      cells.push(cellToString(row.getCell(col).value));
    }
    rows.push(cells);
  });

  return parseExamQuestionRows(rows);
}
