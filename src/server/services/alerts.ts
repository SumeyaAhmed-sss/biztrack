import { differenceInCalendarDays, format, parseISO, subHours } from "date-fns";
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";

import { db } from "#/db";
import {
  type AlertType,
  alerts,
  businesses,
  creditSales,
  customers,
  products,
  recurringExpenses,
  sales,
  supplierPurchases,
  suppliers,
  user,
} from "#/db/schema";
import { dueFlag } from "#/domain/credit";
import { todayISO } from "#/domain/dates";
import { formatMoney } from "#/domain/money";
import type { NotificationType } from "#/domain/notifications";
import { recurringDue } from "#/domain/recurring";
import { isStagnant } from "#/domain/stagnant";

import { sendMail } from "../mailer";
import { type Actor, requireOwner } from "./actor";
import { getSetting } from "./settings";
import { snoozedStagnant } from "./inventory";

export const EXPIRY_WARNING_DAYS = 7;

export type AlertKind =
  | "low_stock"
  | "out_of_stock"
  | "expiry"
  | "stagnant"
  | "credit_due"
  | "credit_overdue"
  | "supplier_due"
  | "supplier_overdue"
  | "unpaid_sale"
  | "recurring";

export type AppAlert = {
  /** Stable identity, also stored as alerts.entity_ref (e.g. "product:12"). */
  ref: string;
  kind: AlertKind;
  severity: "warning" | "danger";
  title: string;
  detail: string;
  /** Whose page credit and supplier alerts open (see lib/alert-link.ts). */
  customerId?: number;
  supplierId?: number;
  /** Stagnant alerts may be dismissed (snoozed 7 days). */
  dismissProductId?: number;
};

const DB_TYPE: Record<AlertKind, AlertType> = {
  low_stock: "low_stock",
  out_of_stock: "low_stock",
  expiry: "expiry",
  stagnant: "stagnant_stock",
  credit_due: "credit_due",
  credit_overdue: "credit_overdue",
  supplier_due: "supplier_due",
  supplier_overdue: "supplier_overdue",
  unpaid_sale: "unpaid_sale",
  recurring: "recurring_expense",
};

const UNPAID_SALE_HOURS = 24;

const dayLabel = (d: Date) => format(parseISO(todayISO(d)), "d MMM");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * Everything that needs the owner's attention right now (computed live), without
 * the types they turned off. The dashboard, the bell and the emails all start here.
 */
export async function currentAlerts(
  businessId: number,
  today = todayISO(),
  now = new Date(),
): Promise<AppAlert[]> {
  const [stock, credit, owed, unpaidSales, recurring, snoozed, [business]] = await Promise.all([
    db
      .select({
        id: products.id,
        name: products.name,
        quantity: products.quantity,
        lowStockThreshold: products.lowStockThreshold,
        expiryDate: products.expiryDate,
        lastSaleDate: products.lastSaleDate,
        createdAt: products.createdAt,
      })
      .from(products)
      .where(eq(products.businessId, businessId)),
    db
      .select({
        id: creditSales.id,
        customerId: customers.id,
        customerName: customers.name,
        remainingBalance: creditSales.remainingBalance,
        dueDate: creditSales.dueDate,
        status: creditSales.status,
      })
      .from(creditSales)
      .innerJoin(customers, eq(customers.id, creditSales.customerId))
      .where(
        and(
          eq(creditSales.businessId, businessId),
          inArray(creditSales.status, ["pending", "partial", "overdue"]),
        ),
      ),
    db
      .select({
        id: supplierPurchases.id,
        supplierId: suppliers.id,
        supplierName: suppliers.name,
        remainingBalance: supplierPurchases.remainingBalance,
        dueDate: supplierPurchases.dueDate,
      })
      .from(supplierPurchases)
      .innerJoin(suppliers, eq(suppliers.id, supplierPurchases.supplierId))
      .where(
        and(
          eq(supplierPurchases.businessId, businessId),
          gt(supplierPurchases.remainingBalance, 0),
          isNotNull(supplierPurchases.dueDate),
        ),
      ),
    db
      .select({ id: sales.id, total: sales.total, createdAt: sales.createdAt })
      .from(sales)
      .where(
        and(
          eq(sales.businessId, businessId),
          eq(sales.status, "pending"),
          lte(sales.createdAt, subHours(now, UNPAID_SALE_HOURS)),
        ),
      ),
    db
      .select()
      .from(recurringExpenses)
      .where(and(eq(recurringExpenses.businessId, businessId), eq(recurringExpenses.active, true))),
    snoozedStagnant(businessId, now),
    db
      .select({ currency: businesses.currency, mutedAlerts: businesses.mutedAlerts })
      .from(businesses)
      .where(eq(businesses.id, businessId)),
  ]);

  const out: AppAlert[] = [];
  const t = parseISO(today);
  const money = (c: number) => formatMoney(c, business?.currency ?? "ETB");

  for (const c of credit) {
    const flag = dueFlag(c, t);
    if (!flag) continue;
    const days = differenceInCalendarDays(parseISO(c.dueDate), t);
    out.push({
      ref: `credit:${c.id}`,
      kind: flag === "overdue" ? "credit_overdue" : "credit_due",
      severity: flag === "overdue" ? "danger" : "warning",
      title: `${c.customerName} ${flag === "overdue" ? "is overdue" : "payment due soon"}`,
      detail:
        flag === "overdue"
          ? `${plural(-days, "day")} late · ${money(c.remainingBalance)} owed`
          : `${days === 0 ? "Due today" : `Due in ${plural(days, "day")}`} · ${money(c.remainingBalance)} owed`,
      customerId: c.customerId,
    });
  }

  for (const p of owed) {
    if (!p.dueDate) continue;
    const flag = dueFlag({ ...p, dueDate: p.dueDate, status: "pending" }, t);
    if (!flag) continue;
    const days = differenceInCalendarDays(parseISO(p.dueDate), t);
    const amount = `you owe ${money(p.remainingBalance)}`;
    out.push({
      ref: `supplier:${p.id}`,
      kind: flag === "overdue" ? "supplier_overdue" : "supplier_due",
      severity: flag === "overdue" ? "danger" : "warning",
      title:
        flag === "overdue"
          ? `Payment to ${p.supplierName} is overdue`
          : `Payment to ${p.supplierName} is due soon`,
      detail:
        flag === "overdue"
          ? `${plural(-days, "day")} late · ${amount}`
          : `${days === 0 ? "Due today" : `Due in ${plural(days, "day")}`} · ${amount}`,
      supplierId: p.supplierId,
    });
  }

  for (const s of unpaidSales)
    out.push({
      ref: `sale:${s.id}`,
      kind: "unpaid_sale",
      severity: "warning",
      title: `Sale #${s.id} is still unpaid`,
      detail: `${money(s.total)} · waiting since ${dayLabel(s.createdAt)}. Its goods are held.`,
    });

  for (const r of recurring) {
    const due = recurringDue(r.nextDueDate, today);
    if (!due) continue;
    out.push({
      ref: `recurring:${r.id}`,
      kind: "recurring",
      severity: due.status === "overdue" ? "danger" : "warning",
      title:
        due.status === "overdue"
          ? `${r.name} is overdue`
          : due.status === "due"
            ? `${r.name} is due today`
            : `${r.name} is due in ${plural(due.days, "day")}`,
      detail: `${money(r.amount)} · due ${format(parseISO(r.nextDueDate), "d MMM")}`,
    });
  }

  for (const p of stock) {
    if (p.expiryDate && p.quantity > 0) {
      const days = differenceInCalendarDays(parseISO(p.expiryDate), t);
      if (days < 0)
        out.push({
          ref: `expiry:${p.id}`,
          kind: "expiry",
          severity: "danger",
          title: `${p.name} has expired`,
          detail: `${p.quantity} in stock — remove from sale`,
        });
      else if (days <= EXPIRY_WARNING_DAYS)
        out.push({
          ref: `expiry:${p.id}`,
          kind: "expiry",
          severity: "warning",
          title: `${p.name} expires ${days === 0 ? "today" : `in ${plural(days, "day")}`}`,
          detail: `${p.quantity} in stock`,
        });
    }
    if (p.quantity <= 0) {
      out.push({
        ref: `stock:${p.id}`,
        kind: "out_of_stock",
        severity: "danger",
        title: `${p.name} is out of stock`,
        detail: "Restock soon",
      });
    } else if (p.quantity <= p.lowStockThreshold) {
      out.push({
        ref: `stock:${p.id}`,
        kind: "low_stock",
        severity: "warning",
        title: `${p.name} is running low`,
        detail: `${p.quantity} left`,
      });
    }
    const stagnant = isStagnant(p, now);
    if (stagnant && !snoozed.has(p.id))
      out.push({
        // same ref the stagnant snooze row uses
        ref: `product:${p.id}`,
        kind: "stagnant",
        severity: stagnant.severity,
        title: `${p.name} hasn't sold in ${stagnant.days} days`,
        detail: stagnant.suggestion,
        dismissProductId: p.id,
      });
  }

  const muted = new Set(business?.mutedAlerts);
  // most urgent first
  return out
    .filter((a) => !muted.has(DB_TYPE[a.kind]))
    .sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "danger" ? -1 : 1));
}

// ---------------------------------------------------------------- persistence

export type SyncResult = { created: number; reactivated: number; resolved: number };

/**
 * Persist current alerts as notifications:
 * - new conditions → unread rows
 * - conditions that went away → rows removed (unless a stagnant snooze is still running)
 * - a snoozed stagnant alert whose 7 days are over and is still stagnant → unread again
 */
export async function syncAlerts(
  businessId: number,
  today = todayISO(),
  now = new Date(),
): Promise<SyncResult> {
  const [live, existing] = await Promise.all([
    currentAlerts(businessId, today, now),
    db.select().from(alerts).where(eq(alerts.businessId, businessId)),
  ]);
  const key = (type: string, ref: string) => `${type}|${ref}`;
  const byKey = new Map(existing.map((r) => [key(r.type, r.entityRef), r]));
  const liveKeys = new Set<string>();
  const result: SyncResult = { created: 0, reactivated: 0, resolved: 0 };

  for (const a of live) {
    const type = DB_TYPE[a.kind];
    const k = key(type, a.ref);
    liveKeys.add(k);
    const row = byKey.get(k);
    const message = `${a.title} — ${a.detail}`;
    if (!row) {
      await db
        .insert(alerts)
        .values({ businessId, type, severity: a.severity, message, entityRef: a.ref })
        .onConflictDoUpdate({
          target: [alerts.businessId, alerts.type, alerts.entityRef],
          set: { message, severity: a.severity },
        });
      result.created += 1;
    } else if (row.snoozeUntil && row.snoozeUntil <= now) {
      // snooze over and still a problem → bring it back as new
      await db
        .update(alerts)
        .set({
          message,
          severity: a.severity,
          isRead: false,
          emailedAt: null,
          dismissedAt: null,
          snoozeUntil: null,
        })
        .where(eq(alerts.id, row.id));
      result.reactivated += 1;
    } else if (row.message !== message || row.severity !== a.severity) {
      // escalation (warning → danger) counts as new again
      const escalated = row.severity === "warning" && a.severity === "danger";
      await db
        .update(alerts)
        .set({
          message,
          severity: a.severity,
          ...(escalated ? { isRead: false, emailedAt: null } : {}),
        })
        .where(eq(alerts.id, row.id));
    }
  }

  const stale = existing.filter(
    (r) => !liveKeys.has(key(r.type, r.entityRef)) && !(r.snoozeUntil && r.snoozeUntil > now),
  );
  if (stale.length) {
    await db.delete(alerts).where(
      inArray(
        alerts.id,
        stale.map((r) => r.id),
      ),
    );
    result.resolved = stale.length;
  }
  return result;
}

/** Visible = not currently snoozed. */
const visible = (now: Date) => or(isNull(alerts.snoozeUntil), lte(alerts.snoozeUntil, now));

/** info < warning < danger (plain text would sort alphabetically). */
const severityRank = sql`case ${alerts.severity} when 'danger' then 3 when 'warning' then 2 else 1 end`;

export async function listNotifications(actor: Actor, now = new Date()) {
  requireOwner(actor);
  await syncAlerts(actor.businessId, todayISO(), now);
  const rows = await db
    .select({
      id: alerts.id,
      type: alerts.type,
      severity: alerts.severity,
      message: alerts.message,
      entityRef: alerts.entityRef,
      isRead: alerts.isRead,
      createdAt: alerts.createdAt,
    })
    .from(alerts)
    .where(and(eq(alerts.businessId, actor.businessId), visible(now)))
    .orderBy(alerts.isRead, desc(severityRank), desc(alerts.createdAt))
    .limit(50);
  // the page to open for alerts about one customer or supplier
  const idsOf = (prefix: string) =>
    rows.flatMap((r) =>
      r.entityRef.startsWith(prefix) ? [Number(r.entityRef.slice(prefix.length))] : [],
    );
  const [loanIds, purchaseIds] = [idsOf("credit:"), idsOf("supplier:")];
  const [loans, purchases] = await Promise.all([
    loanIds.length
      ? db
          .select({ id: creditSales.id, customerId: creditSales.customerId })
          .from(creditSales)
          .where(inArray(creditSales.id, loanIds))
      : [],
    purchaseIds.length
      ? db
          .select({ id: supplierPurchases.id, supplierId: supplierPurchases.supplierId })
          .from(supplierPurchases)
          .where(inArray(supplierPurchases.id, purchaseIds))
      : [],
  ]);
  const items = rows.map(({ entityRef: ref, ...r }) => ({
    ...r,
    ref,
    customerId: loans.find((l) => ref === `credit:${l.id}`)?.customerId,
    supplierId: purchases.find((p) => ref === `supplier:${p.id}`)?.supplierId,
  }));
  return { items, unread: rows.filter((r) => !r.isRead).length };
}

export async function markNotificationsRead(actor: Actor, ids: number[] | "all") {
  requireOwner(actor);
  await db
    .update(alerts)
    .set({ isRead: true })
    .where(
      and(
        eq(alerts.businessId, actor.businessId),
        ids === "all" ? undefined : inArray(alerts.id, ids),
      ),
    );
}

/** Turn one notification type on or off for the business. */
export async function setNotificationType(actor: Actor, type: NotificationType, enabled: boolean) {
  requireOwner(actor);
  // one atomic update, so flipping two switches quickly can't lose either
  const others = sql`array_remove(${businesses.mutedAlerts}, ${type}::text)`;
  await db
    .update(businesses)
    .set({ mutedAlerts: enabled ? others : sql`array_append(${others}, ${type}::text)` })
    .where(eq(businesses.id, actor.businessId));
}

// ---------------------------------------------------------------- email

/**
 * Email the owner one digest of alerts that haven't been emailed yet.
 * Skipped when the owner turned email alerts off. Returns how many were sent.
 */
export async function emailDigest(businessId: number, now = new Date()): Promise<number> {
  const [b] = await db
    .select({ name: businesses.name, emailAlerts: businesses.emailAlerts })
    .from(businesses)
    .where(eq(businesses.id, businessId));
  if (!b) return 0;

  const pending = await db
    .select()
    .from(alerts)
    .where(and(eq(alerts.businessId, businessId), isNull(alerts.emailedAt), visible(now)))
    .orderBy(desc(severityRank), alerts.createdAt);
  if (pending.length === 0) return 0;

  const markEmailed = () =>
    db
      .update(alerts)
      .set({ emailedAt: now })
      .where(
        inArray(
          alerts.id,
          pending.map((a) => a.id),
        ),
      );

  const global = await getSetting("notifications");
  if (!b.emailAlerts || !global.emailAlertsEnabled) {
    // owner opted out: mark as handled so we don't build a backlog
    await markEmailed();
    return 0;
  }

  const owners = await db
    .select({ email: user.email, name: user.name })
    .from(user)
    .where(
      and(
        eq(user.businessId, businessId),
        eq(user.role, "owner"),
        or(isNull(user.banned), eq(user.banned, false)),
      ),
    );
  if (owners.length === 0) return 0;

  const urgent = pending.filter((a) => a.severity === "danger");
  const subject =
    urgent.length > 0
      ? `BizTrack: ${plural(urgent.length, "urgent alert")} for ${b.name}`
      : `BizTrack: ${plural(pending.length, "new alert")} for ${b.name}`;
  const lines = pending.map((a) => `${a.severity === "danger" ? "[URGENT] " : "- "}${a.message}`);
  for (const o of owners) {
    await sendMail({
      to: o.email,
      subject,
      text: `Hello ${o.name},\n\nThese need your attention at ${b.name}:\n\n${lines.join("\n")}\n\nOpen BizTrack to take action. You can turn these emails off in Settings.`,
    });
  }
  await markEmailed();
  return pending.length;
}
