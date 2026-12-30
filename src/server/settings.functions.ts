import { createServerFn } from "@tanstack/react-start";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db";
import { businesses, user } from "#/db/schema";
import { NOTIFICATION_TYPES } from "#/domain/notifications";

import { logActivity } from "./activity";
import { businessSchema, profileSchema } from "./auth.schemas";
import { actorOf, authMiddleware, ownerMiddleware } from "./middleware";
import { setNotificationType } from "./services/alerts";
import { currencyLocked, updateBusiness } from "./services/business";

export const updateProfileFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(profileSchema)
  .handler(async ({ data, context }) => {
    await db
      .update(user)
      .set({ name: data.name, phone: data.phone || null })
      .where(eq(user.id, context.user.id));
    await logActivity(context.user, "settings.profile_updated");
  });

export const updateBusinessFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(businessSchema)
  .handler(async ({ data, context }) => {
    await updateBusiness(actorOf(context), data);
    await logActivity(context.user, "settings.business_updated", data);
  });

export const getBusinessSettingsFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .handler(async ({ context }) => {
    const [[b], locked] = await Promise.all([
      db
        .select({ emailAlerts: businesses.emailAlerts, mutedAlerts: businesses.mutedAlerts })
        .from(businesses)
        .where(eq(businesses.id, context.businessId)),
      currencyLocked(context.businessId),
    ]);
    return {
      emailAlerts: b?.emailAlerts ?? true,
      mutedAlerts: b?.mutedAlerts ?? [],
      currencyLocked: locked,
    };
  });

export const setEmailAlertsFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(z.object({ enabled: z.boolean() }))
  .handler(async ({ data, context }) => {
    await db
      .update(businesses)
      .set({ emailAlerts: data.enabled })
      .where(eq(businesses.id, context.businessId));
    await logActivity(context.user, "settings.email_alerts", { enabled: data.enabled });
  });

export const setNotificationTypeFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(z.object({ type: z.enum(NOTIFICATION_TYPES), enabled: z.boolean() }))
  .handler(async ({ data, context }) => {
    await setNotificationType(actorOf(context), data.type, data.enabled);
    await logActivity(context.user, "settings.notification_type", data);
  });
