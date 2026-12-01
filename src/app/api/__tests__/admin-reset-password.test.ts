import { beforeEach, describe, expect, it, vi } from "vitest";
import { verifyPassword } from "@/lib/auth/password";
import { generateTemporaryPassword } from "@/lib/auth/temporary-password";

const getCurrentUserMock = vi.fn();
const userFindUniqueMock = vi.fn();
const userUpdateMock = vi.fn();
const passwordResetTokenUpdateManyMock = vi.fn();
const auditCreateMock = vi.fn();

const txClient = {
  user: {
    update: userUpdateMock,
  },
  passwordResetToken: {
    updateMany: passwordResetTokenUpdateManyMock,
  },
  auditLog: {
    create: auditCreateMock,
  },
};

vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: getCurrentUserMock,
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: userFindUniqueMock,
    },
    auditLog: {
      create: auditCreateMock,
    },
    $transaction: async (cb: (tx: typeof txClient) => Promise<unknown>) =>
      cb(txClient),
  },
}));

const VALID_USER_ID = "11111111-1111-4111-8111-111111111111";

describe("POST /api/admin/users/[id]/reset-password", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks unauthenticated, student, and teacher callers", async () => {
    const { POST } = await import(
      "@/app/api/admin/users/[id]/reset-password/route"
    );

    getCurrentUserMock.mockResolvedValueOnce(null);
    const unauthRes = await POST(
      new Request(`http://localhost/api/admin/users/${VALID_USER_ID}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: "TempPass123!" }),
      }),
      { params: Promise.resolve({ id: VALID_USER_ID }) }
    );
    expect(unauthRes.status).toBe(401);

    for (const role of ["STUDENT", "TEACHER"] as const) {
      getCurrentUserMock.mockResolvedValueOnce({
        id: "user-1",
        email: "user@classpulse.local",
        institutionalId: "ID-1",
        fullName: "Non Admin",
        role,
        status: "ACTIVE",
        sessionVersion: 1,
      });

      const forbiddenRes = await POST(
        new Request(
          `http://localhost/api/admin/users/${VALID_USER_ID}/reset-password`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ newPassword: "TempPass123!" }),
          }
        ),
        { params: Promise.resolve({ id: VALID_USER_ID }) }
      );
      expect(forbiddenRes.status).toBe(403);
    }
  });

  it("validates UUID, payload, missing user, and forbids resetting ADMIN accounts", async () => {
    const { POST } = await import(
      "@/app/api/admin/users/[id]/reset-password/route"
    );

    const adminUser = {
      id: "admin-1",
      email: "admin@classpulse.local",
      institutionalId: "ADM-1",
      fullName: "Admin",
      role: "ADMIN",
      status: "ACTIVE",
      sessionVersion: 1,
    };

    getCurrentUserMock.mockResolvedValue(adminUser);

    const badUuidRes = await POST(
      new Request("http://localhost/api/admin/users/not-a-uuid/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: "TempPass123!" }),
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) }
    );
    expect(badUuidRes.status).toBe(404);

    const shortPwRes = await POST(
      new Request(`http://localhost/api/admin/users/${VALID_USER_ID}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: "short" }),
      }),
      { params: Promise.resolve({ id: VALID_USER_ID }) }
    );
    expect(shortPwRes.status).toBe(400);

    userFindUniqueMock.mockResolvedValueOnce(null);
    const missingUserRes = await POST(
      new Request(`http://localhost/api/admin/users/${VALID_USER_ID}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: "TempPass123!" }),
      }),
      { params: Promise.resolve({ id: VALID_USER_ID }) }
    );
    expect(missingUserRes.status).toBe(404);

    userFindUniqueMock.mockResolvedValueOnce({
      id: VALID_USER_ID,
      email: "other-admin@classpulse.local",
      institutionalId: "ADM-2",
      fullName: "Other Admin",
      role: "ADMIN",
      status: "ACTIVE",
    });
    const adminTargetRes = await POST(
      new Request(`http://localhost/api/admin/users/${VALID_USER_ID}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: "TempPass123!" }),
      }),
      { params: Promise.resolve({ id: VALID_USER_ID }) }
    );
    expect(adminTargetRes.status).toBe(403);
    expect(userUpdateMock).not.toHaveBeenCalled();
  });

  it.each(["STUDENT", "TEACHER"] as const)(
    "resets %s password with argon2id, increments sessionVersion, invalidates tokens, and records audit log",
    async (targetRole) => {
      const { POST } = await import(
        "@/app/api/admin/users/[id]/reset-password/route"
      );

      getCurrentUserMock.mockResolvedValue({
        id: "admin-1",
        email: "admin@classpulse.local",
        institutionalId: "ADM-1",
        fullName: "Admin",
        role: "ADMIN",
        status: "ACTIVE",
        sessionVersion: 1,
      });

      userFindUniqueMock.mockResolvedValueOnce({
        id: VALID_USER_ID,
        email: "target@classpulse.local",
        institutionalId: targetRole === "TEACHER" ? "EMP-10" : "2026-0010",
        fullName: "Target User",
        role: targetRole,
        status: "ACTIVE",
      });

      userUpdateMock.mockImplementationOnce(
        async (args: { data: { passwordHash: string } }) => ({
          id: VALID_USER_ID,
          email: "target@classpulse.local",
          institutionalId: targetRole === "TEACHER" ? "EMP-10" : "2026-0010",
          fullName: "Target User",
          role: targetRole,
          _capturedHash: args.data.passwordHash,
        })
      );

      const newPassword = generateTemporaryPassword();
      expect(newPassword.length).toBe(12);

      const res = await POST(
        new Request(
          `http://localhost/api/admin/users/${VALID_USER_ID}/reset-password`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ newPassword }),
          }
        ),
        { params: Promise.resolve({ id: VALID_USER_ID }) }
      );

      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        user: { id: string; role: string };
      };
      expect(body.ok).toBe(true);
      expect(body.user.role).toBe(targetRole);

      const updateCall = userUpdateMock.mock.calls[0]?.[0] as {
        where: { id: string };
        data: { passwordHash: string; sessionVersion: { increment: number } };
      };
      expect(updateCall.where).toEqual({ id: VALID_USER_ID });
      expect(updateCall.data.sessionVersion).toEqual({ increment: 1 });
      expect(updateCall.data.passwordHash).toMatch(/^\$argon2id\$/);
      expect(
        await verifyPassword(updateCall.data.passwordHash, newPassword)
      ).toBe(true);

      expect(passwordResetTokenUpdateManyMock).toHaveBeenCalledWith({
        where: { userId: VALID_USER_ID, usedAt: null },
        data: { usedAt: expect.any(Date) },
      });

      const auditCall = auditCreateMock.mock.calls[0]?.[0] as {
        data: {
          actorUserId: string;
          action: string;
          targetType: string;
          targetId: string;
          afterState: Record<string, unknown>;
        };
      };
      expect(auditCall.data.actorUserId).toBe("admin-1");
      expect(auditCall.data.action).toBe("ADMIN_USER_PASSWORD_RESET");
      expect(auditCall.data.targetType).toBe("User");
      expect(auditCall.data.targetId).toBe(VALID_USER_ID);
      expect(JSON.stringify(auditCall.data)).not.toContain(newPassword);
      expect(JSON.stringify(auditCall.data)).not.toContain(
        updateCall.data.passwordHash
      );
    }
  );
});
