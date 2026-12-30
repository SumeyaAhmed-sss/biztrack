import { eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { revenues } from "#/db/schema";
import { todayISO } from "#/domain/dates";
import * as credit from "#/server/services/credit";
import { getDashboard } from "#/server/services/dashboard";
import * as inv from "#/server/services/inventory";
import { getReport } from "#/server/services/reports";
import * as tx from "#/server/services/transactions";

import { makeBusiness, sellCash } from "./fixtures";

const today = todayISO();

/** A product with 10 in stock bought at 80.00, selling at 100.00. */
async function shop() {
  const b = await makeBusiness("Profit shop");
  const productId = await inv.createProduct(b.owner, {
    name: "Coffee 500g",
    quantity: 10,
    costPrice: 8_000,
    sellingPrice: 10_000,
    lowStockThreshold: 0,
  });
  return { b, productId };
}

describe("profit uses cost of goods sold", () => {
  it("restocking is not a loss; selling moves the cost into profit", async () => {
    const { b, productId } = await shop();
    // Buy 20 more at 80.00 and pay for them today: 1,600.00 out of the till.
    await inv.stockIn(b.owner, {
      productId,
      quantity: 20,
      unitCost: 8_000,
      date: today,
      recordExpense: true,
      note: null,
    });
    let d = await getDashboard(b.owner, "day", today);
    expect(d.totals).toMatchObject({ revenue: 0, cogs: 0, expenses: 0, profit: 0 });
    expect(d.totals.stockPurchases).toBe(160_000);

    // Sell 3: revenue 300.00, cost 240.00 → gross and net profit 60.00
    const saleId = await sellCash(b.cashier, { productId, quantity: 3 });
    const [rev] = await db.select().from(revenues).where(eq(revenues.saleId, saleId));
    expect(rev.cost).toBe(24_000);

    d = await getDashboard(b.owner, "day", today);
    expect(d.totals).toMatchObject({
      revenue: 30_000,
      cogs: 24_000,
      grossProfit: 6_000,
      expenses: 0,
      profit: 6_000,
      margin: 20,
    });
    expect(d.series.at(-1)).toMatchObject({ revenue: 30_000, expenses: 24_000, profit: 6_000 });
  });

  it("subtracts operating expenses and stock written off", async () => {
    const { b, productId } = await shop();
    await sellCash(b.owner, { productId, quantity: 5 }); // +500.00, cost 400.00
    await tx.createExpense(
      b.owner,
      {
        amount: 5_000,
        date: today,
        categoryId: b.categoryId.transport,
        description: null,
        paymentMethod: "cash",
      },
      null,
    );
    await inv.stockOut(b.owner, { productId, quantity: 1, reason: "adjustment", note: "Broken" });
    // a supplier return is not a loss
    await inv.stockOut(b.owner, { productId, quantity: 1, reason: "return", note: null });

    const r = await getReport(b.owner, "pnl", { from: today, to: today });
    expect(r.type).toBe("pnl");
    if (r.type !== "pnl") return;
    expect(r.data.totals).toMatchObject({
      revenue: 50_000,
      cogs: 40_000,
      grossProfit: 10_000,
      grossMargin: 20,
      expenses: 5_000,
      stockLosses: 8_000,
      profit: -3_000,
    });
    expect(r.data.daily).toEqual([
      { date: today, revenue: 50_000, expenses: 53_000, profit: -3_000 },
    ]);
  });

  it("recognises a credit sale's cost as the loan is paid", async () => {
    const { b, productId } = await shop();
    const customerId = await credit.createCustomer(b.owner, {
      name: "Almaz",
      phone: "0911000000",
      email: null,
      address: null,
    });
    // 3 on credit for 299.99: cost 240.00
    const { id } = await credit.createCreditSale(b.owner, {
      customerId,
      productId,
      quantity: 3,
      amount: 29_999,
      dueDate: today,
      note: null,
    });
    const pay = (amount: number) =>
      credit.recordPayment(b.owner, { creditSaleId: id, amount, method: "cash", date: today });

    await pay(10_000);
    await pay(10_000);
    let d = await getDashboard(b.owner, "day", today);
    // floor(24_000 × 10_000 / 29_999) = 8_000 per payment
    expect(d.totals).toMatchObject({ revenue: 20_000, cogs: 16_000, profit: 4_000 });

    await pay(9_999); // settles the loan → takes the remaining cost exactly
    d = await getDashboard(b.owner, "day", today);
    expect(d.totals).toMatchObject({ revenue: 29_999, cogs: 24_000, profit: 5_999 });
  });

  it("counts unsold stock in owner equity instead of as a loss", async () => {
    const { b, productId } = await shop();
    await inv.stockIn(b.owner, {
      productId,
      quantity: 10,
      unitCost: 8_000,
      date: today,
      recordExpense: true,
      note: null,
    });
    await sellCash(b.owner, { productId, quantity: 1 });
    const d = await getDashboard(b.owner, "day", today);
    expect(d.equity.retained).toBe(2_000);
  });
});
