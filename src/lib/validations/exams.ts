import { z } from "zod";

export const EXAM_TIMING_MODES = ["SYNCHRONIZED", "FLEXIBLE_WINDOW"] as const;
export const EXAM_UNLOCK_MODES = ["NONE", "PIN"] as const;
export const EXAM_LAYOUT_MODES = ["ALL_AT_ONCE", "ONE_BY_ONE"] as const;
export const EXAM_SCORE_POLICIES = ["HIGHEST", "LATEST"] as const;
export const EXAM_QUESTION_TYPES = [
  "MCQ_SINGLE",
  "MCQ_MULTI",
  "TRUE_FALSE",
  "FILL_BLANK",
  "IDENTIFICATION",
  "ESSAY",
] as const;

export type ExamQuestionTypeValue = (typeof EXAM_QUESTION_TYPES)[number];

export const acceptedAnswerTierSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Accepted answer text cannot be empty.")
    .max(200, "Accepted answer must be 200 characters or fewer."),
  creditPct: z
    .number()
    .min(1, "Partial credit percentage must be at least 1%.")
    .max(100, "Partial credit percentage cannot exceed 100%.")
    .default(100),
});

export type AcceptedAnswerTier = z.infer<typeof acceptedAnswerTierSchema>;

export const examOptionSchema = z.object({
  id: z.string().trim().min(1, "Option ID is required.").max(40),
  text: z
    .string()
    .trim()
    .min(1, "Option text cannot be empty.")
    .max(1000, "Option text must be 1,000 characters or fewer."),
});

export type ExamOption = z.infer<typeof examOptionSchema>;

export const mcqSingleConfigSchema = z
  .object({
    options: z
      .array(examOptionSchema)
      .min(2, "Multiple choice questions require at least 2 options.")
      .max(10, "Maximum of 10 options per question."),
    correctOptionId: z.string().trim().min(1, "Select the correct option."),
  })
  .superRefine((val, ctx) => {
    const ids = new Set(val.options.map((o) => o.id));
    if (ids.size !== val.options.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: "Option IDs must be unique.",
      });
    }
    if (!ids.has(val.correctOptionId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["correctOptionId"],
        message: "Correct option must match one of the provided options.",
      });
    }
  });

export const mcqMultiConfigSchema = z
  .object({
    options: z
      .array(examOptionSchema)
      .min(2, "Multi-select questions require at least 2 options.")
      .max(10, "Maximum of 10 options per question."),
    correctOptionIds: z
      .array(z.string().trim().min(1))
      .min(1, "Select at least one correct option."),
  })
  .superRefine((val, ctx) => {
    const ids = new Set(val.options.map((o) => o.id));
    if (ids.size !== val.options.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message: "Option IDs must be unique.",
      });
    }
    const seenCorrect = new Set<string>();
    for (const cid of val.correctOptionIds) {
      if (!ids.has(cid)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["correctOptionIds"],
          message: "All correct option IDs must exist in options.",
        });
        return;
      }
      if (seenCorrect.has(cid)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["correctOptionIds"],
          message: "Correct option IDs must be unique.",
        });
        return;
      }
      seenCorrect.add(cid);
    }
  });

export const trueFalseConfigSchema = z.object({
  correctValue: z.boolean(),
});

export const fillBlankItemSchema = z.object({
  id: z.string().trim().min(1, "Blank ID is required.").max(40),
  weight: z.number().positive("Blank weight must be positive.").max(100).optional(),
  acceptedAnswers: z
    .array(acceptedAnswerTierSchema)
    .min(1, "Each blank requires at least one accepted answer.")
    .max(25, "Maximum of 25 accepted answers per blank."),
  caseSensitive: z.boolean().default(false),
});

export const fillBlankConfigSchema = z
  .object({
    templateText: z
      .string()
      .trim()
      .min(1, "Fill-in-the-blank template text is required.")
      .max(5000, "Template text must be 5,000 characters or fewer."),
    blanks: z
      .array(fillBlankItemSchema)
      .min(1, "Add at least one blank.")
      .max(30, "Maximum of 30 blanks per question."),
  })
  .superRefine((val, ctx) => {
    const ids = new Set<string>();
    for (const blank of val.blanks) {
      if (ids.has(blank.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["blanks"],
          message: `Duplicate blank ID "${blank.id}".`,
        });
        return;
      }
      ids.add(blank.id);
    }
  });

export const identificationAcceptedItemSchema = z.object({
  acceptedAnswers: z
    .array(acceptedAnswerTierSchema)
    .min(1, "Each accepted item needs at least one accepted answer.")
    .max(25, "Maximum of 25 aliases per item."),
});

export const identificationConfigSchema = z
  .object({
    mode: z.enum(["SINGLE", "MULTI_ITEM"]).default("SINGLE"),
    expectedCount: z.number().int().min(1).max(20).optional(),
    orderMatters: z.boolean().default(false),
    acceptedItems: z
      .array(identificationAcceptedItemSchema)
      .min(1, "Add at least one accepted answer item.")
      .max(20, "Maximum of 20 items per identification question."),
    caseSensitive: z.boolean().default(false),
  })
  .superRefine((val, ctx) => {
    if (val.mode === "SINGLE" && val.acceptedItems.length !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["acceptedItems"],
        message: "Single-answer identification must have exactly 1 answer slot.",
      });
    }
    if (val.mode === "MULTI_ITEM") {
      const expected = val.expectedCount ?? val.acceptedItems.length;
      if (expected < 1 || expected > val.acceptedItems.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["expectedCount"],
          message:
            "Expected answer count must be between 1 and the number of accepted items.",
        });
      }
    }
  });

export const essayConfigSchema = z
  .object({
    rubric: z.string().trim().max(2000).optional().nullable(),
    minWords: z.number().int().min(0).max(5000).optional().nullable(),
    maxWords: z.number().int().min(1).max(10000).optional().nullable(),
  })
  .superRefine((val, ctx) => {
    if (
      val.minWords !== null &&
      val.minWords !== undefined &&
      val.maxWords !== null &&
      val.maxWords !== undefined &&
      val.minWords > val.maxWords
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["minWords"],
        message: "Minimum words cannot exceed maximum words.",
      });
    }
  });

export type McqSingleConfig = z.infer<typeof mcqSingleConfigSchema>;
export type McqMultiConfig = z.infer<typeof mcqMultiConfigSchema>;
export type TrueFalseConfig = z.infer<typeof trueFalseConfigSchema>;
export type FillBlankConfig = z.infer<typeof fillBlankConfigSchema>;
export type IdentificationConfig = z.infer<typeof identificationConfigSchema>;
export type EssayConfig = z.infer<typeof essayConfigSchema>;

export type ParsedQuestionConfig =
  | { type: "MCQ_SINGLE"; config: McqSingleConfig }
  | { type: "MCQ_MULTI"; config: McqMultiConfig }
  | { type: "TRUE_FALSE"; config: TrueFalseConfig }
  | { type: "FILL_BLANK"; config: FillBlankConfig }
  | { type: "IDENTIFICATION"; config: IdentificationConfig }
  | { type: "ESSAY"; config: EssayConfig };

/**
 * Validates and normalizes `configJson` for a specific `ExamQuestionType`.
 */
export function parseQuestionConfigByType(
  type: ExamQuestionTypeValue,
  rawConfig: unknown
):
  | { ok: true; data: ParsedQuestionConfig["config"] }
  | { ok: false; message: string } {
  const schemaMap: Record<ExamQuestionTypeValue, z.ZodTypeAny> = {
    MCQ_SINGLE: mcqSingleConfigSchema,
    MCQ_MULTI: mcqMultiConfigSchema,
    TRUE_FALSE: trueFalseConfigSchema,
    FILL_BLANK: fillBlankConfigSchema,
    IDENTIFICATION: identificationConfigSchema,
    ESSAY: essayConfigSchema,
  };
  const parsed = schemaMap[type].safeParse(rawConfig);
  if (!parsed.success) {
    return {
      ok: false,
      message:
        parsed.error.issues[0]?.message ?? "Invalid question configuration.",
    };
  }
  return { ok: true, data: parsed.data as ParsedQuestionConfig["config"] };
}

export const examQuestionInputSchema = z
  .object({
    type: z.enum(EXAM_QUESTION_TYPES),
    prompt: z
      .string()
      .trim()
      .min(1, "Question prompt is required.")
      .max(10000, "Question prompt must be 10,000 characters or fewer."),
    points: z
      .number()
      .min(0.25, "Points must be at least 0.25.")
      .max(1000, "Points cannot exceed 1000.")
      .default(1),
    configJson: z.unknown(),
  })
  .superRefine((val, ctx) => {
    const res = parseQuestionConfigByType(val.type, val.configJson);
    if (!res.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["configJson"],
        message: res.message,
      });
    }
  });

export type ExamQuestionInput = z.infer<typeof examQuestionInputSchema>;

export const updateExamQuestionInputSchema = z.object({
  type: z.enum(EXAM_QUESTION_TYPES).optional(),
  prompt: z.string().trim().min(1).max(10000).optional(),
  points: z.number().min(0.25).max(1000).optional(),
  configJson: z.unknown().optional(),
});

export const reorderExamQuestionsSchema = z.object({
  questionIds: z
    .array(z.string().uuid("Invalid question ID."))
    .min(1, "Provide at least one question ID.")
    .max(500, "Maximum of 500 questions."),
});

const optionalIsoDatetimeSchema = z
  .string()
  .datetime({ offset: true, message: "Invalid ISO datetime." })
  .or(z.string().datetime({ message: "Invalid ISO datetime." }))
  .nullable()
  .optional();

export const upsertExamConfigSchema = z
  .object({
    isPublished: z.boolean().optional(),
    timingMode: z.enum(EXAM_TIMING_MODES).default("FLEXIBLE_WINDOW"),
    durationMinutes: z
      .number()
      .int("Duration must be a whole number of minutes.")
      .min(1, "Duration must be at least 1 minute.")
      .max(480, "Duration cannot exceed 480 minutes (8 hours)."),
    opensAt: optionalIsoDatetimeSchema,
    closesAt: optionalIsoDatetimeSchema,
    maxAttempts: z
      .number()
      .int("Max attempts must be a whole integer.")
      .min(1, "Max attempts must be at least 1.")
      .max(10, "Max attempts cannot exceed 10.")
      .default(1),
    scorePolicy: z.enum(EXAM_SCORE_POLICIES).default("HIGHEST"),
    layoutMode: z.enum(EXAM_LAYOUT_MODES).default("ALL_AT_ONCE"),
    shuffleQuestions: z.boolean().default(true),
    shuffleOptions: z.boolean().default(true),
    unlockMode: z.enum(EXAM_UNLOCK_MODES).default("NONE"),
    unlockPin: z
      .string()
      .trim()
      .regex(
        /^[A-Za-z0-9]{4,12}$/,
        "Exam PIN must be 4 to 12 letters or digits."
      )
      .nullable()
      .optional(),
  })
  .superRefine((val, ctx) => {
    if (val.opensAt && val.closesAt) {
      if (new Date(val.closesAt).getTime() <= new Date(val.opensAt).getTime()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["closesAt"],
          message: "Close time must be after open time.",
        });
      }
    }
    if (val.timingMode === "SYNCHRONIZED" && (!val.opensAt || !val.closesAt)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["opensAt"],
        message:
          "Synchronized exams require both an open time and a close time.",
      });
    }
  });

export const startExamSchema = z.object({
  pin: z.string().trim().max(24).optional(),
});

export const INTEGRITY_EVENT_TYPES = [
  "TAB_HIDDEN",
  "TAB_VISIBLE",
  "WINDOW_BLUR",
  "WINDOW_FOCUS",
  "WINDOW_RESIZE",
  "COPY",
  "CUT",
  "PASTE",
  "CONCURRENT_TAB",
  "QUESTION_VIEW",
  "ANSWER_CHANGE",
] as const;

export const integrityEventSchema = z.object({
  type: z.enum(INTEGRITY_EVENT_TYPES),
  at: z.string().min(1).max(64),
  questionId: z.string().uuid().optional(),
  awaySeconds: z.number().min(0).max(86400).optional(),
  pastedLength: z.number().int().min(0).max(200000).optional(),
  detail: z.string().trim().max(240).optional(),
});

export type IntegrityEvent = z.infer<typeof integrityEventSchema>;

export const syncAttemptSchema = z.object({
  attemptToken: z.string().min(16, "Invalid attempt token.").max(128),
  answers: z.record(z.string(), z.unknown()).default({}),
  events: z.array(integrityEventSchema).max(100).default([]),
});

export const submitAttemptSchema = z.object({
  attemptToken: z.string().min(16, "Invalid attempt token.").max(128),
  answers: z.record(z.string(), z.unknown()).optional(),
  events: z.array(integrityEventSchema).max(100).default([]),
});

export const manualGradeResponsesSchema = z.object({
  updates: z
    .array(
      z.object({
        responseId: z.string().uuid("Invalid response ID."),
        awardedPoints: z
          .number()
          .min(0, "Awarded points cannot be negative.")
          .max(1000, "Awarded points too large."),
        teacherFeedback: z
          .string()
          .trim()
          .max(1000, "Feedback must be 1,000 characters or fewer.")
          .nullable()
          .optional(),
      })
    )
    .min(1, "Provide at least one grading update.")
    .max(500, "Maximum of 500 updates per request."),
});

export const releaseExamResultsSchema = z.object({
  releaseResults: z.boolean().optional(),
  answerKeyReleased: z.boolean().optional(),
});

export const attemptControlSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("EXTEND_TIME"),
    extraMinutes: z
      .number()
      .int("Extra minutes must be a whole number.")
      .min(1, "Add at least 1 minute.")
      .max(180, "Cannot extend more than 180 minutes at once."),
  }),
  z.object({
    action: z.literal("REOPEN"),
    extraMinutes: z.number().int().min(1).max(180).default(15),
  }),
  z.object({
    action: z.literal("FORCE_SUBMIT"),
  }),
]);

export interface SanitizedStudentQuestion {
  id: string;
  type: ExamQuestionTypeValue;
  prompt: string;
  points: number;
  sortOrder: number;
  studentConfig: Record<string, unknown>;
}

/**
 * Strips all answer keys and correct flags before sending exam questions to students.
 */
export function sanitizeQuestionForStudent(
  question: {
    id: string;
    type: ExamQuestionTypeValue;
    prompt: string;
    points: unknown;
    sortOrder: number;
    configJson: unknown;
  },
  optionOrder?: string[]
): SanitizedStudentQuestion {
  const raw = (question.configJson ?? {}) as Record<string, unknown>;
  const points = Number(question.points);

  let studentConfig: Record<string, unknown> = {};

  switch (question.type) {
    case "MCQ_SINGLE":
    case "MCQ_MULTI": {
      const rawOptions = Array.isArray(raw.options)
        ? (raw.options as ExamOption[])
        : [];
      let ordered = rawOptions.map((o) => ({ id: o.id, text: o.text }));
      if (optionOrder && optionOrder.length > 0) {
        const byId = new Map(ordered.map((o) => [o.id, o]));
        const reordered: ExamOption[] = [];
        for (const id of optionOrder) {
          const opt = byId.get(id);
          if (opt) {
            reordered.push(opt);
            byId.delete(id);
          }
        }
        for (const leftover of byId.values()) {
          reordered.push(leftover);
        }
        ordered = reordered;
      }
      studentConfig = { options: ordered };
      break;
    }
    case "TRUE_FALSE": {
      studentConfig = {};
      break;
    }
    case "FILL_BLANK": {
      const blanks = Array.isArray(raw.blanks)
        ? (raw.blanks as { id: string }[])
        : [];
      studentConfig = {
        templateText:
          typeof raw.templateText === "string" ? raw.templateText : "",
        blanks: blanks.map((b) => ({ id: b.id })),
      };
      break;
    }
    case "IDENTIFICATION": {
      const mode = raw.mode === "MULTI_ITEM" ? "MULTI_ITEM" : "SINGLE";
      const items = Array.isArray(raw.acceptedItems) ? raw.acceptedItems : [];
      const expectedCount =
        mode === "MULTI_ITEM"
          ? typeof raw.expectedCount === "number"
            ? raw.expectedCount
            : Math.max(1, items.length)
          : 1;
      studentConfig = {
        mode,
        expectedCount,
      };
      break;
    }
    case "ESSAY": {
      studentConfig = {
        rubric: typeof raw.rubric === "string" ? raw.rubric : null,
        minWords: typeof raw.minWords === "number" ? raw.minWords : null,
        maxWords: typeof raw.maxWords === "number" ? raw.maxWords : null,
      };
      break;
    }
  }

  return {
    id: question.id,
    type: question.type,
    prompt: question.prompt,
    points,
    sortOrder: question.sortOrder,
    studentConfig,
  };
}
