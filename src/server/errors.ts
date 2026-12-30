import { isAPIError } from "better-auth/api";
import { z } from "zod";

import { AppError } from "./app-error";

/**
 * A server fn's failed input check throws an Error whose message is the JSON list of zod
 * issues. Their messages are written for users; null if it is any other error.
 */
function inputProblems(message: string): string | null {
  if (!message.startsWith("[")) return null;
  try {
    const issues = z
      .array(z.object({ code: z.string(), path: z.array(z.unknown()), message: z.string().min(1) }))
      .min(1)
      .safeParse(JSON.parse(message));
    return issues.success ? [...new Set(issues.data.map((i) => i.message))].join(". ") : null;
  } catch {
    return null;
  }
}

/** Convert Better Auth / input / unknown errors into user-safe AppErrors. */
export function toAppError(
  err: unknown,
  fallback = "Something went wrong. Please try again.",
): AppError {
  if (err instanceof AppError) return err;
  if (isAPIError(err)) {
    const status = typeof err.statusCode === "number" ? err.statusCode : 400;
    return new AppError(err.body?.message ?? err.message ?? fallback, status);
  }
  const problems = err instanceof Error ? inputProblems(err.message) : null;
  if (problems) return new AppError(problems);
  console.error(err);
  return new AppError(fallback, 500);
}
