import type { UserRole } from "#/db/schema/auth";
import { auth } from "#/lib/auth";

import type { Actor } from "./services/actor";

/** Resolve the business actor behind a raw HTTP request (server routes), or null. */
export async function actorFromRequest(request: Request): Promise<Actor | null> {
  const s = await auth.api.getSession({ headers: request.headers });
  if (!s || s.user.banned) return null;
  const businessId = s.user.businessId as number | null | undefined;
  const role = (s.user.role ?? "owner") as UserRole;
  if (!businessId || role === "admin") return null;
  return { id: s.user.id, role, businessId };
}

/** Plain-text error response for server routes. */
export function httpError(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
