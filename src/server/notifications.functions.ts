import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { logActivity } from "./activity";
import { actorOf, ownerMiddleware } from "./middleware";
import { listNotifications, markNotificationsRead } from "./services/alerts";
import {
  createRecurring,
  deleteRecurring,
  listRecurring,
  recordRecurring,
  setRecurringActive,
  skipRecurring,
  updateRecurring,
} from "./services/recurring";
import { recordRecurringSchema, recurringSchema, skipRecurringSchema } from "./recurring.schemas";

const idSchema = z.object({ id: z.number().int().positive() });

// ---------------------------------------------------------------- notifications

export const listNotificationsFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .handler(({ context }) => listNotifications(actorOf(context)));

export const markNotificationsReadFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(z.object({ ids: z.array(z.number().int().positive()).max(100).or(z.literal("all")) }))
  .handler(({ data, context }) => markNotificationsRead(actorOf(context), data.ids));

// ---------------------------------------------------------------- recurring expenses

export const listRecurringFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .handler(({ context }) => listRecurring(actorOf(context)));

export const saveRecurringFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(recurringSchema.extend({ id: z.number().int().positive().optional() }))
  .handler(async ({ data, context }) => {
    const { id, ...values } = data;
    if (id) {
      await updateRecurring(actorOf(context), id, values);
      await logActivity(context.user, "recurring.updated", { id, name: values.name });
      return { id };
    }
    const newId = await createRecurring(actorOf(context), values);
    await logActivity(context.user, "recurring.created", { id: newId, name: values.name });
    return { id: newId };
  });

export const setRecurringActiveFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema.extend({ active: z.boolean() }))
  .handler(async ({ data, context }) => {
    const r = await setRecurringActive(actorOf(context), data.id, data.active);
    await logActivity(context.user, data.active ? "recurring.resumed" : "recurring.paused", {
      id: r.id,
      name: r.name,
    });
  });

export const deleteRecurringFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const r = await deleteRecurring(actorOf(context), data.id);
    await logActivity(context.user, "recurring.deleted", { id: r.id, name: r.name });
  });

export const recordRecurringFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(recordRecurringSchema)
  .handler(async ({ data, context }) => {
    const { id, ...paid } = data;
    const r = await recordRecurring(actorOf(context), id, undefined, paid);
    await logActivity(context.user, "recurring.recorded", {
      id,
      name: r.name,
      amount: paid.amount,
      expenseId: r.expenseId,
    });
    return r;
  });

export const skipRecurringFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(skipRecurringSchema)
  .handler(async ({ data, context }) => {
    const r = await skipRecurring(actorOf(context), data.id, data.dueDate);
    await logActivity(context.user, "recurring.skipped", { id: data.id, next: r.nextDueDate });
    return r;
  });
