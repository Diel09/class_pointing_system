import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { getClientIp, recordAuditLog } from "@/lib/audit";
import { jsonError, requireAuth } from "@/lib/auth/guards";
import { verifyPassword } from "@/lib/auth/password";
import { db } from "@/lib/db";
import { updateProfileSchema } from "@/lib/validations/profile";

async function buildRoleSummary(userId: string, role: string) {
  if (role === "STUDENT") {
    const [enrollments, attendanceGroups] = await Promise.all([
      db.subjectEnrollment.findMany({
        where: { studentId: userId },
        select: {
          id: true,
          availableBalance: true,
          escrowedBalance: true,
          manualStandingOverride: true,
          enrolledAt: true,
          subject: {
            select: {
              id: true,
              code: true,
              title: true,
              section: true,
              isArchived: true,
              pointsEnabled: true,
              term: { select: { name: true, isActive: true } },
            },
          },
        },
        orderBy: { enrolledAt: "desc" },
      }),
      db.attendanceRecord.groupBy({
        by: ["status"],
        where: { enrollment: { studentId: userId } },
        _count: { _all: true },
      }),
    ]);

    const attendanceCounts = {
      PRESENT: 0,
      LATE: 0,
      EXCUSED: 0,
      ABSENT: 0,
    };
    for (const group of attendanceGroups) {
      if (group.status in attendanceCounts) {
        attendanceCounts[group.status] = group._count._all;
      }
    }

    const activeEnrollments = enrollments.filter((e) => !e.subject.isArchived);

    return {
      role: "STUDENT" as const,
      activeSubjectCount: activeEnrollments.length,
      archivedSubjectCount: enrollments.length - activeEnrollments.length,
      totalAvailableBalance: activeEnrollments.reduce(
        (sum, e) => sum + e.availableBalance,
        0
      ),
      totalEscrowedBalance: activeEnrollments.reduce(
        (sum, e) => sum + e.escrowedBalance,
        0
      ),
      attendanceCounts,
      subjects: enrollments.map((e) => ({
        enrollmentId: e.id,
        subjectId: e.subject.id,
        code: e.subject.code,
        title: e.subject.title,
        section: e.subject.section,
        termName: e.subject.term.name,
        isActiveTerm: e.subject.term.isActive,
        isArchived: e.subject.isArchived,
        pointsEnabled: e.subject.pointsEnabled,
        availableBalance: e.availableBalance,
        escrowedBalance: e.escrowedBalance,
        manualStandingOverride: e.manualStandingOverride,
      })),
    };
  }

  if (role === "TEACHER") {
    const [subjects, attendanceSessionsCount] = await Promise.all([
      db.subject.findMany({
        where: {
          OR: [
            { teacherId: userId },
            { coTeachers: { some: { teacherId: userId } } },
          ],
        },
        select: {
          id: true,
          teacherId: true,
          code: true,
          title: true,
          section: true,
          isArchived: true,
          pointsEnabled: true,
          term: { select: { name: true, isActive: true } },
          _count: { select: { enrollments: true } },
        },
        orderBy: [{ isArchived: "asc" }, { createdAt: "desc" }],
      }),
      db.attendanceSession.count({ where: { teacherId: userId } }),
    ]);

    const activeSubjects = subjects.filter((s) => !s.isArchived);
    const ownedCount = subjects.filter((s) => s.teacherId === userId).length;

    return {
      role: "TEACHER" as const,
      ownedCount,
      coTaughtCount: subjects.length - ownedCount,
      activeSubjectCount: activeSubjects.length,
      archivedSubjectCount: subjects.length - activeSubjects.length,
      totalEnrollments: activeSubjects.reduce(
        (sum, s) => sum + s._count.enrollments,
        0
      ),
      attendanceSessionsCount,
      subjects: subjects.map((s) => ({
        subjectId: s.id,
        code: s.code,
        title: s.title,
        section: s.section,
        termName: s.term.name,
        isActiveTerm: s.term.isActive,
        isArchived: s.isArchived,
        pointsEnabled: s.pointsEnabled,
        isOwner: s.teacherId === userId,
        studentCount: s._count.enrollments,
      })),
    };
  }

  const [activeTerm, totalUsers, totalStudents, pendingTeachers, activeSubjects] =
    await Promise.all([
      db.academicTerm.findFirst({
        where: { isActive: true },
        select: { id: true, name: true },
      }),
      db.user.count(),
      db.user.count({ where: { role: "STUDENT" } }),
      db.user.count({ where: { role: "TEACHER", status: "PENDING" } }),
      db.subject.count({ where: { isArchived: false } }),
    ]);

  return {
    role: "ADMIN" as const,
    activeTermName: activeTerm?.name ?? null,
    totalUsers,
    totalStudents,
    pendingTeachers,
    activeSubjects,
  };
}

export async function GET() {
  const auth = await requireAuth();
  if (!auth.ok) {
    return auth.response;
  }

  const user = await db.user.findUnique({
    where: { id: auth.data.id },
    select: {
      id: true,
      email: true,
      institutionalId: true,
      fullName: true,
      role: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!user) {
    return jsonError("User account not found.", 404, "ERR_NOT_FOUND");
  }

  const summary = await buildRoleSummary(user.id, user.role);

  return NextResponse.json({ user, summary });
}

export async function PATCH(request: Request) {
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

  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid profile update payload.",
      400,
      "ERR_VALIDATION"
    );
  }

  const existing = await db.user.findUnique({
    where: { id: auth.data.id },
    select: {
      id: true,
      email: true,
      institutionalId: true,
      fullName: true,
      role: true,
      status: true,
      passwordHash: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!existing) {
    return jsonError("User account not found.", 404, "ERR_NOT_FOUND");
  }

  const { fullName, email, institutionalId, currentPassword } = parsed.data;
  const emailChanged = email !== existing.email;
  const institutionalIdChanged = institutionalId !== existing.institutionalId;
  const fullNameChanged = fullName !== existing.fullName;

  if (
    existing.role === "STUDENT" &&
    existing.institutionalId !== null &&
    institutionalIdChanged
  ) {
    return jsonError(
      "Students cannot change an existing Institutional ID. Contact an administrator for corrections.",
      403,
      "ERR_INSTITUTIONAL_ID_LOCKED"
    );
  }

  if (emailChanged) {
    if (!currentPassword) {
      return jsonError(
        "Current password is required to change your email address.",
        400,
        "ERR_CURRENT_PASSWORD_REQUIRED"
      );
    }

    const passwordValid = await verifyPassword(
      existing.passwordHash,
      currentPassword
    );
    if (!passwordValid) {
      return jsonError(
        "Current password is incorrect.",
        401,
        "ERR_INVALID_PASSWORD"
      );
    }
  }

  if (!fullNameChanged && !emailChanged && !institutionalIdChanged) {
    return NextResponse.json({
      user: {
        id: existing.id,
        email: existing.email,
        institutionalId: existing.institutionalId,
        fullName: existing.fullName,
        role: existing.role,
        status: existing.status,
        createdAt: existing.createdAt,
        updatedAt: existing.updatedAt,
      },
      message: "No changes detected.",
    });
  }

  if (emailChanged) {
    const emailConflict = await db.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (emailConflict && emailConflict.id !== existing.id) {
      return jsonError(
        "An account with this email already exists.",
        409,
        "ERR_EMAIL_EXISTS"
      );
    }
  }

  if (institutionalIdChanged && institutionalId !== null) {
    const idConflict = await db.user.findUnique({
      where: { institutionalId },
      select: { id: true },
    });
    if (idConflict && idConflict.id !== existing.id) {
      return jsonError(
        "An account with this Institutional ID already exists.",
        409,
        "ERR_INSTITUTIONAL_ID_EXISTS"
      );
    }
  }

  const ipAddress = getClientIp(request);

  try {
    const updatedUser = await db.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: existing.id },
        data: {
          fullName,
          email,
          institutionalId,
        },
        select: {
          id: true,
          email: true,
          institutionalId: true,
          fullName: true,
          role: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await recordAuditLog(
        {
          actorUserId: existing.id,
          action: "PROFILE_UPDATED",
          targetType: "User",
          targetId: existing.id,
          beforeState: {
            fullName: existing.fullName,
            email: existing.email,
            institutionalId: existing.institutionalId,
          },
          afterState: {
            fullName: updated.fullName,
            email: updated.email,
            institutionalId: updated.institutionalId,
          },
          ipAddress,
        },
        tx
      );

      return updated;
    });

    return NextResponse.json({
      user: updatedUser,
      message: "Profile details updated.",
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return jsonError(
        "Email or Institutional ID is already registered to another account.",
        409,
        "ERR_DUPLICATE_ACCOUNT"
      );
    }
    console.error("Profile update error:", error);
    return jsonError("Failed to update profile details.", 500, "ERR_INTERNAL");
  }
}
