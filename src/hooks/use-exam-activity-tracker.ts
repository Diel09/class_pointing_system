"use client";

import { useCallback, useEffect, useRef } from "react";
import type { IntegrityEvent } from "@/lib/validations/exams";

interface UseExamActivityTrackerOptions {
  attemptId: string | null;
  active: boolean;
  onEventRecorded?: (event: IntegrityEvent) => void;
}

/**
 * Silent student exam activity tracker.
 * Buffers tab visibility, window blur/focus duration, resize/split-screen,
 * clipboard paste/copy/cut, concurrent tab detection, and question pacing
 * without alerting the student or making standalone API requests.
 */
export function useExamActivityTracker({
  attemptId,
  active,
  onEventRecorded,
}: UseExamActivityTrackerOptions) {
  const eventsRef = useRef<IntegrityEvent[]>([]);
  const hiddenStartedAtRef = useRef<number | null>(null);
  const blurStartedAtRef = useRef<number | null>(null);
  const lastSizeRef = useRef<{ width: number; height: number } | null>(null);
  const onEventRef = useRef(onEventRecorded);

  useEffect(() => {
    onEventRef.current = onEventRecorded;
  }, [onEventRecorded]);

  const pushEvent = useCallback((event: IntegrityEvent) => {
    eventsRef.current.push(event);
    if (eventsRef.current.length > 200) {
      eventsRef.current = eventsRef.current.slice(eventsRef.current.length - 200);
    }
    onEventRef.current?.(event);
  }, []);

  const recordQuestionView = useCallback(
    (questionId: string) => {
      if (!active) return;
      pushEvent({
        type: "QUESTION_VIEW",
        at: new Date().toISOString(),
        questionId,
      });
    },
    [active, pushEvent]
  );

  const recordAnswerChange = useCallback(
    (questionId: string) => {
      if (!active) return;
      pushEvent({
        type: "ANSWER_CHANGE",
        at: new Date().toISOString(),
        questionId,
      });
    },
    [active, pushEvent]
  );

  const recordClipboardEvent = useCallback(
    (
      type: "COPY" | "CUT" | "PASTE",
      questionId?: string,
      pastedLength?: number
    ) => {
      if (!active) return;
      pushEvent({
        type,
        at: new Date().toISOString(),
        ...(questionId ? { questionId } : {}),
        ...(typeof pastedLength === "number" ? { pastedLength } : {}),
      });
    },
    [active, pushEvent]
  );

  const drainEvents = useCallback((): IntegrityEvent[] => {
    if (eventsRef.current.length === 0) return [];
    const copy = [...eventsRef.current];
    eventsRef.current = [];
    return copy;
  }, []);

  const requeueEvents = useCallback((failedEvents: IntegrityEvent[]) => {
    if (failedEvents.length === 0) return;
    const merged = [...failedEvents, ...eventsRef.current];
    eventsRef.current =
      merged.length > 200 ? merged.slice(merged.length - 200) : merged;
  }, []);

  useEffect(() => {
    if (!active || !attemptId || typeof window === "undefined") {
      return;
    }

    lastSizeRef.current = {
      width: window.innerWidth,
      height: window.innerHeight,
    };

    const handleVisibility = () => {
      const now = Date.now();
      if (document.hidden) {
        hiddenStartedAtRef.current = now;
        pushEvent({
          type: "TAB_HIDDEN",
          at: new Date(now).toISOString(),
        });
      } else {
        const awaySeconds = hiddenStartedAtRef.current
          ? Math.max(0, Math.round((now - hiddenStartedAtRef.current) / 1000))
          : 0;
        hiddenStartedAtRef.current = null;
        pushEvent({
          type: "TAB_VISIBLE",
          at: new Date(now).toISOString(),
          awaySeconds,
        });
      }
    };

    const handleBlur = () => {
      if (document.hidden) return;
      const now = Date.now();
      blurStartedAtRef.current = now;
      pushEvent({
        type: "WINDOW_BLUR",
        at: new Date(now).toISOString(),
      });
    };

    const handleFocus = () => {
      if (!blurStartedAtRef.current) return;
      const now = Date.now();
      const awaySeconds = Math.max(
        0,
        Math.round((now - blurStartedAtRef.current) / 1000)
      );
      blurStartedAtRef.current = null;
      pushEvent({
        type: "WINDOW_FOCUS",
        at: new Date(now).toISOString(),
        awaySeconds,
      });
    };

    const handleResize = () => {
      const prev = lastSizeRef.current;
      const width = window.innerWidth;
      const height = window.innerHeight;
      if (!prev) {
        lastSizeRef.current = { width, height };
        return;
      }
      const widthDrop = (prev.width - width) / Math.max(1, prev.width);
      const heightDrop = (prev.height - height) / Math.max(1, prev.height);
      if (widthDrop > 0.25 || heightDrop > 0.25) {
        pushEvent({
          type: "WINDOW_RESIZE",
          at: new Date().toISOString(),
          detail: `${prev.width}x${prev.height} -> ${width}x${height}`,
        });
      }
      lastSizeRef.current = { width, height };
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("resize", handleResize);

    let channel: BroadcastChannel | null = null;
    if ("BroadcastChannel" in window) {
      channel = new BroadcastChannel(`exam_lock_${attemptId}`);
      channel.postMessage({ type: "TAB_OPENED", at: Date.now() });
      channel.onmessage = (msg) => {
        if (msg.data?.type === "TAB_OPENED") {
          pushEvent({
            type: "CONCURRENT_TAB",
            at: new Date().toISOString(),
            detail: "Duplicate exam tab detected in same browser.",
          });
        }
      };
    }

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("resize", handleResize);
      channel?.close();
    };
  }, [active, attemptId, pushEvent]);

  return {
    recordQuestionView,
    recordAnswerChange,
    recordClipboardEvent,
    drainEvents,
    requeueEvents,
  };
}
