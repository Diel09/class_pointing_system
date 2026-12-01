import { beforeEach, describe, expect, it, vi } from "vitest";

const getCurrentUserMock = vi.fn();
const setSessionCookieMock = vi.fn();
const verifyPasswordMock = vi.fn();
const hashPasswordMock = vi.fn();

const userFindUniqueMock = vi.fn();
const userUpdateMock = vi.fn();
const userCountMock = vi.fn();
const subjectEnrollmentFindManyMock = vi.fn();
const attendanceRecordGroupByMock = vi.fn();
const subjectFindManyMock = vi.fn();
const subjectCountMock = vi.fn();
const attendanceSessionCountMock = vi.fn();
const academicTermFindFirstMock = vi.fn();
const auditCreateMock = vi.fn();

const txClient = {
  user: {
    update: userUpdateMock,
  },
  auditLog: {
    create: auditCreateMock,
  },
};

vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: getCurrentUserMock,
  setSessionCookie: setSessionCookieMock,
}));

vi.mock("@/lib/auth/password", () => ({
  verifyPassword: verifyPasswordMock,
  hashPassword: hashPasswordMock,
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: userFindUniqueMock,
      count: userCountMock,
    },
    subjectEnrollment: {
      findMany: subjectEnrollmentFindManyMock,
    },
    attendanceRecord: {
      groupBy: attendanceRecordGroupByMock,
    },
    subject: {
      findMany: subjectFindManyMock,
      count: subjectCountMock,
    },
    attendanceSession: {
      count: attendanceSessionCountMock,
    },
    academicTerm: {
      findFirst: academicTermFindFirstMock,
    },
    auditLog: {
      create: auditCreateMock,
    },
    $transaction: async (cb: (tx: typeof txClient) => Promise<unknown>) =>
      cb(txClient),
  },
}));

describe("Profile API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hashPasswordMock.mockResolvedValue("$argon2id$newhash");
  });

  describe("GET /api/profile", () => {
    it("returns 401 when unauthenticated", async () => {
      getCurrentUserMock.mockResolvedValue(null);
      const { GET } = await import("../profile/route");
      const res = await GET();
      expect(res.status).toBe(401);
    });

    it("returns user and student academic & points summary", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "student-1",
        email: "student@example.com",
        institutionalId: "26-000001",
        fullName: "Ada Lovelace",
        role: "STUDENT",
        status: "ACTIVE",
        sessionVersion: 1,
      });

      userFindUniqueMock.mockResolvedValue({
        id: "student-1",
        email: "student@example.com",
        institutionalId: "26-000001",
        fullName: "Ada Lovelace",
        role: "STUDENT",
        status: "ACTIVE",
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-02T00:00:00Z"),
      });

      subjectEnrollmentFindManyMock.mockResolvedValue([
        {
          id: "enr-1",
          availableBalance: 45,
          escrowedBalance: 10,
          manualStandingOverride: "NONE",
          enrolledAt: new Date("2026-01-05T00:00:00Z"),
          subject: {
            id: "sub-1",
            code: "CS101",
            title: "Intro to CS",
            section: "A",
            isArchived: false,
            pointsEnabled: true,
            term: { name: "AY 2026-2027 Sem 1", isActive: true },
          },
        },
        {
          id: "enr-2",
          availableBalance: 100,
          escrowedBalance: 0,
          manualStandingOverride: "NONE",
          enrolledAt: new Date("2025-08-05T00:00:00Z"),
          subject: {
            id: "sub-2",
            code: "MATH100",
            title: "Discrete Math",
            section: "B",
            isArchived: true,
            pointsEnabled: true,
            term: { name: "AY 2025-2026 Sem 2", isActive: false },
          },
        },
      ]);

      attendanceRecordGroupByMock.mockResolvedValue([
        { status: "PRESENT", _count: { _all: 8 } },
        { status: "LATE", _count: { _all: 2 } },
      ]);

      const { GET } = await import("../profile/route");
      const res = await GET();
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.user.fullName).toBe("Ada Lovelace");
      expect(body.summary).toMatchObject({
        role: "STUDENT",
        activeSubjectCount: 1,
        archivedSubjectCount: 1,
        totalAvailableBalance: 45,
        totalEscrowedBalance: 10,
        attendanceCounts: {
          PRESENT: 8,
          LATE: 2,
          EXCUSED: 0,
          ABSENT: 0,
        },
      });
      expect(body.summary.subjects).toHaveLength(2);
    });

    it("returns teacher teaching summary", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "teacher-1",
        email: "teacher@example.com",
        institutionalId: "T-100",
        fullName: "Grace Hopper",
        role: "TEACHER",
        status: "ACTIVE",
        sessionVersion: 1,
      });

      userFindUniqueMock.mockResolvedValue({
        id: "teacher-1",
        email: "teacher@example.com",
        institutionalId: "T-100",
        fullName: "Grace Hopper",
        role: "TEACHER",
        status: "ACTIVE",
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-02T00:00:00Z"),
      });

      subjectFindManyMock.mockResolvedValue([
        {
          id: "sub-1",
          teacherId: "teacher-1",
          code: "CS201",
          title: "Compilers",
          section: "A",
          isArchived: false,
          pointsEnabled: true,
          term: { name: "AY 2026-2027 Sem 1", isActive: true },
          _count: { enrollments: 30 },
        },
        {
          id: "sub-2",
          teacherId: "other-teacher",
          code: "CS202",
          title: "Systems",
          section: "B",
          isArchived: false,
          pointsEnabled: true,
          term: { name: "AY 2026-2027 Sem 1", isActive: true },
          _count: { enrollments: 22 },
        },
      ]);
      attendanceSessionCountMock.mockResolvedValue(14);

      const { GET } = await import("../profile/route");
      const res = await GET();
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.summary).toMatchObject({
        role: "TEACHER",
        ownedCount: 1,
        coTaughtCount: 1,
        activeSubjectCount: 2,
        archivedSubjectCount: 0,
        totalEnrollments: 52,
        attendanceSessionsCount: 14,
      });
    });

    it("returns admin platform overview", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "admin-1",
        email: "admin@example.com",
        institutionalId: "ADMIN-1",
        fullName: "System Admin",
        role: "ADMIN",
        status: "ACTIVE",
        sessionVersion: 1,
      });

      userFindUniqueMock.mockResolvedValue({
        id: "admin-1",
        email: "admin@example.com",
        institutionalId: "ADMIN-1",
        fullName: "System Admin",
        role: "ADMIN",
        status: "ACTIVE",
        createdAt: new Date("2026-01-01T00:00:00Z"),
        updatedAt: new Date("2026-01-02T00:00:00Z"),
      });

      academicTermFindFirstMock.mockResolvedValue({
        id: "term-1",
        name: "AY 2026-2027 Sem 1",
      });
      userCountMock
        .mockResolvedValueOnce(120)
        .mockResolvedValueOnce(100)
        .mockResolvedValueOnce(3);
      subjectCountMock.mockResolvedValue(12);

      const { GET } = await import("../profile/route");
      const res = await GET();
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.summary).toEqual({
        role: "ADMIN",
        activeTermName: "AY 2026-2027 Sem 1",
        totalUsers: 120,
        totalStudents: 100,
        pendingTeachers: 3,
        activeSubjects: 12,
      });
    });
  });

  describe("PATCH /api/profile", () => {
    it("allows updating fullName without currentPassword", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "student-1",
        email: "ada@example.com",
        institutionalId: "26-000001",
        fullName: "Ada Lovelace",
        role: "STUDENT",
        status: "ACTIVE",
        sessionVersion: 1,
      });
      userFindUniqueMock.mockResolvedValueOnce({
        id: "student-1",
        email: "ada@example.com",
        institutionalId: "26-000001",
        fullName: "Ada Lovelace",
        role: "STUDENT",
        status: "ACTIVE",
        passwordHash: "$argon2id$hash",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      userUpdateMock.mockResolvedValue({
        id: "student-1",
        email: "ada@example.com",
        institutionalId: "26-000001",
        fullName: "Augusta Ada King",
        role: "STUDENT",
        status: "ACTIVE",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const { PATCH } = await import("../profile/route");
      const res = await PATCH(
        new Request("http://localhost/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: "Augusta Ada King",
            email: "ada@example.com",
            institutionalId: "26-000001",
          }),
        })
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.user.fullName).toBe("Augusta Ada King");
      expect(auditCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "PROFILE_UPDATED",
            actorUserId: "student-1",
          }),
        })
      );
    });

    it("blocks student from changing an existing institutionalId", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "student-1",
        email: "ada@example.com",
        institutionalId: "26-000001",
        fullName: "Ada Lovelace",
        role: "STUDENT",
        status: "ACTIVE",
        sessionVersion: 1,
      });
      userFindUniqueMock.mockResolvedValueOnce({
        id: "student-1",
        email: "ada@example.com",
        institutionalId: "26-000001",
        fullName: "Ada Lovelace",
        role: "STUDENT",
        status: "ACTIVE",
        passwordHash: "$argon2id$hash",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const { PATCH } = await import("../profile/route");
      const res = await PATCH(
        new Request("http://localhost/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: "Ada Lovelace",
            email: "ada@example.com",
            institutionalId: "26-999999",
          }),
        })
      );

      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.code).toBe("ERR_INSTITUTIONAL_ID_LOCKED");
    });

    it("allows student to set institutionalId when currently null", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "student-1",
        email: "ada@example.com",
        institutionalId: null,
        fullName: "Ada Lovelace",
        role: "STUDENT",
        status: "ACTIVE",
        sessionVersion: 1,
      });
      userFindUniqueMock
        .mockResolvedValueOnce({
          id: "student-1",
          email: "ada@example.com",
          institutionalId: null,
          fullName: "Ada Lovelace",
          role: "STUDENT",
          status: "ACTIVE",
          passwordHash: "$argon2id$hash",
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .mockResolvedValueOnce(null);

      userUpdateMock.mockResolvedValue({
        id: "student-1",
        email: "ada@example.com",
        institutionalId: "26-000777",
        fullName: "Ada Lovelace",
        role: "STUDENT",
        status: "ACTIVE",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const { PATCH } = await import("../profile/route");
      const res = await PATCH(
        new Request("http://localhost/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: "Ada Lovelace",
            email: "ada@example.com",
            institutionalId: "26-000777",
          }),
        })
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.user.institutionalId).toBe("26-000777");
    });

    it("requires currentPassword when changing email and rejects wrong password", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "teacher-1",
        email: "old@example.com",
        institutionalId: "T-1",
        fullName: "Grace Hopper",
        role: "TEACHER",
        status: "ACTIVE",
        sessionVersion: 1,
      });
      userFindUniqueMock.mockResolvedValue({
        id: "teacher-1",
        email: "old@example.com",
        institutionalId: "T-1",
        fullName: "Grace Hopper",
        role: "TEACHER",
        status: "ACTIVE",
        passwordHash: "$argon2id$hash",
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const { PATCH } = await import("../profile/route");

      const missingRes = await PATCH(
        new Request("http://localhost/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: "Grace Hopper",
            email: "new@example.com",
            institutionalId: "T-1",
          }),
        })
      );
      expect(missingRes.status).toBe(400);

      verifyPasswordMock.mockResolvedValue(false);
      const wrongRes = await PATCH(
        new Request("http://localhost/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: "Grace Hopper",
            email: "new@example.com",
            institutionalId: "T-1",
            currentPassword: "wrong-password",
          }),
        })
      );
      expect(wrongRes.status).toBe(401);
    });

    it("rejects duplicate email with 409", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "teacher-1",
        email: "old@example.com",
        institutionalId: "T-1",
        fullName: "Grace Hopper",
        role: "TEACHER",
        status: "ACTIVE",
        sessionVersion: 1,
      });
      userFindUniqueMock
        .mockResolvedValueOnce({
          id: "teacher-1",
          email: "old@example.com",
          institutionalId: "T-1",
          fullName: "Grace Hopper",
          role: "TEACHER",
          status: "ACTIVE",
          passwordHash: "$argon2id$hash",
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .mockResolvedValueOnce({ id: "other-user" });
      verifyPasswordMock.mockResolvedValue(true);

      const { PATCH } = await import("../profile/route");
      const res = await PATCH(
        new Request("http://localhost/api/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName: "Grace Hopper",
            email: "taken@example.com",
            institutionalId: "T-1",
            currentPassword: "correct-password",
          }),
        })
      );

      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe("ERR_EMAIL_EXISTS");
    });
  });

  describe("POST /api/profile/password", () => {
    it("rejects incorrect current password", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "user-1",
        email: "user@example.com",
        institutionalId: null,
        fullName: "User One",
        role: "STUDENT",
        status: "ACTIVE",
        sessionVersion: 1,
      });
      userFindUniqueMock.mockResolvedValue({
        id: "user-1",
        role: "STUDENT",
        passwordHash: "$argon2id$old",
      });
      verifyPasswordMock.mockResolvedValue(false);

      const { POST } = await import("../profile/password/route");
      const res = await POST(
        new Request("http://localhost/api/profile/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            currentPassword: "wrongpassword",
            newPassword: "newstrongpassword1",
            confirmNewPassword: "newstrongpassword1",
          }),
        })
      );

      expect(res.status).toBe(401);
      expect(userUpdateMock).not.toHaveBeenCalled();
    });

    it("updates password, increments sessionVersion, and refreshes current cookie", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "user-1",
        email: "user@example.com",
        institutionalId: null,
        fullName: "User One",
        role: "STUDENT",
        status: "ACTIVE",
        sessionVersion: 1,
      });
      userFindUniqueMock.mockResolvedValue({
        id: "user-1",
        role: "STUDENT",
        passwordHash: "$argon2id$old",
      });
      verifyPasswordMock.mockResolvedValue(true);
      userUpdateMock.mockResolvedValue({
        id: "user-1",
        role: "STUDENT",
        sessionVersion: 2,
        updatedAt: new Date("2026-12-01T00:00:00Z"),
      });

      const { POST } = await import("../profile/password/route");
      const res = await POST(
        new Request("http://localhost/api/profile/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            currentPassword: "oldpassword123",
            newPassword: "newstrongpassword1",
            confirmNewPassword: "newstrongpassword1",
          }),
        })
      );

      expect(res.status).toBe(200);
      expect(userUpdateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "user-1" },
          data: {
            passwordHash: "$argon2id$newhash",
            sessionVersion: { increment: 1 },
          },
        })
      );
      expect(setSessionCookieMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "user-1",
          role: "STUDENT",
          sessionVersion: 2,
        })
      );
      expect(auditCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "PASSWORD_CHANGED",
            actorUserId: "user-1",
          }),
        })
      );
    });
  });

  describe("POST /api/profile/sessions/revoke", () => {
    it("increments sessionVersion and refreshes current session cookie", async () => {
      getCurrentUserMock.mockResolvedValue({
        id: "user-1",
        email: "user@example.com",
        institutionalId: null,
        fullName: "User One",
        role: "TEACHER",
        status: "ACTIVE",
        sessionVersion: 3,
      });
      userUpdateMock.mockResolvedValue({
        id: "user-1",
        role: "TEACHER",
        sessionVersion: 4,
        updatedAt: new Date("2026-12-01T00:00:00Z"),
      });

      const { POST } = await import("../profile/sessions/revoke/route");
      const res = await POST(
        new Request("http://localhost/api/profile/sessions/revoke", {
          method: "POST",
        })
      );

      expect(res.status).toBe(200);
      expect(userUpdateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "user-1" },
          data: { sessionVersion: { increment: 1 } },
        })
      );
      expect(setSessionCookieMock).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "user-1",
          role: "TEACHER",
          sessionVersion: 4,
        })
      );
      expect(auditCreateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "SESSIONS_REVOKED",
            actorUserId: "user-1",
          }),
        })
      );
    });
  });
});
