import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { jsonError, requireTeacherAssessmentOwner } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { syncAssessmentMaxScore } from "@/lib/exams/attempt-service";
import {
  generateExamQuestionTemplateBuffer,
  parseExamQuestionRows,
  parseExamQuestionsWorkbookBuffer,
} from "@/lib/exams/excel-import";

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB

function parseCsvLines(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i]!;
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && next === "\n") {
        i += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  const bytes = await generateExamQuestionTemplateBuffer();
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition":
        'attachment; filename="exam-questions-template.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owner = await requireTeacherAssessmentOwner(id);
  if (!owner.ok) return owner.response;

  if (owner.data.subject.isArchived) {
    return jsonError(
      "Cannot import questions into an archived subject.",
      400,
      "ERR_SUBJECT_ARCHIVED"
    );
  }

  const exam = await db.examConfig.findUnique({
    where: { assessmentId: id },
    include: { _count: { select: { questions: true, attempts: true } } },
  });
  if (!exam) {
    return jsonError(
      "Enable Examination Mode on this assessment first.",
      404,
      "ERR_EXAM_NOT_FOUND"
    );
  }
  if (exam._count.attempts > 0) {
    return jsonError(
      "Cannot bulk-import questions after students have started attempts.",
      409,
      "ERR_EXAM_LOCKED"
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonError("Expected multipart/form-data upload.", 400, "ERR_VALIDATION");
  }

  const file = formData.get("file");
  const replaceExisting = formData.get("replaceExisting") === "true";

  if (!(file instanceof File)) {
    return jsonError("Upload a valid .xlsx or .csv file.", 400, "ERR_VALIDATION");
  }
  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
    return jsonError(
      "Uploaded file must be between 1 byte and 2 MB.",
      400,
      "ERR_FILE_SIZE"
    );
  }

  const fileName = file.name.toLowerCase();
  let parsedResult;
  try {
    if (fileName.endsWith(".csv")) {
      const text = await file.text();
      parsedResult = parseExamQuestionRows(parseCsvLines(text));
    } else if (fileName.endsWith(".xlsx")) {
      const buffer = await file.arrayBuffer();
      parsedResult = await parseExamQuestionsWorkbookBuffer(buffer);
    } else {
      return jsonError(
        "Unsupported file format. Please upload the .xlsx template or a .csv file.",
        400,
        "ERR_FILE_TYPE"
      );
    }
  } catch {
    return jsonError(
      "Unable to read uploaded spreadsheet. Make sure it is a valid .xlsx or .csv file.",
      400,
      "ERR_PARSE_FAILED"
    );
  }

  if (parsedResult.errors.length > 0) {
    return NextResponse.json(
      {
        error: parsedResult.errors[0] ?? "Import validation failed.",
        errors: parsedResult.errors.slice(0, 25),
        code: "ERR_IMPORT_VALIDATION",
      },
      { status: 400 }
    );
  }

  const startSortOrder = replaceExisting ? 0 : exam._count.questions;

  const { importedCount, maxScore } = await db.$transaction(async (tx) => {
    if (replaceExisting) {
      await tx.examQuestion.deleteMany({ where: { examId: exam.id } });
    }

    await tx.examQuestion.createMany({
      data: parsedResult.questions.map((q, index) => ({
        examId: exam.id,
        type: q.type,
        prompt: q.prompt,
        points: q.points,
        sortOrder: startSortOrder + index,
        configJson: q.configJson as Prisma.InputJsonValue,
      })),
    });

    const nextMax = await syncAssessmentMaxScore(tx, id, exam.id);
    return { importedCount: parsedResult.questions.length, maxScore: nextMax };
  });

  return NextResponse.json(
    {
      importedCount,
      maxScore,
    },
    { status: 201 }
  );
}
