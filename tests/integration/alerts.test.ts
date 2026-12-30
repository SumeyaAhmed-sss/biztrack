import { addDays, format, subDays } from "date-fns";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { alerts, businesses, creditSales, customers, expenses, products } from "#/db/schema";
import { todayISO } from "#/domain/dates";
import { AppError } from "#/server/app-error";
import { devOutbox } from "#/server/mailer";
import {
  currentAlerts,
  emailDigest,
  listNotifications,
  markNotificationsRead,
  setNotificationType,
  syncAlerts,
} from "#/server/services/alerts";
import { dismissStagnant } from "#/server/services/inventory";
import { runAlertJob } from "#/server/services/jobs";
import * as recurring from "#/server/services/recurring";

import { installFakeChapa } from "./chapa-fake";
import { makeBusiness, makeProduct, sellCash } from "./fixtures";

const today = todayISO();
const day = (n: number) => format(addDays(new Date(`${today}T12:00:00`), n), "yyyy-MM-dd");

async function rows(businessId: number) {
  return db.select().from(alerts).where(eq(alerts.businessId, businessId));
}

beforeEach(() => {
  devOutbox.length = 0;
});

describe("syncAlerts", () => {
  it("creates unread notifications, updates them and resolves them", async () => {
    const b = await makeBusiness();
    const p = await makeProduct(b.businessId, 3, "Oil"); // threshold 5 → low stock

    expect(await syncAlerts(b.businessId)).toMatchObject({ created: 1, resolved: 0 });
    let [row] = await rows(b.businessId);
    expect(row).toMatchObject({ type: "low_stock", entityRef: `stock:${p}`, isRead: false });

    // same condition again → no duplicate
    expect(await syncAlerts(b.businessId)).toMatchObject({ created: 0 });

    // selling the rest escalates low → out of stock (danger, unread again)
    await markNotificationsRead(b.owner, "all");
    await sellCash(b.owner, { productId: p, quantity: 3 });
    await syncAlerts(b.businessId);
    [row] = await rows(b.businessId);
    expect(row).toMatchObject({ severity: "danger", isRead: false });
    expect(row.message).toMatch(/out of stock/);

    // restocking resolves it
    await db.update(products).set({ quantity: 50 }).where(eq(products.id, p));
    expect(await syncAlerts(b.businessId)).toMatchObject({ resolved: 1 });
    expect(await rows(b.businessId)).toHaveLength(0);
  });

  it("brings a dismissed stagnant alert back once the 7-day snooze ends", async () => {
    const b = await makeBusiness();
    const p = await makeProduct(b.businessId, 20, "Old stock");
    await db
      .update(products)
      .set({ createdAt: subDays(new Date(), 40) })
      .where(eq(products.id, p));

    await syncAlerts(b.businessId);
    await dismissStagnant(b.owner, p);
    await syncAlerts(b.businessId);
    // snoozed row is kept (not resolved) but hidden
    expect(await rows(b.businessId)).toHaveLength(1);
    expect((await listNotifications(b.owner)).items).toHaveLength(0);

    const later = addDays(new Date(), 8);
    expect(await syncAlerts(b.businessId, today, later)).toMatchObject({ reactivated: 1 });
    const [row] = await rows(b.businessId);
    expect(row).toMatchObject({ isRead: false, snoozeUntil: null, emailedAt: null });
  });
});

describe("notifications", () => {
  it("lists unread first and marks read", async () => {
    const b = await makeBusiness();
    await makeProduct(b.businessId, 0, "Empty");
    await makeProduct(b.businessId, 2, "Low");
    let n = await listNotifications(b.owner);
    expect(n.unread).toBe(2);
    expect(n.items[0].severity).toBe("danger");

    await markNotificationsRead(b.owner, [n.items[0].id]);
    n = await listNotifications(b.owner);
    expect(n.unread).toBe(1);
    expect(n.items[0].isRead).toBe(false); // unread sorted first

    await markNotificationsRead(b.owner, "all");
    expect((await listNotifications(b.owner)).unread).toBe(0);
  });

  it("is owner-only and never marks another business's alerts", async () => {
    const a = await makeBusiness("A");
    const other = await makeBusiness("B");
    await makeProduct(a.businessId, 0, "Empty");
    const n = await listNotifications(a.owner);
    const err = await listNotifications(a.cashier).catch((e: unknown) => e);
    expect((err as AppError).status).toBe(403);
    await markNotificationsRead(
      other.owner,
      n.items.map((i) => i.id),
    );
    expect((await listNotifications(a.owner)).unread).toBe(1);
  });
});

describe("notification types", () => {
  it("hides a type that is off everywhere, and brings it back when turned on", async () => {
    const b = await makeBusiness();
    await makeProduct(b.businessId, 0, "Empty");
    const expiring = await makeProduct(b.businessId, 50, "Milk");
    await db
      .update(products)
      .set({ expiryDate: day(2) })
      .where(eq(products.id, expiring));
    const types = async () => (await listNotifications(b.owner)).items.map((i) => i.type).sort();
    expect(await types()).toEqual(["expiry", "low_stock"]);

    await setNotificationType(b.owner, "low_stock", false);
    expect(await types()).toEqual(["expiry"]);
    expect((await currentAlerts(b.businessId)).map((a) => a.kind)).toEqual(["expiry"]);
    expect(await emailDigest(b.businessId)).toBe(1);
    expect(devOutbox[0].text).not.toMatch(/out of stock/);

    await setNotificationType(b.owner, "low_stock", true);
    expect(await types()).toEqual(["expiry", "low_stock"]);
    expect(await emailDigest(b.businessId)).toBe(1);
  });

  it("is owner-only, per business, and safe to change several at once", async () => {
    const a = await makeBusiness("A");
    const other = await makeBusiness("B");
    const muted = async (id: number) =>
      (await db.select().from(businesses).where(eq(businesses.id, id)))[0].mutedAlerts;
    const err = await setNotificationType(a.cashier, "expiry", false).catch((e: unknown) => e);
    expect((err as AppError).status).toBe(403);

    await Promise.all([
      setNotificationType(a.owner, "expiry", false),
      setNotificationType(a.owner, "low_stock", false),
      setNotificationType(a.owner, "expiry", false),
    ]);
    expect((await muted(a.businessId)).sort()).toEqual(["expiry", "low_stock"]);
    expect(await muted(other.businessId)).toEqual([]);
  });
});

describe("email digest", () => {
  it("emails each new alert once, with urgent ones flagged", async () => {
    const b = await makeBusiness("Mail shop");
    await makeProduct(b.businessId, 0, "Empty");
    await makeProduct(b.businessId, 2, "Low");
    await syncAlerts(b.businessId);

    expect(await emailDigest(b.businessId)).toBe(2);
    expect(devOutbox).toHaveLength(1);
    expect(devOutbox[0].subject).toMatch(/1 urgent alert for Mail shop/);
    expect(devOutbox[0].text).toMatch(/\[URGENT\] Empty is out of stock/);

    expect(await emailDigest(b.businessId)).toBe(0); // nothing new
    expect(devOutbox).toHaveLength(1);
  });

  it("respects the owner's email opt-out", async () => {
    const b = await makeBusiness();
    await db.update(businesses).set({ emailAlerts: false }).where(eq(businesses.id, b.businessId));
    await makeProduct(b.businessId, 0, "Empty");
    await syncAlerts(b.businessId);
    expect(await emailDigest(b.businessId)).toBe(0);
    expect(devOutbox).toHaveLength(0);
    // and doesn't pile up a backlog for when they turn it back on
    const [row] = await rows(b.businessId);
    expect(row.emailedAt).not.toBeNull();
  });
});

describe("recurring expenses", () => {
  const rent = (b: Awaited<ReturnType<typeof makeBusiness>>, nextDueDate: string) => ({
    name: "Shop rent",
    amount: 450_000,
    categoryId: b.categoryId.rent,
    recurrence: "monthly" as const,
    nextDueDate,
  });

  it("alerts 3 days ahead and when overdue", async () => {
    const b = await makeBusiness();
    const id = await recurring.createRecurring(b.owner, rent(b, day(5)));
    expect((await currentAlerts(b.businessId)).filter((a) => a.kind === "recurring")).toHaveLength(
      0,
    );

    await recurring.updateRecurring(b.owner, id, rent(b, day(2)));
    let [a] = (await currentAlerts(b.businessId)).filter((x) => x.kind === "recurring");
    expect(a).toMatchObject({
      severity: "warning",
      title: "Shop rent is due in 2 days",
    });

    await recurring.updateRecurring(b.owner, id, rent(b, day(-1)));
    [a] = (await currentAlerts(b.businessId)).filter((x) => x.kind === "recurring");
    expect(a).toMatchObject({ severity: "danger", title: "Shop rent is overdue" });

    // paused bills don't remind
    await recurring.setRecurringActive(b.owner, id, false);
    expect((await currentAlerts(b.businessId)).filter((x) => x.kind === "recurring")).toHaveLength(
      0,
    );
  });

  it("record now creates the expense and advances the due date; skip just advances", async () => {
    const b = await makeBusiness();
    const id = await recurring.createRecurring(b.owner, rent(b, "2026-01-31"));
    const r = await recurring.recordRecurring(b.owner, id, today);
    expect(r.nextDueDate).toBe("2026-02-28");
    const [e] = await db.select().from(expenses).where(eq(expenses.id, r.expenseId));
    expect(e).toMatchObject({
      amount: 450_000,
      date: "2026-01-31",
      recurringExpenseId: id,
      description: "Shop rent",
    });

    // the 31st is kept as the anchor after February
    expect((await recurring.skipRecurring(b.owner, id)).nextDueDate).toBe("2026-03-31");
    const list = await recurring.listRecurring(b.owner);
    expect(list[0]).toMatchObject({ nextDueDate: "2026-03-31", categoryName: "Rent" });
  });

  it("is owner-only, tenant-scoped and refuses revenue categories", async () => {
    const a = await makeBusiness("A");
    const other = await makeBusiness("B");
    const id = await recurring.createRecurring(a.owner, rent(a, day(10)));
    const status = async (p: Promise<unknown>) =>
      ((await p.catch((e: unknown) => e)) as AppError).status;
    expect(await status(recurring.listRecurring(a.cashier))).toBe(403);
    expect(await status(recurring.recordRecurring(other.owner, id))).toBe(404);
    expect(
      await status(
        recurring.createRecurring(a.owner, { ...rent(a, day(1)), categoryId: a.categoryId.sales }),
      ),
    ).toBe(400);
  });
});

describe("hourly job", () => {
  it("marks overdue loans, syncs alerts and emails per business", async () => {
    installFakeChapa(); // the job also re-checks open payment links
    const b = await makeBusiness("Job shop");
    const p = await makeProduct(b.businessId, 10, "Rice");
    const [c] = await db
      .insert(customers)
      .values({ businessId: b.businessId, name: "Late payer", phone: "0911000000" })
      .returning({ id: customers.id });
    const [loan] = await db
      .insert(creditSales)
      .values({
        businessId: b.businessId,
        customerId: c.id,
        productId: p,
        quantity: 1,
        amount: 10_000,
        remainingBalance: 10_000,
        dueDate: day(-2),
        createdBy: b.owner.id,
      })
      .returning({ id: creditSales.id });

    const s = await runAlertJob();
    expect(s.failed).toEqual([]);
    expect(s.overdueMarked).toBeGreaterThanOrEqual(1);
    const [l] = await db.select().from(creditSales).where(eq(creditSales.id, loan.id));
    expect(l.status).toBe("overdue");

    const [row] = await db
      .select()
      .from(alerts)
      .where(and(eq(alerts.businessId, b.businessId), eq(alerts.type, "credit_overdue")));
    expect(row.message).toMatch(/Late payer is overdue — 2 days late/);
    expect(devOutbox.some((m) => m.subject.includes("Job shop"))).toBe(true);
  });
});
