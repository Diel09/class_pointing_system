import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { jsonError, requireStudentAssessmentMember } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import {
  computeDeviceHash,
  getVerifiedDeviceFromCookie,
} from "@/lib/device/token";
import { getServerEnv } from "@/lib/env";
import {
  appendIntegrityEvents,
  EXAM_GRACE_WINDOW_MS,
} from "@/lib/exams/attempt-service";
import { syncAttemptSchema } from "@/lib/validations/exams";

const uuidSchema = z.string().uuid();

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; attemptId: string }> }
) {
  const { id, attemptId } = await context.params;
  const member = await requireStudentAssessmentMember(id);
  if (!member.ok) return member.response;

  if (!uuidSchema.safeParse(attemptId).success) {
    return jsonError("Attempt not found.", 404, "ERR_NOT_FOUND");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = syncAttemptSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid sync payload.",
      400,
      "ERR_VALIDATION"
    );
  }

  const attempt = await db.examAttempt.findUnique({
    where: { id: attemptId },
    include: { exam: { select: { assessmentId: true } } },
  });

  if (
    !attempt ||
    attempt.exam.assessmentId !== id ||
    attempt.enrollmentId !== member.data.enrollment.id
  ) {
    return jsonError("Attempt not found.", 404, "ERR_NOT_FOUND");
  }

  if (attempt.attemptToken !== parsed.data.attemptToken) {
    return jsonError("Invalid attempt token.", 403, "ERR_INVALID_TOKEN");
  }

  if (attempt.status !== "IN_PROGRESS") {
    return jsonError(
      "This attempt has already been submitted.",
      409,
      "ERR_ATTEMPT_SUBMITTED"
    );
  }

  const now = new Date();
  if (now.getTime() > attempt.expiresAt.getTime() + EXAM_GRACE_WINDOW_MS) {
    return jsonError(
      "Exam time and sync grace period have expired.",
      409,
      "ERR_EXAM_EXPIRED"
    );
  }

  const existingAnswers =
    attempt.draftAnswersJson &&
    typeof attempt.draftAnswersJson === "object" &&
    !Array.isArray(attempt.draftAnswersJson)
      ? (attempt.draftAnswersJson as Record<string, unknown>)
      : {};

  const mergedAnswers = {
    ...existingAnswers,
    ...parsed.data.answers,
  };

  const mergedIntegrity = appendIntegrityEvents(
    attempt.integrityEventsJson,
    parsed.data.events
  );

  const ipAddress = getClientIp(request);
  const deviceCookie = await getVerifiedDeviceFromCookie();
  const env = getServerEnv();
  const deviceHash = deviceCookie
    ? computeDeviceHash(deviceCookie.deviceId, env.DEVICE_PEPPER)
    : null;

  const ipChanged =
    Boolean(attempt.startIp && ipAddress && ipAddress !== attempt.lastIp);
  const deviceChanged = Boolean(
    attempt.startDeviceHash &&
      deviceHash &&
      deviceHash !== attempt.lastDeviceHash
  );
  const anomalyDelta = ipChanged || deviceChanged ? 1 : 0;

  await db.$transaction(async (tx) => {
    await tx.examAttempt.update({
      where: { id: attempt.id },
      data: {
        draftAnswersJson: mergedAnswers as Prisma.InputJsonValue,
        integrityEventsJson: mergedIntegrity.events as unknown as Prisma.InputJsonValue,
        tabSwitchCount: { increment: mergedIntegrity.tabSwitchDelta },
        totalAwaySeconds: { increment: mergedIntegrity.awaySecondsDelta },
        pasteCount: { increment: mergedIntegrity.pasteDelta },
        deviceAnomalyCount: { increment: anomalyDelta },
        lastIp: ipAddress ?? attempt.lastIp,
        lastDeviceHash: deviceHash ?? attempt.lastDeviceHash,
        lastSyncedAt: now,
      },
    });

    if (anomalyDelta > 0) {
      await recordAuditLog(
        {
          actorUserId: member.data.user.id,
          subjectId: member.data.assessment.subjectId,
          action: "EXAM_DEVICE_OR_IP_CHANGED",
          targetType: "ExamAttempt",
          targetId: attempt.id,
          beforeState: {
            lastIp: attempt.lastIp,
            lastDeviceHash: attempt.lastDeviceHash,
          },
          afterState: {
            ipAddress,
            deviceHash,
          },
          ipAddress,
        },
        tx
      );
    }
  });

  return NextResponse.json({
    ok: true,
    expiresAt: attempt.expiresAt,
    serverTime: now.toISOString(),
  });
}
