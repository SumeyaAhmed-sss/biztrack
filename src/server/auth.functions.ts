import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { eq } from "drizzle-orm";

import { db } from "#/db";
import { PREDEFINED_CATEGORIES, businesses, categories, user } from "#/db/schema";
import { auth } from "#/lib/auth";

import { logActivity } from "./activity";
import { getSetting } from "./services/settings";
import { registerSchema, signInSchema } from "./auth.schemas";
import { toAppError } from "./errors";
import { AppError, loadCurrentUser } from "./middleware";

export type SessionInfo = {
  user: NonNullable<Awaited<ReturnType<typeof loadCurrentUser>>>;
  business: { id: number; name: string; currency: string } | null;
};

/** Current user + business, or null when signed out. Used by route guards. */
export const getSessionFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<SessionInfo | null> => {
    const u = await loadCurrentUser();
    if (!u) return null;
    let business: SessionInfo["business"] = null;
    if (u.businessId != null) {
      const [b] = await db
        .select({ id: businesses.id, name: businesses.name, currency: businesses.currency })
        .from(businesses)
        .where(eq(businesses.id, u.businessId));
      business = b ?? null;
    }
    return { user: u, business };
  },
);

/** Register a business owner: creates the business, default categories and the owner, then signs in. */
export const registerOwnerFn = createServerFn({ method: "POST" })
  .validator(registerSchema)
  .handler(async ({ data }) => {
    const [existing] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, data.email));
    if (existing) throw new AppError("An account with this email already exists.");

    const emailAlerts = (await getSetting("notifications")).emailAlertsDefault;
    const businessId = await db.transaction(async (tx) => {
      const [b] = await tx
        .insert(businesses)
        .values({ name: data.businessName, currency: data.currency, emailAlerts })
        .returning({ id: businesses.id });
      await tx
        .insert(categories)
        .values(PREDEFINED_CATEGORIES.map((c) => ({ ...c, businessId: b.id, isPredefined: true })));
      return b.id;
    });

    let ownerId: string;
    try {
      const res = await auth.api.createUser({
        body: {
          email: data.email,
          password: data.password,
          name: data.name,
          role: "owner" as "user",
          data: { businessId, phone: data.phone },
        },
      });
      ownerId = res.user.id;
    } catch (err) {
      // compensate: no orphan business without an owner
      await db.delete(businesses).where(eq(businesses.id, businessId));
      throw toAppError(err);
    }

    await logActivity({ id: ownerId, role: "owner", businessId }, "auth.register", {
      businessName: data.businessName,
    });

    try {
      await auth.api.signInEmail({
        body: { email: data.email, password: data.password },
        headers: getRequestHeaders(),
      });
    } catch (err) {
      throw toAppError(err);
    }
    return { role: "owner" as const };
  });

/**
 * Sign in on the single /login page (owners, cashiers and administrators);
 * the client then sends each role to its home page.
 */
export const signInFn = createServerFn({ method: "POST" })
  .validator(signInSchema)
  .handler(async ({ data }) => {
    const [u] = await db
      .select({ id: user.id, role: user.role, businessId: user.businessId })
      .from(user)
      .where(eq(user.email, data.email));

    try {
      await auth.api.signInEmail({
        body: { email: data.email, password: data.password },
        headers: getRequestHeaders(),
      });
    } catch (err) {
      const e = toAppError(err);
      if (e.status === 401) e.message = "Invalid email or password.";
      if (e.message.toLowerCase().includes("banned"))
        e.message = "This account has been disabled. Contact your business owner or support.";
      throw e;
    }

    if (u) await logActivity({ id: u.id, role: u.role, businessId: u.businessId }, "auth.login");
    return { role: u?.role ?? "owner" };
  });

/**
 * Sign out on the server: deletes the session and clears the cookies.
 * Used instead of the browser auth client so it works from any address the
 * app is opened on.
 */
export const signOutFn = createServerFn({ method: "POST" }).handler(async () => {
  const u = await loadCurrentUser();
  try {
    await auth.api.signOut({ headers: getRequestHeaders() });
  } catch (err) {
    throw toAppError(err, "Could not sign out. Please try again.");
  }
  if (u) await logActivity({ id: u.id, role: u.role, businessId: u.businessId }, "auth.logout");
  return { ok: true };
});
