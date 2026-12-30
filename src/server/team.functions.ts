import { createServerFn } from "@tanstack/react-start";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db";
import { activityLogs, session, user } from "#/db/schema";
import { auth } from "#/lib/auth";

import { logActivity } from "./activity";
import { createCashierSchema, resetCashierPasswordSchema } from "./auth.schemas";
import { toAppError } from "./errors";
import { actorOf, ownerMiddleware } from "./middleware";
import { findCashier, resetCashierPassword } from "./services/team";

export const listCashiersFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .handler(async ({ context }) => {
    return db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        banned: user.banned,
        lastActiveAt: user.lastActiveAt,
        createdAt: user.createdAt,
      })
      .from(user)
      .where(and(eq(user.businessId, context.businessId), eq(user.role, "cashier")))
      .orderBy(desc(user.createdAt));
  });

export const createCashierFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(createCashierSchema)
  .handler(async ({ data, context }) => {
    try {
      const res = await auth.api.createUser({
        body: {
          email: data.email,
          password: data.password,
          name: data.name,
          role: "cashier" as "user",
          data: {
            businessId: context.businessId,
            phone: data.phone || null,
            createdBy: context.user.id,
          },
        },
      });
      await logActivity(context.user, "team.cashier_created", {
        cashierId: res.user.id,
        email: data.email,
      });
      return { id: res.user.id };
    } catch (err) {
      throw toAppError(err);
    }
  });

export const setCashierDisabledFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(z.object({ id: z.string(), disabled: z.boolean() }))
  .handler(async ({ data, context }) => {
    const c = await findCashier(context.businessId, data.id);
    await db.transaction(async (tx) => {
      await tx
        .update(user)
        .set({ banned: data.disabled, banReason: data.disabled ? "Disabled by owner" : null })
        .where(eq(user.id, c.id));
      // end any active sessions immediately
      if (data.disabled) await tx.delete(session).where(eq(session.userId, c.id));
    });
    await logActivity(
      context.user,
      data.disabled ? "team.cashier_disabled" : "team.cashier_enabled",
      { cashierId: c.id, email: c.email },
    );
  });

export const resetCashierPasswordFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(resetCashierPasswordSchema)
  .handler(async ({ data, context }) => {
    const c = await resetCashierPassword(actorOf(context), data.id, data.password);
    await logActivity(context.user, "team.cashier_password_reset", {
      cashierId: c.id,
      email: c.email,
    });
  });

export const deleteCashierFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data, context }) => {
    const c = await findCashier(context.businessId, data.id);
    // sessions + accounts cascade; activity logs are kept for audit
    await db.delete(user).where(eq(user.id, c.id));
    await logActivity(context.user, "team.cashier_deleted", { cashierId: c.id, email: c.email });
  });

const activityQuery = z.object({
  actorId: z.string().optional(),
  page: z.number().int().min(1).default(1),
});

export const PAGE_SIZE = 25;

/** Activity of the business's users (owner sees all cashier activity). */
export const listActivityFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(activityQuery)
  .handler(async ({ data, context }) => {
    const members = await db
      .select({ id: user.id, name: user.name, role: user.role })
      .from(user)
      .where(eq(user.businessId, context.businessId));
    const names = new Map(members.map((m) => [m.id, m.name]));

    const where = and(
      eq(activityLogs.businessId, context.businessId),
      data.actorId ? eq(activityLogs.actorId, data.actorId) : undefined,
    );
    const rows = await db
      .select()
      .from(activityLogs)
      .where(where)
      .orderBy(desc(activityLogs.createdAt), desc(activityLogs.id))
      .limit(PAGE_SIZE + 1)
      .offset((data.page - 1) * PAGE_SIZE);

    return {
      members: members.filter((m) => m.role === "cashier"),
      hasMore: rows.length > PAGE_SIZE,
      items: rows.slice(0, PAGE_SIZE).map((r) => ({
        id: r.id,
        action: r.action,
        details: (r.details ?? null) as Record<string, string | number | boolean | null> | null,
        actorName: r.actorId ? (names.get(r.actorId) ?? "Deleted user") : "System",
        actorRole: r.actorRole,
        ip: r.ip,
        createdAt: r.createdAt,
      })),
    };
  });
