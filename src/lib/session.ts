import type { UserRole } from "#/db/schema/auth";

/** Landing route for each role after sign-in. */
export function homeFor(role: UserRole): "/dashboard" | "/sales" | "/admin" {
  switch (role) {
    case "owner":
      return "/dashboard";
    case "cashier":
      return "/sales";
    case "admin":
      return "/admin";
  }
}

/** Extract a user-facing message from a server fn / fetch error. */
export function errorMessage(err: unknown, fallback = "Something went wrong."): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string") return err;
  return fallback;
}

/** Only allow same-site relative redirects (prevents open redirects). */
export function safeRedirect(target: unknown): string | undefined {
  return typeof target === "string" && target.startsWith("/") && !target.startsWith("//")
    ? target
    : undefined;
}
