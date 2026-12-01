import { NextResponse } from "next/server";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { jsonError, requireAuth } from "@/lib/auth/guards";
import { setSessionCookie } from "@/lib/auth/session";
import { db } from "@/lib/db";

export async function POST(request: Request) {
  const auth = await requireAuth();
  if (!auth.ok) {
    return auth.response;
  }

  const ipAddress = getClientIp(request);

  try {
    const updatedUser = await db.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: auth.data.id },
        data: {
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
          actorUserId: auth.data.id,
          action: "SESSIONS_REVOKED",
          targetType: "User",
          targetId: auth.data.id,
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
      message: "All other active sessions have been signed out.",
    });
  } catch (error) {
    console.error("Revoke sessions error:", error);
    return jsonError("Failed to sign out other sessions.", 500, "ERR_INTERNAL");
  }
}
