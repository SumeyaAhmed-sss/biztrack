import { createMiddleware, createServerOnlyFn } from "@tanstack/react-start";
import { getRequestHeaders, setResponseStatus } from "@tanstack/react-start/server";

import type { UserRole } from "#/db/schema";
import { auth } from "#/lib/auth";

import { AppError } from "./app-error";

export { AppError };

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  phone: string | null;
  businessId: number | null;
};

export const loadCurrentUser = createServerOnlyFn(async (): Promise<CurrentUser | null> => {
  const s = await auth.api.getSession({ headers: getRequestHeaders() });
  if (!s || s.user.banned) return null;
  return {
    id: s.user.id,
    name: s.user.name,
    email: s.user.email,
    role: (s.user.role ?? "owner") as UserRole,
    phone: (s.user.phone as string | null | undefined) ?? null,
    businessId: (s.user.businessId as number | null | undefined) ?? null,
  };
});

/** Any signed-in user. */
export const authMiddleware = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const user = await loadCurrentUser();
  if (!user) {
    setResponseStatus(401);
    throw new AppError("Your session has expired. Please sign in again.", 401);
  }
  return next({ context: { user } });
});

/** Owner or cashier of a business; exposes `businessId` for tenant scoping (NFR-12). */
export const businessMiddleware = createMiddleware({ type: "function" })
  .middleware([authMiddleware])
  .server(async ({ next, context }) => {
    const { user } = context;
    if (user.role === "admin" || user.businessId == null) {
      setResponseStatus(403);
      throw new AppError("No business account.", 403);
    }
    return next({ context: { businessId: user.businessId } });
  });

/** Owner-only actions. Cashiers get 403 (TC-05). */
export const ownerMiddleware = createMiddleware({ type: "function" })
  .middleware([businessMiddleware])
  .server(async ({ next, context }) => {
    if (context.user.role !== "owner") {
      setResponseStatus(403);
      throw new AppError("Only the business owner can do this.", 403);
    }
    return next();
  });

/** Platform administrators. */
export const adminMiddleware = createMiddleware({ type: "function" })
  .middleware([authMiddleware])
  .server(async ({ next, context }) => {
    if (context.user.role !== "admin") {
      setResponseStatus(403);
      throw new AppError("Administrator access required.", 403);
    }
    return next();
  });

/** Build a service-layer actor from business middleware context. */
export function actorOf(context: { user: CurrentUser; businessId: number }) {
  return { id: context.user.id, role: context.user.role, businessId: context.businessId };
}
