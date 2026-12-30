import type { UserRole } from "#/db/schema/auth";

import { AppError } from "../app-error";

/** The signed-in business user performing an action. */
export type Actor = { id: string; role: UserRole; businessId: number };

/** Defense in depth: services re-check role even though middleware already did. */
export function requireOwner(actor: Actor): void {
  if (actor.role !== "owner") throw new AppError("Only the business owner can do this.", 403);
}

export function notFound(what: string): never {
  throw new AppError(`${what} not found.`, 404);
}
