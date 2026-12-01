"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ExamBuilderPanel } from "@/components/exams/exam-builder-panel";
import { AppShell } from "@/components/layout/app-shell";

export default function ExamBuilderPage() {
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

        <ExamBuilderPanel subjectId={subjectId} assessmentId={assessmentId} />
      </div>
    </AppShell>
  );
}
