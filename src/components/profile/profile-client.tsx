"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  Coins,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Save,
  ShieldCheck,
  User as UserIcon,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { AppShell, type CurrentUserDto } from "@/components/layout/app-shell";

interface ProfileUserDto extends CurrentUserDto {
  createdAt: string;
  updatedAt: string;
}

interface StudentSubjectSummary {
  enrollmentId: string;
  subjectId: string;
  code: string;
  title: string;
  section: string;
  termName: string;
  isActiveTerm: boolean;
  isArchived: boolean;
  pointsEnabled: boolean;
  availableBalance: number;
  escrowedBalance: number;
  manualStandingOverride: "NONE" | "INC" | "DRP";
}

interface TeacherSubjectSummary {
  subjectId: string;
  code: string;
  title: string;
  section: string;
  termName: string;
  isActiveTerm: boolean;
  isArchived: boolean;
  pointsEnabled: boolean;
  isOwner: boolean;
  studentCount: number;
}

type ProfileSummaryDto =
  | {
      role: "STUDENT";
      activeSubjectCount: number;
      archivedSubjectCount: number;
      totalAvailableBalance: number;
      totalEscrowedBalance: number;
      attendanceCounts: {
        PRESENT: number;
        LATE: number;
        EXCUSED: number;
        ABSENT: number;
      };
      subjects: StudentSubjectSummary[];
    }
  | {
      role: "TEACHER";
      ownedCount: number;
      coTaughtCount: number;
      activeSubjectCount: number;
      archivedSubjectCount: number;
      totalEnrollments: number;
      attendanceSessionsCount: number;
      subjects: TeacherSubjectSummary[];
    }
  | {
      role: "ADMIN";
      activeTermName: string | null;
      totalUsers: number;
      totalStudents: number;
      pendingTeachers: number;
      activeSubjects: number;
    };

interface ProfileApiResponse {
  user: ProfileUserDto;
  summary: ProfileSummaryDto;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return "?";
  const last = parts[parts.length - 1];
  if (parts.length === 1 || !last) return first.slice(0, 2).toUpperCase();
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function ProfileClient() {
  const queryClient = useQueryClient();

  const { data, isLoading, error } = useQuery<ProfileApiResponse>({
    queryKey: ["profile"],
    queryFn: async () => {
      const res = await fetch("/api/profile", { credentials: "same-origin" });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? "Failed to load profile.");
      }
      return (await res.json()) as ProfileApiResponse;
    },
  });

  const user = data?.user;
  const summary = data?.summary;

  // Details form state
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [institutionalId, setInstitutionalId] = useState("");
  const [emailConfirmPassword, setEmailConfirmPassword] = useState("");
  const [detailsSaving, setDetailsSaving] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [detailsSuccess, setDetailsSuccess] = useState<string | null>(null);

  // Password form state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);

  // Session revocation state
  const [revokingSessions, setRevokingSessions] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionSuccess, setSessionSuccess] = useState<string | null>(null);

  // Copy institutional ID state
  const [copiedId, setCopiedId] = useState(false);

  useEffect(() => {
    if (!user) return;
    setFullName(user.fullName);
    setEmail(user.email);
    setInstitutionalId(user.institutionalId ?? "");
  }, [user]);

  const normalizedEmail = email.trim().toLowerCase();
  const normalizedInstId =
    institutionalId.trim().length > 0
      ? institutionalId.trim().toUpperCase()
      : null;

  const isStudentIdLocked =
    user?.role === "STUDENT" && user.institutionalId !== null;
  const emailChanged = Boolean(user && normalizedEmail !== user.email);
  const detailsChanged = Boolean(
    user &&
      (fullName.trim() !== user.fullName ||
        normalizedEmail !== user.email ||
        normalizedInstId !== user.institutionalId)
  );

  async function handleCopyId() {
    if (!user?.institutionalId) return;
    try {
      await navigator.clipboard.writeText(user.institutionalId);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  }

  async function handleDetailsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;

    setDetailsError(null);
    setDetailsSuccess(null);

    if (emailChanged && !emailConfirmPassword) {
      setDetailsError(
        "Please enter your current password to confirm changing your email address."
      );
      return;
    }

    setDetailsSaving(true);
    try {
      const response = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          email,
          institutionalId: isStudentIdLocked
            ? user.institutionalId
            : institutionalId,
          currentPassword: emailChanged ? emailConfirmPassword : undefined,
        }),
      });

      const payload = (await response.json()) as {
        error?: string;
        message?: string;
        user?: ProfileUserDto;
      };

      if (!response.ok) {
        setDetailsError(payload.error ?? "Failed to update profile.");
        return;
      }

      if (payload.user) {
        const updatedUser = payload.user;
        queryClient.setQueryData<ProfileApiResponse | undefined>(
          ["profile"],
          (prev) => (prev ? { ...prev, user: updatedUser } : prev)
        );
        const updatedMe: CurrentUserDto = {
          id: updatedUser.id,
          email: updatedUser.email,
          institutionalId: updatedUser.institutionalId,
          fullName: updatedUser.fullName,
          role: updatedUser.role,
          status: updatedUser.status,
        };
        queryClient.setQueryData(["auth", "me"], updatedMe);
      }

      setEmailConfirmPassword("");
      setDetailsSuccess(payload.message ?? "Profile details updated.");
    } catch {
      setDetailsError("Network error while saving profile details.");
    } finally {
      setDetailsSaving(false);
    }
  }

  async function handlePasswordSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    if (newPassword !== confirmNewPassword) {
      setPasswordError("New password and confirmation do not match.");
      return;
    }

    setPasswordSaving(true);
    try {
      const response = await fetch("/api/profile/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmNewPassword,
        }),
      });

      const payload = (await response.json()) as {
        error?: string;
        message?: string;
        updatedAt?: string;
      };

      if (!response.ok) {
        setPasswordError(payload.error ?? "Failed to update password.");
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setPasswordSuccess(
        payload.message ??
          "Password updated. All other active sessions have been signed out."
      );
      await queryClient.invalidateQueries({ queryKey: ["profile"] });
    } catch {
      setPasswordError("Network error while updating password.");
    } finally {
      setPasswordSaving(false);
    }
  }

  async function handleRevokeOtherSessions() {
    setSessionError(null);
    setSessionSuccess(null);
    setRevokingSessions(true);

    try {
      const response = await fetch("/api/profile/sessions/revoke", {
        method: "POST",
      });
      const payload = (await response.json()) as {
        error?: string;
        message?: string;
      };

      if (!response.ok) {
        setSessionError(
          payload.error ?? "Failed to sign out other active sessions."
        );
        return;
      }

      setSessionSuccess(
        payload.message ?? "All other active sessions have been signed out."
      );
      await queryClient.invalidateQueries({ queryKey: ["profile"] });
    } catch {
      setSessionError("Network error while revoking sessions.");
    } finally {
      setRevokingSessions(false);
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              My Profile
            </h1>
            <p className="text-sm text-slate-500">
              Manage your account details, password, active sessions, and class
              summary.
            </p>
          </div>
        </div>

        {isLoading && (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading your profile...
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"
          >
            {error.message}
          </div>
        )}

        {user && summary && (
          <>
            {/* Profile Identity Overview Banner */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-indigo-600 text-lg font-bold text-white shadow-sm">
                    {getInitials(user.fullName)}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold text-slate-900 truncate">
                        {user.fullName}
                      </h2>
                      <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 border border-indigo-200">
                        {user.role}
                      </span>
                      <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 border border-emerald-200">
                        {user.status}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1.5">
                        <Mail className="h-3.5 w-3.5 text-slate-400" />
                        {user.email}
                      </span>
                      {user.institutionalId && (
                        <button
                          type="button"
                          onClick={handleCopyId}
                          title="Copy Institutional ID"
                          className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 hover:bg-slate-200 transition-colors"
                        >
                          <span>{user.institutionalId}</span>
                          {copiedId ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3 text-slate-400" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex sm:flex-col items-start sm:items-end gap-2 sm:gap-1 text-xs text-slate-500 shrink-0 border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-100">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-slate-400" />
                    Member since {formatDate(user.createdAt)}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Updated {formatDate(user.updatedAt)}
                  </span>
                </div>
              </div>
            </section>

            {/* Forms Grid: Account Details & Security */}
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Edit Account Details */}
              <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-5">
                <div className="flex items-start gap-3">
                  <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                    <UserIcon className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Account Details
                    </h3>
                    <p className="text-xs text-slate-500">
                      Update your display name, sign-in email, and institutional
                      ID.
                    </p>
                  </div>
                </div>

                {detailsError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
                  >
                    {detailsError}
                  </div>
                )}
                {detailsSuccess && (
                  <div
                    role="status"
                    className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700"
                  >
                    {detailsSuccess}
                  </div>
                )}

                <form onSubmit={handleDetailsSubmit} className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="profile-fullName"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Full Name
                    </label>
                    <input
                      id="profile-fullName"
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="profile-email"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Email Address
                    </label>
                    <input
                      id="profile-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                    <p className="text-[11px] text-slate-500">
                      Changing your email requires confirming your current
                      password.
                    </p>
                  </div>

                  {emailChanged && (
                    <div className="space-y-1.5 rounded-xl bg-amber-50/70 border border-amber-200 p-3">
                      <label
                        htmlFor="profile-email-password"
                        className="block text-xs font-semibold text-amber-900"
                      >
                        Current Password (required to change email)
                      </label>
                      <input
                        id="profile-email-password"
                        type="password"
                        required
                        autoComplete="current-password"
                        value={emailConfirmPassword}
                        onChange={(e) =>
                          setEmailConfirmPassword(e.target.value)
                        }
                        placeholder="Enter your current password"
                        className="w-full rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="profile-institutionalId"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Institutional ID
                      </label>
                      {isStudentIdLocked && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                          <Lock className="h-3 w-3" />
                          Locked
                        </span>
                      )}
                    </div>
                    <input
                      id="profile-institutionalId"
                      type="text"
                      disabled={isStudentIdLocked}
                      value={institutionalId}
                      onChange={(e) => setInstitutionalId(e.target.value)}
                      placeholder="e.g. 26-000001"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm uppercase placeholder:normal-case disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                    <p className="text-[11px] text-slate-500">
                      {isStudentIdLocked
                        ? "Students cannot change an existing Institutional ID. Contact an administrator if a correction is needed."
                        : user.role === "STUDENT"
                        ? "Once set, your Institutional ID is locked for roster integrity."
                        : "Optional unique identifier (3–40 characters: letters, numbers, dots, underscores, hyphens)."}
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={detailsSaving || !detailsChanged}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <Save className="h-4 w-4" />
                    <span>{detailsSaving ? "Saving..." : "Save Details"}</span>
                  </button>
                </form>
              </section>

              {/* Password & Session Security */}
              <div className="space-y-6">
                <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-5">
                  <div className="flex items-start gap-3">
                    <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                      <KeyRound className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        Change Password
                      </h3>
                      <p className="text-xs text-slate-500">
                        Updating your password signs out all other devices while
                        keeping this session active.
                      </p>
                    </div>
                  </div>

                  {passwordError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
                    >
                      {passwordError}
                    </div>
                  )}
                  {passwordSuccess && (
                    <div
                      role="status"
                      className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700"
                    >
                      {passwordSuccess}
                    </div>
                  )}

                  <form onSubmit={handlePasswordSubmit} className="space-y-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="profile-current-password"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Current Password
                      </label>
                      <input
                        id="profile-current-password"
                        type="password"
                        required
                        autoComplete="current-password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="profile-new-password"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        New Password
                      </label>
                      <input
                        id="profile-new-password"
                        type="password"
                        required
                        minLength={8}
                        maxLength={128}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="At least 8 characters"
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="profile-confirm-new-password"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Confirm New Password
                      </label>
                      <input
                        id="profile-confirm-new-password"
                        type="password"
                        required
                        minLength={8}
                        maxLength={128}
                        autoComplete="new-password"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={passwordSaving}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
                    >
                      <KeyRound className="h-4 w-4" />
                      <span>
                        {passwordSaving ? "Updating..." : "Update Password"}
                      </span>
                    </button>
                  </form>
                </section>

                {/* Active Sessions Control */}
                <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                      <ShieldCheck className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <h3 className="text-base font-bold text-slate-900">
                        Active Sessions
                      </h3>
                      <p className="text-xs text-slate-500">
                        If you signed in on a shared or lost device, sign out
                        all other sessions while staying signed in here.
                      </p>
                    </div>
                  </div>

                  {sessionError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
                    >
                      {sessionError}
                    </div>
                  )}
                  {sessionSuccess && (
                    <div
                      role="status"
                      className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700"
                    >
                      {sessionSuccess}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleRevokeOtherSessions}
                    disabled={revokingSessions}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition-colors"
                  >
                    <LogOut className="h-4 w-4" />
                    <span>
                      {revokingSessions
                        ? "Signing out other devices..."
                        : "Sign out all other sessions"}
                    </span>
                  </button>
                </section>
              </div>
            </div>

            {/* Role-Tailored Academic & Points Summary */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {summary.role === "STUDENT"
                      ? "Academic & Points Summary"
                      : summary.role === "TEACHER"
                      ? "Teaching Overview"
                      : "Platform Overview"}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {summary.role === "STUDENT"
                      ? "Snapshot of your enrolled subjects, active point balances, and attendance history."
                      : summary.role === "TEACHER"
                      ? "Snapshot of your owned and co-taught subjects, students, and attendance sessions."
                      : "Quick summary of the platform state and administrative tools."}
                  </p>
                </div>

                {summary.role === "ADMIN" && (
                  <Link
                    href="/admin"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 border border-indigo-200 hover:bg-indigo-100 transition-colors self-start"
                  >
                    <span>Open Admin Console</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>

              {summary.role === "STUDENT" && (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                      <p className="text-xs text-slate-500">Active Classes</p>
                      <p className="mt-1 text-xl font-bold text-slate-900">
                        {summary.activeSubjectCount}
                      </p>
                      {summary.archivedSubjectCount > 0 && (
                        <p className="text-[11px] text-slate-400">
                          +{summary.archivedSubjectCount} archived
                        </p>
                      )}
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                      <p className="text-xs text-slate-500">Available Points</p>
                      <p className="mt-1 text-xl font-bold text-indigo-600 inline-flex items-center gap-1.5">
                        <Coins className="h-4 w-4" />
                        {summary.totalAvailableBalance}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Across active classes
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                      <p className="text-xs text-slate-500">Escrowed Points</p>
                      <p className="mt-1 text-xl font-bold text-amber-600">
                        {summary.totalEscrowedBalance}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Pending redemptions
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                      <p className="text-xs text-slate-500">Attendance</p>
                      <p className="mt-1 text-xl font-bold text-emerald-700">
                        {summary.attendanceCounts.PRESENT} Present
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {summary.attendanceCounts.LATE} late •{" "}
                        {summary.attendanceCounts.EXCUSED} excused •{" "}
                        {summary.attendanceCounts.ABSENT} absent
                      </p>
                    </div>
                  </div>

                  {summary.subjects.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 p-5 text-center space-y-2">
                      <p className="text-sm text-slate-600">
                        You are not enrolled in any subjects yet.
                      </p>
                      <Link
                        href="/join"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                      >
                        <span>Join a Class</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
                      {summary.subjects.map((sub) => (
                        <Link
                          key={sub.enrollmentId}
                          href={`/subjects/${sub.subjectId}`}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 hover:bg-slate-50 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md">
                                {sub.code}
                              </span>
                              <span className="text-sm font-semibold text-slate-900 truncate">
                                {sub.title}
                              </span>
                              {sub.isArchived && (
                                <span className="text-[10px] font-semibold uppercase tracking-wide rounded-full bg-slate-100 text-slate-500 px-2 py-0.5">
                                  Archived
                                </span>
                              )}
                              {sub.manualStandingOverride !== "NONE" && (
                                <span className="text-[10px] font-semibold uppercase tracking-wide rounded-full bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5">
                                  {sub.manualStandingOverride}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Section {sub.section} • {sub.termName}
                            </p>
                          </div>

                          <div className="flex items-center gap-3 text-xs shrink-0">
                            {sub.pointsEnabled ? (
                              <span className="font-semibold text-slate-700">
                                {sub.availableBalance} pts
                                {sub.escrowedBalance > 0
                                  ? ` (${sub.escrowedBalance} escrowed)`
                                  : ""}
                              </span>
                            ) : (
                              <span className="text-slate-400">
                                Points disabled
                              </span>
                            )}
                            <ArrowRight className="h-4 w-4 text-slate-400" />
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </>
              )}

              {summary.role === "TEACHER" && (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                      <p className="text-xs text-slate-500">Active Subjects</p>
                      <p className="mt-1 text-xl font-bold text-slate-900 inline-flex items-center gap-1.5">
                        <BookOpen className="h-4 w-4 text-indigo-600" />
                        {summary.activeSubjectCount}
                      </p>
                      {summary.archivedSubjectCount > 0 && (
                        <p className="text-[11px] text-slate-400">
                          +{summary.archivedSubjectCount} archived
                        </p>
                      )}
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                      <p className="text-xs text-slate-500">Teaching Roles</p>
                      <p className="mt-1 text-xl font-bold text-slate-900">
                        {summary.ownedCount} Owned
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {summary.coTaughtCount} co-taught
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                      <p className="text-xs text-slate-500">
                        Enrolled Students
                      </p>
                      <p className="mt-1 text-xl font-bold text-indigo-600 inline-flex items-center gap-1.5">
                        <Users className="h-4 w-4" />
                        {summary.totalEnrollments}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Across active subjects
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                      <p className="text-xs text-slate-500">
                        Attendance Sessions
                      </p>
                      <p className="mt-1 text-xl font-bold text-emerald-700">
                        {summary.attendanceSessionsCount}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Total sessions launched
                      </p>
                    </div>
                  </div>

                  {summary.subjects.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 p-5 text-center space-y-2">
                      <p className="text-sm text-slate-600">
                        You do not have any subjects yet.
                      </p>
                      <Link
                        href="/dashboard"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                      >
                        <span>Go to Dashboard</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
                      {summary.subjects.map((sub) => (
                        <Link
                          key={sub.subjectId}
                          href={`/subjects/${sub.subjectId}`}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 hover:bg-slate-50 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md">
                                {sub.code}
                              </span>
                              <span className="text-sm font-semibold text-slate-900 truncate">
                                {sub.title}
                              </span>
                              <span className="text-[10px] font-semibold uppercase tracking-wide rounded-full bg-slate-100 text-slate-600 px-2 py-0.5">
                                {sub.isOwner ? "Owner" : "Co-Teacher"}
                              </span>
                              {sub.isArchived && (
                                <span className="text-[10px] font-semibold uppercase tracking-wide rounded-full bg-slate-100 text-slate-500 px-2 py-0.5">
                                  Archived
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5">
                              Section {sub.section} • {sub.termName}
                            </p>
                          </div>

                          <div className="flex items-center gap-3 text-xs text-slate-600 shrink-0">
                            <span>{sub.studentCount} students</span>
                            <ArrowRight className="h-4 w-4 text-slate-400" />
                          </div>
                        </Link>
                      ))}
                    </div>
                  )}
                </>
              )}

              {summary.role === "ADMIN" && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                    <p className="text-xs text-slate-500">Active Term</p>
                    <p className="mt-1 text-base font-bold text-slate-900 truncate">
                      {summary.activeTermName ?? "None"}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                    <p className="text-xs text-slate-500">Total Users</p>
                    <p className="mt-1 text-xl font-bold text-slate-900">
                      {summary.totalUsers}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {summary.totalStudents} students
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                    <p className="text-xs text-slate-500">Pending Teachers</p>
                    <p className="mt-1 text-xl font-bold text-amber-600">
                      {summary.pendingTeachers}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                    <p className="text-xs text-slate-500">Active Subjects</p>
                    <p className="mt-1 text-xl font-bold text-indigo-600">
                      {summary.activeSubjects}
                    </p>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
