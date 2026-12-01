import { NextResponse } from "next/server";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { jsonError, requireRole } from "@/lib/auth/guards";
import { hashPassword } from "@/lib/auth/password";
import { db } from "@/lib/db";
import { adminResetPasswordSchema } from "@/lib/validations/auth";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const roleCheck = await requireRole(["ADMIN"]);
  if (!roleCheck.ok) {
    return roleCheck.response;
  }

  const { id } = await context.params;
  if (!UUID_REGEX.test(id)) {
    return jsonError("User account not found.", 404, "ERR_NOT_FOUND");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON request body.", 400, "ERR_INVALID_JSON");
  }

  const parsed = adminResetPasswordSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid password reset payload.",
      400,
      "ERR_VALIDATION"
    );
  }

  const existing = await db.user.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      institutionalId: true,
      fullName: true,
      role: true,
      status: true,
    },
  });

  if (!existing) {
    return jsonError("User account not found.", 404, "ERR_NOT_FOUND");
  }

  if (existing.role !== "TEACHER" && existing.role !== "STUDENT") {
    return jsonError(
      "Admin account passwords cannot be reset from this endpoint.",
      403,
      "ERR_FORBIDDEN"
    );
  }

  const passwordHash = await hashPassword(parsed.data.newPassword);
  const ipAddress = getClientIp(request);

  try {
    const updatedUser = await db.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id },
        data: {
          passwordHash,
          sessionVersion: { increment: 1 },
        },
        select: {
          id: true,
          email: true,
          institutionalId: true,
          fullName: true,
          role: true,
        },
      });

      await tx.passwordResetToken.updateMany({
        where: {
          userId: id,
          usedAt: null,
        },
        data: {
          usedAt: new Date(),
        },
      });

      await recordAuditLog(
        {
          actorUserId: roleCheck.data.id,
          action: "ADMIN_USER_PASSWORD_RESET",
          targetType: "User",
          targetId: id,
          afterState: {
            role: existing.role,
            email: existing.email,
            institutionalId: existing.institutionalId,
          },
          ipAddress,
        },
        tx
      );

      return updated;
    });

    return NextResponse.json({
      ok: true,
      user: updatedUser,
    });
  } catch (error) {
    console.error("Admin reset password error:", error);
    return jsonError("Failed to reset user password.", 500, "ERR_INTERNAL");
  }
}
