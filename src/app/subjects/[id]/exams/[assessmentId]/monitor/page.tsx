"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ExamLiveMonitor } from "@/components/exams/exam-live-monitor";
import { AppShell } from "@/components/layout/app-shell";

export default function ExamMonitorPage() {
  const params = useParams<{ id: string; assessmentId: string }>();
  const subjectId = params.id;
  const assessmentId = params.assessmentId;

  return (
    <AppShell>
      <div className="space-y-4 sm:space-y-6">
        <Link
          href={`/subjects/${subjectId}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Gradebook</span>
        </Link>

        <ExamLiveMonitor subjectId={subjectId} assessmentId={assessmentId} />
      </div>
    </AppShell>
  );
}
