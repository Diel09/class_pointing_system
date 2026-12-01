/**
 * Generates a cryptographically random temporary password using an unambiguous
 * alphanumeric + symbol charset. Safe for both browser and Node.js runtimes.
 */
export function generateTemporaryPassword(length = 12): string {
  const charset =
    "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => charset[b % charset.length]).join("");
}
