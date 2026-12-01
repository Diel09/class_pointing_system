"use client";

import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { generateTemporaryPassword } from "@/lib/auth/temporary-password";

export interface ResetPasswordTarget {
  id: string;
  fullName: string;
  email: string;
  institutionalId: string | null;
  role: "TEACHER" | "STUDENT";
}

interface ResetPasswordModalProps {
  target: ResetPasswordTarget | null;
  onClose: () => void;
  onResetComplete?: () => void | Promise<void>;
}

/**
 * Modal for resetting a teacher or student password with an auto-generated
 * (or admin-edited) temporary password and one-time copyable credentials.
 */
export function ResetPasswordModal({
  target,
  onClose,
  onResetComplete,
}: ResetPasswordModalProps) {
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [completedCreds, setCompletedCreds] = useState<{
    fullName: string;
    email: string;
    institutionalId: string | null;
    role: "TEACHER" | "STUDENT";
    password: string;
  } | null>(null);

  useEffect(() => {
    if (target) {
      setNewPassword(generateTemporaryPassword());
      setShowPassword(true);
      setError(null);
      setCopied(false);
      setCompletedCreds(null);
    }
  }, [target]);

  if (!target) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target) return;

    setError(null);
    setSubmitting(true);
    try {
      const submittedPassword = newPassword;
      const res = await fetch(`/api/admin/users/${target.id}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: submittedPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        user?: {
          fullName: string;
          email: string;
          institutionalId: string | null;
          role: "TEACHER" | "STUDENT";
        };
      };
      if (!res.ok) {
        setError(data.error ?? "Failed to reset password.");
        return;
      }

      setCompletedCreds({
        fullName: data.user?.fullName ?? target.fullName,
        email: data.user?.email ?? target.email,
        institutionalId: data.user?.institutionalId ?? target.institutionalId,
        role: data.user?.role ?? target.role,
        password: submittedPassword,
      });

      if (onResetComplete) {
        await onResetComplete();
      }
    } catch {
      setError("Network error while resetting password.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyCredentials() {
    if (!completedCreds) return;
    const idLabel =
      completedCreds.role === "TEACHER" ? "Employee ID" : "Student ID";
    const lines = [
      `Name: ${completedCreds.fullName}`,
      `Email: ${completedCreds.email}`,
      ...(completedCreds.institutionalId
        ? [`${idLabel}: ${completedCreds.institutionalId}`]
        : []),
      `Temporary Password: ${completedCreds.password}`,
    ];
    await navigator.clipboard.writeText(lines.join("\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reset-password-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 shadow-xl space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <KeyRound className="h-5 w-5" />
          </div>
          <div className="space-y-1 min-w-0">
            <h3
              id="reset-password-title"
              className="text-base font-bold text-slate-900"
            >
              {completedCreds ? "Password Reset Complete" : "Reset User Password"}
            </h3>
            <p className="text-xs font-semibold text-slate-700 break-words">
              {target.fullName} ({target.role})
              {target.institutionalId ? ` • ${target.institutionalId}` : ""} —{" "}
              {target.email}
            </p>
          </div>
        </div>

        {completedCreds ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-1.5 text-xs text-emerald-950">
              <p className="font-bold text-emerald-800">
                Share these temporary credentials with the user:
              </p>
              <p>
                <span className="font-semibold">Email:</span>{" "}
                <span className="font-mono">{completedCreds.email}</span>
              </p>
              {completedCreds.institutionalId && (
                <p>
                  <span className="font-semibold">
                    {completedCreds.role === "TEACHER"
                      ? "Employee ID:"
                      : "Student ID:"}
                  </span>{" "}
                  <span className="font-mono">
                    {completedCreds.institutionalId}
                  </span>
                </p>
              )}
              <p>
                <span className="font-semibold">Temporary Password:</span>{" "}
                <span className="font-mono select-all">
                  {completedCreds.password}
                </span>
              </p>
              <p className="text-[11px] text-emerald-800 pt-1">
                All existing sessions were signed out. The user can change this
                password anytime from their Profile page.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={handleCopyCredentials}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copied ? "Copied" : "Copy Credentials"}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="admin-reset-password-input"
                  className="block text-xs font-semibold text-slate-700"
                >
                  New Temporary Password (min. 8 characters)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setNewPassword(generateTemporaryPassword());
                    setShowPassword(true);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Regenerate</span>
                </button>
              </div>
              <div className="relative">
                <input
                  id="admin-reset-password-input"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  maxLength={128}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  className="w-full rounded-xl border border-slate-300 pl-3 pr-9 py-2 text-sm font-mono focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
              Confirming will immediately replace this user&apos;s password and
              sign out all of their active sessions.
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700"
              >
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{submitting ? "Resetting..." : "Reset Password"}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
