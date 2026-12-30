import { differenceInCalendarDays, parseISO } from "date-fns";
import { type SQL, and, between, count, desc, eq, lt, sql, sum } from "drizzle-orm";

import { db } from "#/db";
import { businesses, categories, equityEntries, expenses, products, revenues } from "#/db/schema";
import { fillSeries } from "#/domain/dashboard";
import { todayISO } from "#/domain/dates";
import {
  type DateRange,
  MAX_REPORT_DAYS,
  equityTimeline,
  monthBuckets,
  rangeDays,
  restockSuggestion,
  weekBuckets,
  withShares,
  yearBuckets,
} from "#/domain/reports";
import { isStagnant } from "#/domain/stagnant";

import { AppError } from "../app-error";
import { REPORT_TITLES, type ReportType } from "../reports.schemas";
import { PAYMENT_METHOD_LABELS } from "../transactions.schemas";
import { type Actor, requireOwner } from "./actor";
import { bySales, productSales } from "./product-sales";
import { dailyProfit, profitFor, stockPurchasesFor } from "./profit";

export { REPORT_TITLES, REPORT_TYPES, type ReportType } from "../reports.schemas";

function checkRange(r: DateRange) {
  if (r.from > r.to) throw new AppError("The start date must be before the end date.");
  if (rangeDays(r) > MAX_REPORT_DAYS) throw new AppError("Choose a range of 3 years or less.");
}

async function businessInfo(businessId: number) {
  const [b] = await db
    .select({ name: businesses.name, currency: businesses.currency })
    .from(businesses)
    .where(eq(businesses.id, businessId));
  return b;
}

type MoneyTable = typeof revenues | typeof expenses;

const inRange = (t: MoneyTable, businessId: number, r: DateRange, ...extra: (SQL | undefined)[]) =>
  and(eq(t.businessId, businessId), between(t.date, r.from, r.to), ...extra);

async function total(t: MoneyTable, businessId: number, r: DateRange, extra?: SQL) {
  const [row] = await db
    .select({ total: sum(t.amount).mapWith(Number), n: count() })
    .from(t)
    .where(inRange(t, businessId, r, extra));
  return { total: row?.total ?? 0, count: row?.n ?? 0 };
}

async function byCategory(t: MoneyTable, businessId: number, r: DateRange, extra?: SQL) {
  const rows = await db
    .select({
      label: categories.name,
      amount: sum(t.amount).mapWith(Number),
      count: count(),
    })
    .from(t)
    .innerJoin(categories, eq(categories.id, t.categoryId))
    .where(inRange(t, businessId, r, extra))
    .groupBy(categories.id, categories.name)
    .orderBy(desc(sum(t.amount)));
  return withShares(rows);
}

async function byMethod(t: MoneyTable, businessId: number, r: DateRange) {
  const rows = await db
    .select({ method: t.paymentMethod, amount: sum(t.amount).mapWith(Number), count: count() })
    .from(t)
    .where(inRange(t, businessId, r))
    .groupBy(t.paymentMethod)
    .orderBy(desc(sum(t.amount)));
  return withShares(
    rows.map((m) => ({ ...m, label: PAYMENT_METHOD_LABELS[m.method] ?? m.method })),
  );
}

// ---------------------------------------------------------------- P&L

async function profitAndLoss(actor: Actor, r: DateRange) {
  const b = actor.businessId;
  const [
    profit,
    stockPurchases,
    rev,
    exp,
    revCat,
    revSrc,
    expCat,
    daily,
    equityBefore,
    profitBefore,
    equityRows,
  ] = await Promise.all([
    profitFor(b, r),
    stockPurchasesFor(b, r),
    total(revenues, b, r),
    total(expenses, b, r, eq(expenses.isStockPurchase, false)),
    byCategory(revenues, b, r),
    revenueBySource(b, r),
    byCategory(expenses, b, r, eq(expenses.isStockPurchase, false)),
    dailyProfit(b, r),
    db
      .select({ type: equityEntries.type, total: sum(equityEntries.amount).mapWith(Number) })
      .from(equityEntries)
      .where(and(eq(equityEntries.businessId, b), lt(equityEntries.date, r.from)))
      .groupBy(equityEntries.type),
    profitFor(b, { before: r.from }),
    db
      .select({ date: equityEntries.date, type: equityEntries.type, amount: equityEntries.amount })
      .from(equityEntries)
      .where(and(eq(equityEntries.businessId, b), between(equityEntries.date, r.from, r.to))),
  ]);

  const capitalBefore =
    (equityBefore.find((e) => e.type === "contribution")?.total ?? 0) -
    (equityBefore.find((e) => e.type === "drawing")?.total ?? 0);
  const opening = capitalBefore + profitBefore.netProfit;

  const equityFor = (buckets: ReturnType<typeof monthBuckets>) =>
    equityTimeline(
      opening,
      fillSeries(buckets, daily.revenue, daily.costs).map((p) => {
        const inB = equityRows.filter((e) => e.date >= p.from && e.date <= p.to);
        return {
          key: p.key,
          label: p.label,
          from: p.from,
          to: p.to,
          profit: p.profit,
          contributions: inB
            .filter((e) => e.type === "contribution")
            .reduce((s, e) => s + e.amount, 0),
          drawings: inB.filter((e) => e.type === "drawing").reduce((s, e) => s + e.amount, 0),
        };
      }),
    );

  const revMap = new Map(daily.revenue.map((d) => [d.date, d.amount]));
  const costMap = new Map(daily.costs.map((d) => [d.date, d.amount]));
  const days = [...new Set([...revMap.keys(), ...costMap.keys()])].sort();
  const monthly = equityFor(monthBuckets(r));

  return {
    totals: {
      revenue: profit.revenue,
      cogs: profit.cogs,
      grossProfit: profit.grossProfit,
      grossMargin:
        profit.revenue > 0 ? Math.round((profit.grossProfit / profit.revenue) * 100) : null,
      /** Operating expenses (stock purchases excluded — see stockPurchases). */
      expenses: profit.operatingExpenses,
      stockLosses: profit.stockLosses,
      profit: profit.netProfit,
      margin: profit.margin,
      stockPurchases,
      revenueCount: rev.count,
      expenseCount: exp.count,
    },
    revenueByCategory: revCat,
    revenueBySource: revSrc,
    expensesByCategory: expCat,
    /** "expenses" in each point = all costs (COGS + expenses + losses); profit = net. */
    weekly: fillSeries(weekBuckets(r), daily.revenue, daily.costs),
    daily: days.map((date) => {
      const revenue = revMap.get(date) ?? 0;
      const costs = costMap.get(date) ?? 0;
      return { date, revenue, expenses: costs, profit: revenue - costs };
    }),
    equity: {
      opening,
      closing: monthly.at(-1)?.closing ?? opening,
      monthly,
      yearly: equityFor(yearBuckets(r)),
    },
  };
}

// ---------------------------------------------------------------- expenses / revenue

async function expenseBreakdown(actor: Actor, r: DateRange) {
  const b = actor.businessId;
  const [t, cats, methods, largest] = await Promise.all([
    total(expenses, b, r),
    byCategory(expenses, b, r),
    byMethod(expenses, b, r),
    db
      .select({
        id: expenses.id,
        date: expenses.date,
        amount: expenses.amount,
        category: categories.name,
        description: expenses.description,
      })
      .from(expenses)
      .innerJoin(categories, eq(categories.id, expenses.categoryId))
      .where(inRange(expenses, b, r))
      .orderBy(desc(expenses.amount))
      .limit(10),
  ]);
  return { total: t.total, count: t.count, byCategory: cats, byMethod: methods, largest };
}

async function revenueBySource(businessId: number, r: DateRange) {
  const source = sql<string>`coalesce(nullif(trim(${revenues.source}), ''), 'Other')`;
  const rows = await db
    .select({ label: source, amount: sum(revenues.amount).mapWith(Number), count: count() })
    .from(revenues)
    .where(inRange(revenues, businessId, r))
    .groupBy(source)
    .orderBy(desc(sum(revenues.amount)));
  return withShares(rows);
}

async function revenueReport(actor: Actor, r: DateRange) {
  const b = actor.businessId;
  const [t, sources, cats, methods] = await Promise.all([
    total(revenues, b, r),
    revenueBySource(b, r),
    byCategory(revenues, b, r),
    byMethod(revenues, b, r),
  ]);
  return { total: t.total, count: t.count, bySource: sources, byCategory: cats, byMethod: methods };
}

// ---------------------------------------------------------------- products

export const TOP_N = 10;

async function productPerformance(actor: Actor, r: DateRange, today: string) {
  const b = actor.businessId;
  const [all, sold] = await Promise.all([
    db
      .select({
        id: products.id,
        name: products.name,
        quantity: products.quantity,
        lowStockThreshold: products.lowStockThreshold,
        lastSaleDate: products.lastSaleDate,
        createdAt: products.createdAt,
      })
      .from(products)
      .where(eq(products.businessId, b)),
    productSales(b, r),
  ]);

  const days = rangeDays(r);
  const now = parseISO(today);
  const rows = all.map((p) => {
    const { qtySold, salesValue, creditQty } = sold.get(p.id) ?? {
      qtySold: 0,
      salesValue: 0,
      creditQty: 0,
    };
    const daysSinceLastSale = p.lastSaleDate ? differenceInCalendarDays(now, p.lastSaleDate) : null;
    return {
      id: p.id,
      name: p.name,
      inStock: p.quantity,
      qtySold,
      salesValue,
      creditQty,
      daysSinceLastSale,
      stagnant: isStagnant(p) != null,
      suggestion: restockSuggestion({
        quantity: p.quantity,
        lowStockThreshold: p.lowStockThreshold,
        qtySold,
        rangeDays: days,
        daysSinceLastSale,
      }),
    };
  });

  const top = rows
    .filter((p) => p.qtySold > 0)
    .sort(bySales)
    .slice(0, TOP_N);
  const topIds = new Set(top.map((p) => p.id));
  const slow = rows
    .filter((p) => !topIds.has(p.id))
    .sort(
      (a, b) =>
        a.qtySold - b.qtySold || (b.daysSinceLastSale ?? 1e9) - (a.daysSinceLastSale ?? 1e9),
    )
    .slice(0, TOP_N);

  return {
    totalSold: rows.reduce((s, p) => s + p.qtySold, 0),
    totalValue: rows.reduce((s, p) => s + p.salesValue, 0),
    productCount: rows.length,
    top,
    slow,
    suggestions: rows.flatMap((p) => (p.suggestion ? [{ name: p.name, text: p.suggestion }] : [])),
  };
}

// ---------------------------------------------------------------- dispatcher

export async function getReport(
  actor: Actor,
  type: ReportType,
  range: DateRange,
  today = todayISO(),
) {
  requireOwner(actor);
  checkRange(range);
  const business = await businessInfo(actor.businessId);
  const generatedAt = new Date();
  const meta = { type, title: REPORT_TITLES[type], range, business, generatedAt };
  switch (type) {
    case "pnl":
      return { ...meta, type: "pnl" as const, data: await profitAndLoss(actor, range) };
    case "expenses":
      return { ...meta, type: "expenses" as const, data: await expenseBreakdown(actor, range) };
    case "revenue":
      return { ...meta, type: "revenue" as const, data: await revenueReport(actor, range) };
    case "products":
      return {
        ...meta,
        type: "products" as const,
        data: await productPerformance(actor, range, today),
      };
  }
  throw new AppError("Unknown report type.");
}

export type Report = Awaited<ReturnType<typeof getReport>>;
export type ReportOf<T extends ReportType> = Extract<Report, { type: T }>;
