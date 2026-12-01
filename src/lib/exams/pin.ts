import { createHmac, timingSafeEqual } from "crypto";
import { getServerEnv } from "@/lib/env";

/**
 * Hashes an optional Exam PIN using HMAC-SHA256 keyed by AUTH_SECRET and examId
 * for sub-millisecond verification under 200-student concurrent exam starts.
 */
export function hashExamPin(examId: string, pin: string): string {
  const env = getServerEnv();
  return createHmac("sha256", env.AUTH_SECRET)
    .update(`exam-pin:${examId}:${pin.trim()}`)
    .digest("hex");
}

/**
 * Constant-time verification of a student-supplied Exam PIN against its stored hash.
 */
export function verifyExamPin(
  examId: string,
  pin: string,
  storedHash: string
): boolean {
  const actual = hashExamPin(examId, pin);
  const actualBuf = Buffer.from(actual, "utf8");
  const expectedBuf = Buffer.from(storedHash, "utf8");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(actualBuf, expectedBuf);
}

/**
 * Fisher-Yates shuffle returning a new shuffled array.
 */
export function shuffleArray<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}
