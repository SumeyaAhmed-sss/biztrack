import { describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { creditSales, customers, equityEntries, expenses, revenues } from "#/db/schema";
import { AppError } from "#/server/app-error";
import { renderReportPdf, reportFilename } from "#/server/pdf/report-pdf";
import { REPORT_TYPES, type ReportOf, getReport } from "#/server/services/reports";

import { makeBusiness, makeProduct, sellCash } from "./fixtures";

const RANGE = { from: "2026-10-01", to: "2026-11-17" };

async function seed() {
  const b = await makeBusiness("Report Shop");
  const rev = (date: string, amount: number, source: string | null, method = "cash" as const) => ({
    businessId: b.businessId,
    amount,
    date,
    categoryId: b.categoryId.sales,
    source,
    paymentMethod: method,
    createdBy: b.owner.id,
  });
  const exp = (date: string, amount: number, categoryId: number, method = "cash" as const) => ({
    businessId: b.businessId,
    amount,
    date,
    categoryId,
    paymentMethod: method,
    createdBy: b.owner.id,
  });
  await db.insert(revenues).values([
    rev("2026-10-05", 30_000, "Shop sales"),
    rev("2026-11-02", 50_000, "Shop sales"),
    rev("2026-11-10", 20_000, "Delivery"),
    rev("2026-09-20", 99_000, "Shop sales"), // before range → opening equity
  ]);
  await db.insert(expenses).values([
    exp("2026-10-06", 10_000, b.categoryId.rent),
    exp("2026-11-03", 30_000, b.categoryId.rent),
    exp("2026-11-11", 10_000, b.categoryId.transport),
    exp("2026-09-21", 9_000, b.categoryId.rent), // before range
  ]);
  await db.insert(equityEntries).values([
    {
      businessId: b.businessId,
      type: "contribution",
      amount: 100_000,
      date: "2026-09-01",
      createdBy: b.owner.id,
    },
    {
      businessId: b.businessId,
      type: "drawing",
      amount: 5_000,
      date: "2026-11-15",
      createdBy: b.owner.id,
    },
  ]);
  return b;
}

describe("profit & loss", () => {
  it("totals, breakdowns, weekly trend and daily rows", async () => {
    const b = await seed();
    const r = (await getReport(b.owner, "pnl", RANGE)) as ReportOf<"pnl">;
    expect(r.business.name).toMatch(/^Report Shop/);
    expect(r.data.totals).toMatchObject({
      revenue: 100_000,
      expenses: 50_000,
      profit: 50_000,
      margin: 50,
    });
    expect(r.data.expensesByCategory).toEqual([
      expect.objectContaining({ label: "Rent", amount: 40_000, share: 80, count: 2 }),
      expect.objectContaining({ label: "Transport", amount: 10_000, share: 20 }),
    ]);
    expect(r.data.revenueBySource.map((x) => [x.label, x.amount])).toEqual([
      ["Shop sales", 80_000],
      ["Delivery", 20_000],
    ]);
    expect(r.data.weekly.reduce((s, w) => s + w.profit, 0)).toBe(50_000);
    expect(r.data.weekly[0].from).toBe("2026-10-01");
    expect(r.data.daily.map((d) => d.date)).toEqual([
      "2026-10-05",
      "2026-10-06",
      "2026-11-02",
      "2026-11-03",
      "2026-11-10",
      "2026-11-11",
    ]);
  });

  it("tracks owner equity by month and year from the right opening balance", async () => {
    const b = await seed();
    const r = (await getReport(b.owner, "pnl", RANGE)) as ReportOf<"pnl">;
    // opening = capital 100k + pre-range profit (99k − 9k)
    expect(r.data.equity.opening).toBe(190_000);
    expect(r.data.equity.monthly.map((m) => [m.key, m.profit, m.drawings, m.closing])).toEqual([
      ["2026-10", 20_000, 0, 210_000],
      ["2026-11", 30_000, 5_000, 235_000],
    ]);
    expect(r.data.equity.closing).toBe(235_000);
    expect(r.data.equity.yearly).toHaveLength(1);
    expect(r.data.equity.yearly[0].closing).toBe(235_000);
  });
});

describe("expense & revenue reports", () => {
  it("breaks down by category, method and lists the largest expenses", async () => {
    const b = await seed();
    const e = (await getReport(b.owner, "expenses", RANGE)) as ReportOf<"expenses">;
    expect(e.data).toMatchObject({ total: 50_000, count: 3 });
    expect(e.data.largest[0].amount).toBe(30_000);
    expect(e.data.byMethod).toEqual([expect.objectContaining({ label: "Cash", share: 100 })]);

    const r = (await getReport(b.owner, "revenue", RANGE)) as ReportOf<"revenue">;
    expect(r.data).toMatchObject({ total: 100_000, count: 3 });
    expect(r.data.bySource[0]).toMatchObject({ label: "Shop sales", share: 80 });
  });
});

describe("product performance", () => {
  it("ranks top sellers by value and slow movers by quantity, incl. credit sales", async () => {
    const b = await makeBusiness();
    const fast = await makeProduct(b.businessId, 30, "Fast");
    const credit = await makeProduct(b.businessId, 50, "Credit item");
    await makeProduct(b.businessId, 40, "Never sold");
    for (let i = 0; i < 4; i++) await sellCash(b.owner, { productId: fast, quantity: 5 });
    const [c] = await db
      .insert(customers)
      .values({ businessId: b.businessId, name: "C", phone: "0911000000" })
      .returning({ id: customers.id });
    await db.insert(creditSales).values({
      businessId: b.businessId,
      customerId: c.id,
      productId: credit,
      quantity: 3,
      amount: 30_000,
      remainingBalance: 30_000,
      dueDate: "2026-12-31",
      createdBy: b.owner.id,
    });

    const { todayISO } = await import("#/domain/dates");
    const today = todayISO();
    const r = (await getReport(b.owner, "products", {
      from: "2026-01-01",
      to: today,
    })) as ReportOf<"products">;
    expect(r.data.top.map((p) => [p.name, p.qtySold, p.salesValue])).toEqual([
      ["Fast", 20, 200_000],
      ["Credit item", 3, 30_000],
    ]);
    expect(r.data.slow[0]).toMatchObject({
      name: "Never sold",
      qtySold: 0,
      daysSinceLastSale: null,
    });
    expect(r.data.suggestions.map((x) => x.name)).toContain("Never sold");
  });
});

describe("validation & access", () => {
  it("rejects inverted or too-long ranges", async () => {
    const b = await makeBusiness();
    await expect(
      getReport(b.owner, "pnl", { from: "2026-11-10", to: "2026-11-01" }),
    ).rejects.toThrow(/before/);
    await expect(
      getReport(b.owner, "pnl", { from: "2020-01-01", to: "2026-11-01" }),
    ).rejects.toThrow(/3 years/);
  });

  it("is owner-only and only sees the owner's business", async () => {
    const a = await seed();
    const other = await makeBusiness();
    const err = await getReport(a.cashier, "pnl", RANGE).catch((e: unknown) => e);
    expect((err as AppError).status).toBe(403);
    const r = (await getReport(other.owner, "pnl", RANGE)) as ReportOf<"pnl">;
    expect(r.data.totals.revenue).toBe(0);
  });
});

describe("PDF export", () => {
  it("renders every report type as a PDF with a sensible filename", async () => {
    const b = await seed();
    for (const type of REPORT_TYPES) {
      const report = await getReport(b.owner, type, RANGE);
      const pdf = await renderReportPdf(report);
      expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe("%PDF-");
      expect(pdf.byteLength).toBeGreaterThan(1_500);
      expect(reportFilename(report)).toMatch(/^report-shop-\d+-.+-2026-10-01-to-2026-11-17\.pdf$/);
    }
  });

  it("renders a 12-month P&L in under 5 seconds (NFR-04)", async () => {
    const b = await makeBusiness();
    const rows = Array.from({ length: 365 }, (_, i) => {
      const d = new Date(Date.UTC(2025, 10, 18 + i)).toISOString().slice(0, 10);
      return {
        businessId: b.businessId,
        amount: 10_000 + i,
        date: d,
        categoryId: b.categoryId.sales,
        paymentMethod: "cash" as const,
        createdBy: b.owner.id,
      };
    });
    await db.insert(revenues).values(rows);
    const started = performance.now();
    const report = await getReport(b.owner, "pnl", { from: "2025-11-18", to: "2026-11-17" });
    const pdf = await renderReportPdf(report);
    const ms = performance.now() - started;
    expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe("%PDF-");
    expect(ms).toBeLessThan(5_000);
  });
});
