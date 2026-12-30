import { and, eq } from "drizzle-orm";

import { db } from "#/db";
import { account, session, user } from "#/db/schema";

import { AppError } from "../app-error";
import { hashPassword } from "../password";
import { type Actor, requireOwner } from "./actor";

export async function findCashier(businessId: number, id: string) {
  const [c] = await db
    .select({ id: user.id, name: user.name, email: user.email })
    .from(user)
    .where(and(eq(user.id, id), eq(user.businessId, businessId), eq(user.role, "cashier")));
  if (!c) throw new AppError("Cashier not found.", 404);
  return c;
}

/** Give a cashier a new password. Signs them out everywhere and lifts a login lockout. */
export async function resetCashierPassword(actor: Actor, id: string, password: string) {
  requireOwner(actor);
  const c = await findCashier(actor.businessId, id);
  const hash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(account)
      .set({ password: hash })
      .where(and(eq(account.userId, c.id), eq(account.providerId, "credential")))
      .returning({ id: account.id });
    if (updated.length === 0) throw new AppError("This cashier has no password sign-in.");
    await tx.update(user).set({ failedLoginCount: 0, lockedUntil: null }).where(eq(user.id, c.id));
    await tx.delete(session).where(eq(session.userId, c.id));
  });
  return c;
}
