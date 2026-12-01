import { NextResponse } from "next/server";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { jsonError, requireAuth } from "@/lib/auth/guards";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { setSessionCookie } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { changePasswordSchema } from "@/lib/validations/profile";

export async function POST(request: Request) {
  const auth = await requireAuth();
  if (!auth.ok) {
    return auth.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = changePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid password update payload.",
      400,
      "ERR_VALIDATION"
    );
  }

  const existing = await db.user.findUnique({
    where: { id: auth.data.id },
    select: {
      id: true,
      role: true,
      passwordHash: true,
    },
  });

  if (!existing) {
    return jsonError("User account not found.", 404, "ERR_NOT_FOUND");
  }

  const validCurrent = await verifyPassword(
    existing.passwordHash,
    parsed.data.currentPassword
  );
  if (!validCurrent) {
    return jsonError(
      "Current password is incorrect.",
      401,
      "ERR_INVALID_PASSWORD"
    );
  }

  const newPasswordHash = await hashPassword(parsed.data.newPassword);
  const ipAddress = getClientIp(request);

  try {
    const updatedUser = await db.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: existing.id },
        data: {
          passwordHash: newPasswordHash,
          sessionVersion: { increment: 1 },
        },
        select: {
          id: true,
          role: true,
          sessionVersion: true,
          updatedAt: true,
        },
      });

      await recordAuditLog(
        {
          actorUserId: existing.id,
          action: "PASSWORD_CHANGED",
          targetType: "User",
          targetId: existing.id,
          ipAddress,
        },
        tx
      );

      return updated;
    });

    await setSessionCookie(updatedUser);

    return NextResponse.json({
      ok: true,
      updatedAt: updatedUser.updatedAt,
      message:
        "Password updated. All other active sessions have been signed out.",
    });
  } catch (error) {
    console.error("Change password error:", error);
    return jsonError("Failed to update password.", 500, "ERR_INTERNAL");
  }
}
