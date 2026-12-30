import { subDays } from "date-fns";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { creditSales, customers, expenses, products, revenues } from "#/db/schema";
import { AppError } from "#/server/app-error";
import { addEquityEntry, getDashboard } from "#/server/services/dashboard";

import { makeBusiness, makeProduct } from "./fixtures";

// Fixed "today" so period maths is deterministic: Tuesday 17 Nov 2026.
const TODAY = "2026-11-17";

async function seedMoney(b: Awaited<ReturnType<typeof makeBusiness>>) {
  const rev = (date: string, amount: number) => ({
    businessId: b.businessId,
    amount,
    date,
    categoryId: b.categoryId.sales,
    paymentMethod: "cash" as const,
    createdBy: b.owner.id,
  });
  const exp = (date: string, amount: number) => ({
    businessId: b.businessId,
    amount,
    date,
    categoryId: b.categoryId.rent,
    paymentMethod: "cash" as const,
    createdBy: b.owner.id,
  });
  await db.insert(revenues).values([
    rev(TODAY, 10_000),
    rev("2026-11-16", 5_000), // Monday, same week
    rev("2026-11-10", 2_000), // last week
    rev("2026-10-31", 7_000), // last month
  ]);
  await db.insert(expenses).values([exp(TODAY, 4_000), exp("2026-11-03", 1_000)]);
}

describe("dashboard", () => {
  it("computes totals per period with the previous period", async () => {
    const b = await makeBusiness();
    await seedMoney(b);

    const day = await getDashboard(b.owner, "day", TODAY);
    expect(day.totals).toMatchObject({ revenue: 10_000, expenses: 4_000, profit: 6_000 });
    expect(day.previous.revenue).toBe(5_000);

    const week = await getDashboard(b.owner, "week", TODAY);
    expect(week.totals).toMatchObject({ revenue: 15_000, expenses: 4_000, profit: 11_000 });
    expect(week.previous).toMatchObject({ revenue: 2_000, expenses: 0, profit: 2_000 });

    const month = await getDashboard(b.owner, "month", TODAY);
    expect(month.totals.revenue).toBe(17_000);
    expect(month.totals.expenses).toBe(5_000);
    // compared with the same days of October, so the sale on the 31st doesn't count
    expect(month.previous.revenue).toBe(0);
  });

  it("builds the chart series for the selected view", async () => {
    const b = await makeBusiness();
    await seedMoney(b);
    const day = await getDashboard(b.owner, "day", TODAY);
    expect(day.series).toHaveLength(7);
    expect(day.series.at(-1)).toMatchObject({ from: TODAY, revenue: 10_000, expenses: 4_000 });

    const month = await getDashboard(b.owner, "month", TODAY);
    expect(month.series.at(-1)).toMatchObject({ revenue: 17_000, expenses: 5_000 });
    expect(month.series.at(-2)).toMatchObject({ revenue: 7_000, expenses: 0 });
  });

  it("includes capital and drawings in owner equity", async () => {
    const b = await makeBusiness();
    await seedMoney(b); // all-time profit 24_000 - 5_000 = 19_000
    await addEquityEntry(b.owner, {
      type: "contribution",
      amount: 100_000,
      date: TODAY,
      note: null,
    });
    await addEquityEntry(b.owner, { type: "drawing", amount: 20_000, date: TODAY, note: null });
    const d = await getDashboard(b.owner, "day", TODAY);
    expect(d.equity).toEqual({
      total: 99_000,
      contributions: 100_000,
      drawings: 20_000,
      retained: 19_000,
    });
  });

  it("lists the 5 most recent transactions across both types", async () => {
    const b = await makeBusiness();
    await seedMoney(b);
    const d = await getDashboard(b.owner, "day", TODAY);
    expect(d.recent).toHaveLength(5);
    expect(d.recent[0].date).toBe(TODAY);
    expect(d.recent.map((r) => r.type)).toContain("expense");
    expect(d.recent.at(-1)?.date).toBe("2026-11-03");
  });

  it("raises stock, expiry, stagnant and credit alerts", async () => {
    const b = await makeBusiness();
    const low = await makeProduct(b.businessId, 2, "Oil 1L");
    await makeProduct(b.businessId, 0, "Rice 5kg");
    const old = await makeProduct(b.businessId, 20, "Old stock");
    await db
      .update(products)
      .set({ createdAt: subDays(new Date(), 50) })
      .where(eq(products.id, old));
    await db.update(products).set({ expiryDate: "2026-11-01" }).where(eq(products.id, low));

    const [c] = await db
      .insert(customers)
      .values({ businessId: b.businessId, name: "Almaz", phone: "0911000000" })
      .returning({ id: customers.id });
    await db.insert(creditSales).values({
      businessId: b.businessId,
      customerId: c.id,
      productId: low,
      quantity: 1,
      amount: 5_000,
      remainingBalance: 5_000,
      dueDate: "2026-11-10",
      createdBy: b.owner.id,
    });

    const d = await getDashboard(b.owner, "day", TODAY);
    const kinds = d.alerts.map((a) => a.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(["low_stock", "out_of_stock", "expiry", "stagnant", "credit_overdue"]),
    );
    expect(d.alerts.find((a) => a.kind === "stagnant")?.detail).toBe("Offer 20% discount");
    expect(d.alerts.find((a) => a.kind === "credit_overdue")?.detail).toMatch(
      /^7 days late · ETB\s50\.00 owed$/,
    );
    // danger alerts come first
    expect(d.alerts[0].severity).toBe("danger");
  });

  it("is owner-only and tenant-scoped", async () => {
    const a = await makeBusiness("A");
    const b = await makeBusiness("B");
    await seedMoney(a);
    const err = await getDashboard(a.cashier, "day", TODAY).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(403);
    const other = await getDashboard(b.owner, "month", TODAY);
    expect(other.totals).toMatchObject({ revenue: 0, expenses: 0, profit: 0 });
    expect(other.recent).toHaveLength(0);
  });
});
