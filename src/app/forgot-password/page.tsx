import { KeyRound, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { AppShell } from "@/components/layout/app-shell";

export default function ForgotPasswordPage() {
  return (
    <AppShell>
      <div className="max-w-md mx-auto">
        <div className="rounded-2xl bg-white border border-slate-200 p-6 shadow-sm space-y-5">
          <div className="space-y-1">
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 mb-1">
              <KeyRound className="h-5 w-5" />
            </div>
            <h2 className="text-xl font-bold text-slate-900">
              Forgot Password?
            </h2>
            <p className="text-xs text-slate-500">
              Password resets are handled directly by your system administrator.
            </p>
          </div>

          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-950 space-y-2">
            <div className="flex items-center gap-2 font-semibold text-amber-900">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>Email password reset is not enabled</span>
            </div>
            <p className="leading-relaxed">
              Please contact your administrator (or instructor for assistance)
              with your full name, email address, or institutional ID to request
              a new temporary password.
            </p>
            <p className="leading-relaxed">
              Once you sign in with your temporary password, you can set a new
              personal password anytime from your{" "}
              <span className="font-semibold">Profile</span> page.
            </p>
          </div>

          <Link
            href="/login"
            className="block w-full text-center rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors"
          >
            Back to Sign In
          </Link>
        </div>
      </div>
    </AppShell>
  );
}
