"use client";

import { useParams } from "next/navigation";
import { ExamRunner } from "@/components/exams/exam-runner";

/**
 * Standalone distraction-free exam runner route (intentionally omits AppShell / NotificationBell polling).
 */
export default function TakeExamPage() {
  const params = useParams<{ id: string; assessmentId: string }>();
  return (
    <ExamRunner subjectId={params.id} assessmentId={params.assessmentId} />
  );
}
