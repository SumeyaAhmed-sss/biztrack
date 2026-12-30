import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { admin } from "better-auth/plugins/admin";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { eq } from "drizzle-orm";

import { db } from "#/db";
import { account, session, user, verification } from "#/db/schema";
import { env } from "#/env";
import { sendMail } from "#/server/mailer";
import { hashPassword, verifyPassword } from "#/server/password";

export const SESSION_IDLE_SECONDS = 30 * 60; // NFR-10: log out after 30 min idle
export const MAX_FAILED_LOGINS = 5; // NFR-11
export const LOCKOUT_MINUTES = 15;

const SIGN_IN_PATH = "/sign-in/email";

function emailFromBody(body: unknown): string | null {
  if (body && typeof body === "object" && "email" in body && typeof body.email === "string") {
    return body.email.toLowerCase().trim();
  }
  return null;
}

/**
 * Origins allowed to call /api/auth from the browser. Besides BETTER_AUTH_URL
 * (always trusted), accept the same port on localhost/127.0.0.1 and anything
 * listed in TRUSTED_ORIGINS — otherwise opening the app via 127.0.0.1 or a LAN
 * IP makes browser auth calls (sign-out, password change) fail with 403.
 */
function trustedOrigins(): string[] {
  const base = new URL(env().BETTER_AUTH_URL);
  const out = new Set<string>([base.origin]);
  if (base.hostname === "localhost" || base.hostname === "127.0.0.1") {
    out.add(`${base.protocol}//localhost${base.port ? `:${base.port}` : ""}`);
    out.add(`${base.protocol}//127.0.0.1${base.port ? `:${base.port}` : ""}`);
  }
  for (const o of (env().TRUSTED_ORIGINS ?? "").split(",")) {
    const v = o.trim();
    if (v) out.add(new URL(v).origin);
  }
  // Preview deployments are opened on their own vercel.app addresses.
  if (process.env.VERCEL_ENV === "preview")
    for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL])
      if (host) out.add(`https://${host}`);
  return [...out];
}

export const auth = betterAuth({
  secret: env().BETTER_AUTH_SECRET,
  baseURL: env().BETTER_AUTH_URL,
  trustedOrigins: trustedOrigins(),
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user, session, account, verification },
  }),
  advanced: {
    database: { generateId: () => crypto.randomUUID() },
  },
  emailAndPassword: {
    enabled: true,
    // Owners register through our own server fn (creates the business first).
    disableSignUp: true,
    minPasswordLength: 8,
    // PBKDF2: keeps existing accounts working (see src/server/password.ts)
    password: { hash: hashPassword, verify: verifyPassword },
    revokeSessionsOnPasswordReset: true,
    resetPasswordTokenExpiresIn: 60 * 60,
    sendResetPassword: async ({ user: u, url }) => {
      await sendMail({
        to: u.email,
        subject: "Reset your BizTrack password",
        text: `Hello ${u.name},\n\nUse this link to reset your password (valid for 1 hour):\n${url}\n\nIf you didn't request this, ignore this email.`,
      });
    },
  },
  session: {
    // Sliding 30-minute session: refreshed on activity, expires when idle.
    expiresIn: SESSION_IDLE_SECONDS,
    updateAge: 5 * 60,
  },
  user: {
    additionalFields: {
      businessId: { type: "number", required: false, input: false },
      phone: { type: "string", required: false },
      createdBy: { type: "string", required: false, input: false },
    },
  },
  hooks: {
    // Account lockout after repeated failed logins (NFR-11 / §5.3.3).
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== SIGN_IN_PATH) return;
      const email = emailFromBody(ctx.body);
      if (!email) return;
      const [u] = await db
        .select({ lockedUntil: user.lockedUntil })
        .from(user)
        .where(eq(user.email, email));
      if (u?.lockedUntil && u.lockedUntil > new Date()) {
        const minutes = Math.ceil((u.lockedUntil.getTime() - Date.now()) / 60_000);
        throw new APIError("FORBIDDEN", {
          code: "ACCOUNT_LOCKED",
          message: `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
        });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== SIGN_IN_PATH) return;
      const email = emailFromBody(ctx.body);
      if (!email) return;
      const returned = ctx.context.returned;
      const failed = isAPIError(returned) && returned.status === "UNAUTHORIZED";
      const [u] = await db
        .select({ id: user.id, failedLoginCount: user.failedLoginCount })
        .from(user)
        .where(eq(user.email, email));
      if (!u) return;
      if (failed) {
        const count = u.failedLoginCount + 1;
        await db
          .update(user)
          .set(
            count >= MAX_FAILED_LOGINS
              ? {
                  failedLoginCount: 0,
                  lockedUntil: new Date(Date.now() + LOCKOUT_MINUTES * 60_000),
                }
              : { failedLoginCount: count },
          )
          .where(eq(user.id, u.id));
      } else if (!isAPIError(returned)) {
        await db
          .update(user)
          .set({ failedLoginCount: 0, lockedUntil: null, lastActiveAt: new Date() })
          .where(eq(user.id, u.id));
      }
    }),
  },
  plugins: [
    admin({ defaultRole: "owner", adminRoles: ["admin"] }),
    // must be last: forwards Set-Cookie headers through TanStack Start
    tanstackStartCookies(),
  ],
});
