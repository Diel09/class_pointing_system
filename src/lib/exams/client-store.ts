import type { IntegrityEvent } from "@/lib/validations/exams";

const DB_NAME = "classpulse_exam_db";
const STORE_NAME = "attempt_drafts";

export interface LocalExamDraft {
  attemptId: string;
  attemptToken: string;
  draftAnswers: Record<string, unknown>;
  pendingEvents: IntegrityEvent[];
  dirty: boolean;
  updatedAt: number;
}

function openExamDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "attemptId" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Reads locally buffered exam answers and unsynced integrity events from IndexedDB.
 */
export async function getLocalExamDraft(
  attemptId: string
): Promise<LocalExamDraft | null> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return null;
  }
  try {
    const db = await openExamDb();
    return await new Promise<LocalExamDraft | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(attemptId);
      req.onsuccess = () => {
        const res = req.result as LocalExamDraft | undefined;
        resolve(res ?? null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

/**
 * Persists exam draft answers and pending activity events locally in IndexedDB.
 */
export async function saveLocalExamDraft(
  draft: LocalExamDraft
): Promise<void> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return;
  }
  try {
    const db = await openExamDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(draft);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Graceful no-op in restricted/private browser contexts
  }
}

/**
 * Clears locally cached draft state after successful exam submission.
 */
export async function deleteLocalExamDraft(attemptId: string): Promise<void> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return;
  }
  try {
    const db = await openExamDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.delete(attemptId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // No-op
  }
}
