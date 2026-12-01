import { NextResponse } from "next/server";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { toPublicSessionDto } from "@/lib/attendance/session-dto";
import { jsonError, requireTeacherSessionOwner } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { updateSessionGeofenceSchema } from "@/lib/validations/attendance";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owner = await requireTeacherSessionOwner(id);
  if (!owner.ok) {
    return owner.response;
  }

  const { session, user } = owner.data;
  if (session.status !== "OPEN") {
    return jsonError(
      "Cannot update geofencing on a closed attendance session.",
      409,
      "ERR_SESSION_CLOSED"
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = updateSessionGeofenceSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid geofence configuration.",
      400,
      "ERR_VALIDATION"
    );
  }

  const nextEnabled = parsed.data.geofenceEnabled;
  const hasNewCoords =
    parsed.data.teacherLat != null &&
    parsed.data.teacherLng != null &&
    parsed.data.teacherAccuracyM != null;
  const hasExistingCoords =
    session.teacherLat != null &&
    session.teacherLng != null &&
    session.teacherAccuracyM != null;

  if (nextEnabled && !hasNewCoords && !hasExistingCoords) {
    return jsonError(
      "Capture a classroom GPS anchor before enabling geofencing.",
      400,
      "ERR_GPS_REQUIRED"
    );
  }

  const ipAddress = getClientIp(request);

  const updated = await db.$transaction(async (tx) => {
    const next = await tx.attendanceSession.update({
      where: { id: session.id },
      data: {
        geofenceEnabled: nextEnabled,
        ...(hasNewCoords
          ? {
              teacherLat: parsed.data.teacherLat!,
              teacherLng: parsed.data.teacherLng!,
              teacherAccuracyM: parsed.data.teacherAccuracyM!,
            }
          : {}),
        ...(parsed.data.radiusMeters !== undefined
          ? { radiusMeters: parsed.data.radiusMeters }
          : {}),
      },
    });

    await recordAuditLog(
      {
        actorUserId: user.id,
        subjectId: session.subjectId,
        action: "ATTENDANCE_GEOFENCE_UPDATED",
        targetType: "AttendanceSession",
        targetId: session.id,
        beforeState: {
          geofenceEnabled: session.geofenceEnabled !== false,
          radiusMeters: session.radiusMeters,
          teacherLat:
            session.teacherLat !== null ? Number(session.teacherLat) : null,
          teacherLng:
            session.teacherLng !== null ? Number(session.teacherLng) : null,
        },
        afterState: {
          geofenceEnabled: next.geofenceEnabled,
          radiusMeters: next.radiusMeters,
          teacherLat: next.teacherLat !== null ? Number(next.teacherLat) : null,
          teacherLng: next.teacherLng !== null ? Number(next.teacherLng) : null,
        },
        ipAddress,
      },
      tx
    );

    return next;
  });

  return NextResponse.json({ session: toPublicSessionDto(updated, true) });
}
