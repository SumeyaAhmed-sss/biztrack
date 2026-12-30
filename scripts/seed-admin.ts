/**
 * Create the platform administrator (there is no public admin registration).
 *   pnpm db:seed
 * Uses DATABASE_URL and ADMIN_EMAIL / ADMIN_PASSWORD from .env.local.
 * Safe to run repeatedly: an existing admin is left untouched.
 */
import { eq } from "drizzle-orm";

import { db, pool } from "../src/db/index.ts";
import { account, user } from "../src/db/schema/index.ts";
import { hashPassword } from "../src/server/password.ts";

const email = process.env.ADMIN_EMAIL?.toLowerCase().trim();
const password = process.env.ADMIN_PASSWORD;
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 8)
  throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD (min 8 chars) in .env.local");

const hash = await hashPassword(password);
const created = await db.transaction(async (tx) => {
  const [existing] = await tx.select({ id: user.id }).from(user).where(eq(user.email, email));
  if (existing) return false;
  const id = crypto.randomUUID();
  await tx
    .insert(user)
    .values({ id, name: "System Administrator", email, emailVerified: true, role: "admin" });
  await tx.insert(account).values({
    id: crypto.randomUUID(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: hash,
  });
  return true;
});
console.info(
  created
    ? `Admin ${email} created. Sign in at /login`
    : `${email} already exists; nothing was changed.`,
);
await pool.end();
