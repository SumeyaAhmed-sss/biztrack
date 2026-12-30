import { db } from "#/db";
import { errorLogs } from "#/db/schema";

import { AppError } from "./app-error";

/**
 * Record an unexpected error for the admin's error log (NFR-25/26).
 * User-facing AppErrors below 500 are expected and not logged. Never throws.
 */
export async function logError(
  source: string,
  err: unknown,
  context?: Record<string, unknown>,
  level: "error" | "warn" = "error",
): Promise<void> {
  if (err instanceof AppError && err.status < 500) return;
  const e = err instanceof Error ? err : new Error(String(err));
  try {
    await db.insert(errorLogs).values({
      level,
      source: source.slice(0, 128),
      message: e.message.slice(0, 2000) || "Unknown error",
      stack: e.stack?.slice(0, 8000) ?? null,
      context: context ?? null,
    });
  } catch (writeErr) {
    console.error("[error-log] could not record error", writeErr, "original:", e);
  }
}
