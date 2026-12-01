"use client";

import { useParams } from "next/navigation";
import { StudentAttendancePanel } from "@/components/attendance/student-attendance-panel";
import { TeacherAttendancePanel } from "@/components/attendance/teacher-attendance-panel";
import { SubjectWorkspaceShell } from "@/components/subjects/subject-workspace-shell";

export default function SubjectAttendancePage() {
  const params = useParams<{ id: string }>();
  const subjectId = params.id;

  return (
    <SubjectWorkspaceShell subjectId={subjectId} activeTab="attendance">
      {({ subject, enrollment, isInstructor }) => (
        <>
          {enrollment && (
            <StudentAttendancePanel
              subjectId={subjectId}
              pointsEnabled={subject.pointsEnabled !== false}
            />
          )}

          {isInstructor && (
            <TeacherAttendancePanel
              subjectId={subjectId}
              isArchived={subject.isArchived}
              pointsEnabled={subject.pointsEnabled !== false}
              defaultGeofenceEnabled={subject.geofenceEnabled !== false}
            />
          )}
        </>
      )}
    </SubjectWorkspaceShell>
  );
}
