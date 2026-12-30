import { createServerOnlyFn } from "@tanstack/react-start";
import { getRequestIP } from "@tanstack/react-start/server";

import { db } from "#/db";
import { activityLogs } from "#/db/schema";

import type { CurrentUser } from "./middleware";

/** Append an audit-trail entry. Never throws — logging must not break the action. */
export const logActivity = createServerOnlyFn(
  async (
    actor: Pick<CurrentUser, "id" | "role" | "businessId"> | null,
    action: string,
    details?: Record<string, unknown>,
  ): Promise<void> => {
    try {
      let ip: string | undefined;
      try {
        ip = getRequestIP({ xForwardedFor: true }) ?? undefined;
      } catch {
        // called outside a request (worker/scripts)
      }
      await db.insert(activityLogs).values({
        businessId: actor?.businessId ?? null,
        actorId: actor?.id ?? null,
        actorRole: actor?.role ?? null,
        action,
        details: details ?? null,
        ip,
      });
    } catch (err) {
      console.error("[activity] failed to log", action, err);
    }
  },
);
