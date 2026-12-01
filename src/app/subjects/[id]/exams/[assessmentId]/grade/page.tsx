"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ExamGradingPanel } from "@/components/exams/exam-grading-panel";
import { AppShell } from "@/components/layout/app-shell";

export default function ExamGradingPage() {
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

        <ExamGradingPanel subjectId={subjectId} assessmentId={assessmentId} />
      </div>
    </AppShell>
  );
}
