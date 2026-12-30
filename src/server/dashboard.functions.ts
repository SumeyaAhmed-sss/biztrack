import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { logActivity } from "./activity";
import { actorOf, ownerMiddleware } from "./middleware";
import {
  addEquityEntry,
  deleteEquityEntry,
  getDashboard,
  listEquity,
  setupProgress,
} from "./services/dashboard";
import { PERIODS, equitySchema } from "./dashboard.schemas";

export const getDashboardFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(z.object({ period: z.enum(PERIODS) }))
  .handler(({ data, context }) => getDashboard(actorOf(context), data.period));

export const addEquityEntryFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(equitySchema)
  .handler(async ({ data, context }) => {
    const id = await addEquityEntry(actorOf(context), data);
    await logActivity(context.user, `equity.${data.type}`, { id, amount: data.amount });
    return { id };
  });

export const listEquityFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .handler(({ context }) => listEquity(actorOf(context)));

export const deleteEquityEntryFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(z.object({ id: z.number().int().positive() }))
  .handler(async ({ data, context }) => {
    const e = await deleteEquityEntry(actorOf(context), data.id);
    await logActivity(context.user, "equity.deleted", { id: e.id, type: e.type, amount: e.amount });
  });

export const getSetupFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .handler(({ context }) => setupProgress(actorOf(context)));
