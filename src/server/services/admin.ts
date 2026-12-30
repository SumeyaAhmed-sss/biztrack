import { subDays } from "date-fns";
import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  ilike,
  like,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { db } from "#/db";
import {
  activityLogs,
  businesses,
  creditSales,
  errorLogs,
  expenses,
  revenues,
  session,
  user,
} from "#/db/schema";

import { AppError } from "../app-error";
import { prefixSize } from "../storage";

/** The signed-in platform administrator. */
export type AdminActor = { id: string; role: string };

export function requireAdmin(a: AdminActor) {
  if (a.role !== "admin") throw new AppError("Administrator access required.", 403);
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
export const ADMIN_PAGE_SIZE = 25;
const ACTIVE_DAYS = 30;
const ADMIN_BAN_REASON = "Disabled by administrator";

// ---------------------------------------------------------------- owners

export async function listOwners(admin: AdminActor, opts: { q?: string; page?: number }) {
  requireAdmin(admin);
  const page = opts.page ?? 1;
  const cashiers = db
    .select({ businessId: user.businessId, n: count().as("cashier_count") })
    .from(user)
    .where(eq(user.role, "cashier"))
    .groupBy(user.businessId)
    .as("c");
  const where = and(
    eq(user.role, "owner"),
    opts.q
      ? or(
          ilike(user.name, `%${likeEscape(opts.q)}%`),
          ilike(user.email, `%${likeEscape(opts.q)}%`),
          ilike(businesses.name, `%${likeEscape(opts.q)}%`),
        )
      : undefined,
  );
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        banned: user.banned,
        banReason: user.banReason,
        lockedUntil: user.lockedUntil,
        lastActiveAt: user.lastActiveAt,
        createdAt: user.createdAt,
        businessId: businesses.id,
        businessName: businesses.name,
        cashiers: sql<number>`coalesce(${cashiers.n}, 0)`.mapWith(Number),
      })
      .from(user)
      .leftJoin(businesses, eq(businesses.id, user.businessId))
      .leftJoin(cashiers, eq(cashiers.businessId, user.businessId))
      .where(where)
      .orderBy(desc(user.createdAt))
      .limit(ADMIN_PAGE_SIZE + 1)
      .offset((page - 1) * ADMIN_PAGE_SIZE),
    db
      .select({ total: count() })
      .from(user)
      .leftJoin(businesses, eq(businesses.id, user.businessId))
      .where(where),
  ]);
  const now = new Date();
  return {
    items: rows.slice(0, ADMIN_PAGE_SIZE).map((r) => ({
      ...r,
      banned: Boolean(r.banned),
      locked: Boolean(r.lockedUntil && r.lockedUntil > now),
    })),
    total,
    hasMore: rows.length > ADMIN_PAGE_SIZE,
  };
}

async function getOwner(id: string) {
  const [o] = await db
    .select()
    .from(user)
    .where(and(eq(user.id, id), eq(user.role, "owner")));
  if (!o) throw new AppError("Business owner not found.", 404);
  return o;
}

/**
 * Disable (suspend) or re-enable a business owner. Disabling also suspends the
 * business's cashiers and signs everyone out; enabling restores only cashiers
 * that the admin suspended (not ones the owner disabled themselves).
 */
export async function setOwnerDisabled(
  admin: AdminActor,
  ownerId: string,
  disabled: boolean,
  reason?: string,
) {
  requireAdmin(admin);
  const o = await getOwner(ownerId);
  if (disabled && !reason?.trim()) throw new AppError("Give a reason for disabling this account.");
  if (disabled) {
    const banReason = `${ADMIN_BAN_REASON}: ${reason?.trim()}`.slice(0, 500);
    await db.transaction(async (tx) => {
      await tx.update(user).set({ banned: true, banReason }).where(eq(user.id, o.id));
      if (o.businessId != null)
        await tx
          .update(user)
          .set({ banned: true, banReason })
          .where(
            and(
              eq(user.businessId, o.businessId),
              eq(user.role, "cashier"),
              or(eq(user.banned, false), isNull(user.banned)),
            ),
          );
      const everyone = tx
        .select({ id: user.id })
        .from(user)
        .where(o.businessId != null ? eq(user.businessId, o.businessId) : eq(user.id, o.id));
      await tx.delete(session).where(inArray(session.userId, everyone));
    });
  } else {
    const restore = and(
      o.businessId != null ? eq(user.businessId, o.businessId) : eq(user.id, o.id),
      like(user.banReason, `${ADMIN_BAN_REASON}%`),
    );
    await db.update(user).set({ banned: false, banReason: null }).where(restore);
  }
  return o;
}

/** Email the owner a password-reset link, unlock the account and sign them out. */
export async function sendOwnerPasswordReset(
  admin: AdminActor,
  ownerId: string,
  requestReset: (email: string) => Promise<void>,
) {
  requireAdmin(admin);
  const o = await getOwner(ownerId);
  await db.update(user).set({ failedLoginCount: 0, lockedUntil: null }).where(eq(user.id, o.id));
  await db.delete(session).where(eq(session.userId, o.id));
  await requestReset(o.email);
  return o;
}

// ---------------------------------------------------------------- analytics

/** Size of the database in bytes. */
async function databaseSize(): Promise<number> {
  const r = await db.execute<{ bytes: string }>(
    sql`select pg_database_size(current_database()) as bytes`,
  );
  return Number(r.rows[0]?.bytes ?? 0);
}

/** Platform usage. Counts only — admins never see business finances. */
export async function systemAnalytics(admin: AdminActor, now = new Date()) {
  requireAdmin(admin);
  const since = subDays(now, ACTIVE_DAYS);
  const [
    [biz],
    roles,
    [active],
    [newBiz],
    [disabled],
    [tx],
    [loans],
    [errors],
    dbBytes,
    uploadBytes,
    backupBytes,
  ] = await Promise.all([
    db.select({ n: count() }).from(businesses),
    db.select({ role: user.role, n: count() }).from(user).groupBy(user.role),
    db
      .select({ n: count() })
      .from(user)
      .where(and(isNotNull(user.lastActiveAt), gte(user.lastActiveAt, since))),
    db.select({ n: count() }).from(businesses).where(gte(businesses.createdAt, since)),
    db.select({ n: count() }).from(user).where(eq(user.banned, true)),
    Promise.all([
      db.select({ n: count() }).from(revenues),
      db.select({ n: count() }).from(expenses),
    ]).then(([[r], [e]]) => [{ n: r.n + e.n }]),
    db.select({ n: count() }).from(creditSales),
    db
      .select({ n: count() })
      .from(errorLogs)
      .where(gte(errorLogs.createdAt, subDays(now, 1))),
    databaseSize(),
    prefixSize("receipts/"),
    prefixSize("backups/"),
  ]);
  const byRole = (r: string) => roles.find((x) => x.role === r)?.n ?? 0;
  return {
    businesses: biz.n,
    owners: byRole("owner"),
    cashiers: byRole("cashier"),
    admins: byRole("admin"),
    activeUsers30d: active.n,
    newBusinesses30d: newBiz.n,
    disabledUsers: disabled.n,
    transactions: tx.n,
    creditSales: loans.n,
    errors24h: errors.n,
    storage: { database: dbBytes, uploads: uploadBytes, backups: backupBytes },
  };
}

// ---------------------------------------------------------------- logs

/** Actions whose details may include money — hidden from administrators. */
const FINANCIAL_PREFIXES = [
  "expense.",
  "revenue.",
  "sale.",
  "credit.",
  "equity.",
  "payment.",
  "recurring.",
  "stock.",
  "product.",
  "receipts.",
  "report.",
  "customer.",
  "supplier.",
];
const isFinancial = (action: string) => FINANCIAL_PREFIXES.some((p) => action.startsWith(p));

export type LogFilters = {
  from?: string; // YYYY-MM-DD (UTC day)
  to?: string;
  type?: string; // action prefix, e.g. "auth" or "admin"
  q?: string;
  page?: number;
};

const dayStart = (d: string) => new Date(`${d}T00:00:00Z`);
const dayEnd = (d: string) => new Date(`${d}T23:59:59.999Z`);

export async function listActivityLogs(admin: AdminActor, f: LogFilters) {
  requireAdmin(admin);
  const page = f.page ?? 1;
  const rows = await db
    .select({
      id: activityLogs.id,
      action: activityLogs.action,
      actorRole: activityLogs.actorRole,
      actorName: user.name,
      actorEmail: user.email,
      businessName: businesses.name,
      ip: activityLogs.ip,
      details: activityLogs.details,
      createdAt: activityLogs.createdAt,
    })
    .from(activityLogs)
    .leftJoin(user, eq(user.id, activityLogs.actorId))
    .leftJoin(businesses, eq(businesses.id, activityLogs.businessId))
    .where(
      and(
        f.from ? gte(activityLogs.createdAt, dayStart(f.from)) : undefined,
        f.to ? lte(activityLogs.createdAt, dayEnd(f.to)) : undefined,
        f.type ? like(activityLogs.action, `${likeEscape(f.type)}.%`) : undefined,
        f.q
          ? or(
              ilike(user.email, `%${likeEscape(f.q)}%`),
              ilike(user.name, `%${likeEscape(f.q)}%`),
              ilike(businesses.name, `%${likeEscape(f.q)}%`),
            )
          : undefined,
      ),
    )
    .orderBy(desc(activityLogs.createdAt), desc(activityLogs.id))
    .limit(ADMIN_PAGE_SIZE + 1)
    .offset((page - 1) * ADMIN_PAGE_SIZE);
  return {
    items: rows.slice(0, ADMIN_PAGE_SIZE).map(({ details, ...r }) => ({
      ...r,
      // spec: admins must not see users' financial data
      details: isFinancial(r.action) || details == null ? null : JSON.stringify(details),
    })),
    hasMore: rows.length > ADMIN_PAGE_SIZE,
  };
}

export async function listErrorLogs(
  admin: AdminActor,
  f: { from?: string; to?: string; level?: "error" | "warn"; q?: string; page?: number },
) {
  requireAdmin(admin);
  const page = f.page ?? 1;
  const rows = await db
    .select()
    .from(errorLogs)
    .where(
      and(
        f.from ? gte(errorLogs.createdAt, dayStart(f.from)) : undefined,
        f.to ? lte(errorLogs.createdAt, dayEnd(f.to)) : undefined,
        f.level ? eq(errorLogs.level, f.level) : undefined,
        f.q
          ? or(
              ilike(errorLogs.message, `%${likeEscape(f.q)}%`),
              ilike(errorLogs.source, `%${likeEscape(f.q)}%`),
            )
          : undefined,
      ),
    )
    .orderBy(desc(errorLogs.createdAt), desc(errorLogs.id))
    .limit(ADMIN_PAGE_SIZE + 1)
    .offset((page - 1) * ADMIN_PAGE_SIZE);
  return {
    items: rows.slice(0, ADMIN_PAGE_SIZE).map((r) => ({
      ...r,
      context: r.context == null ? null : JSON.stringify(r.context),
    })),
    hasMore: rows.length > ADMIN_PAGE_SIZE,
  };
}
