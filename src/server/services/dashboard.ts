import { parseISO } from "date-fns";
import { and, desc, eq, gt, ne, sql, sum } from "drizzle-orm";

import { db } from "#/db";
import {
  categories,
  creditSales,
  equityEntries,
  expenses,
  products,
  revenues,
  sales,
  user,
} from "#/db/schema";
import { chartBuckets, fillSeries, ownerEquity } from "#/domain/dashboard";
import { todayISO } from "#/domain/dates";
import { type Period, type Profit, comparisonRange, periodRange } from "#/domain/finance";

import { type Actor, notFound, requireOwner } from "./actor";
import { type AppAlert, currentAlerts } from "./alerts";
import { topProducts } from "./product-sales";
import { dailyProfit, profitFor, stockPurchasesFor } from "./profit";
import { supplierDebt } from "./suppliers";

export type DashboardAlert = AppAlert;

async function recentTransactions(businessId: number) {
  const [exp, rev] = await Promise.all([
    db
      .select({
        id: expenses.id,
        amount: expenses.amount,
        date: expenses.date,
        createdAt: expenses.createdAt,
        category: categories.name,
        description: expenses.description,
      })
      .from(expenses)
      .innerJoin(categories, eq(categories.id, expenses.categoryId))
      .where(eq(expenses.businessId, businessId))
      .orderBy(desc(expenses.date), desc(expenses.id))
      .limit(5),
    db
      .select({
        id: revenues.id,
        amount: revenues.amount,
        date: revenues.date,
        createdAt: revenues.createdAt,
        category: categories.name,
        description: sql<string | null>`coalesce(${revenues.description}, ${revenues.source})`,
      })
      .from(revenues)
      .innerJoin(categories, eq(categories.id, revenues.categoryId))
      .where(eq(revenues.businessId, businessId))
      .orderBy(desc(revenues.date), desc(revenues.id))
      .limit(5),
  ]);
  return [
    ...exp.map((e) => ({ ...e, type: "expense" as const })),
    ...rev.map((r) => ({ ...r, type: "revenue" as const })),
  ]
    .sort((a, b) =>
      a.date === b.date ? b.createdAt.getTime() - a.createdAt.getTime() : a.date < b.date ? 1 : -1,
    )
    .slice(0, 5)
    .map((t) => ({
      id: t.id,
      type: t.type,
      amount: t.amount,
      date: t.date,
      category: t.category,
      description: t.description,
    }));
}

const TOP_PRODUCTS = 5;

/** Total customers owe, and how many loans are past their due date. */
async function customerDebt(businessId: number, today: string) {
  const [r] = await db
    .select({
      total: sum(creditSales.remainingBalance).mapWith(Number),
      overdue: sql<number>`count(*) filter (where ${creditSales.dueDate} < ${today})`.mapWith(
        Number,
      ),
    })
    .from(creditSales)
    .where(
      and(
        eq(creditSales.businessId, businessId),
        ne(creditSales.status, "deleted"),
        gt(creditSales.remainingBalance, 0),
      ),
    );
  return { total: r?.total ?? 0, overdue: r?.overdue ?? 0 };
}

export async function getDashboard(actor: Actor, period: Period, today = todayISO()) {
  requireOwner(actor);
  const b = actor.businessId;
  const range = periodRange(period, parseISO(today));
  const prev = comparisonRange(period, today);
  const buckets = chartBuckets(period, today);
  const chartRange = { from: buckets[0].from, to: buckets[buckets.length - 1].to };

  const [
    current,
    previous,
    allTime,
    stockPurchases,
    equity,
    daily,
    recent,
    alerts,
    top,
    owedToYou,
    youOwe,
  ] = await Promise.all([
    profitFor(b, range),
    profitFor(b, prev),
    profitFor(b),
    stockPurchasesFor(b, range),
    db
      .select({ type: equityEntries.type, total: sum(equityEntries.amount).mapWith(Number) })
      .from(equityEntries)
      .where(eq(equityEntries.businessId, b))
      .groupBy(equityEntries.type),
    dailyProfit(b, chartRange),
    recentTransactions(b),
    currentAlerts(b, today),
    topProducts(b, range, TOP_PRODUCTS),
    customerDebt(b, today),
    supplierDebt(b, today),
  ]);

  const contributions = equity.find((e) => e.type === "contribution")?.total ?? 0;
  const drawings = equity.find((e) => e.type === "drawing")?.total ?? 0;
  const summary = (p: Profit) => ({
    revenue: p.revenue,
    cogs: p.cogs,
    grossProfit: p.grossProfit,
    /** Operating expenses + stock losses (everything after gross profit). */
    expenses: p.operatingExpenses + p.stockLosses,
    operatingExpenses: p.operatingExpenses,
    stockLosses: p.stockLosses,
    profit: p.netProfit,
    margin: p.margin,
  });

  return {
    period,
    range,
    totals: { ...summary(current), stockPurchases },
    previous: summary(previous),
    equity: {
      total: ownerEquity({ contributions, drawings, netProfit: allTime.netProfit }),
      contributions,
      drawings,
      retained: allTime.netProfit,
    },
    /** Per bucket: revenue, costs (COGS + expenses + losses) as "expenses", net profit. */
    series: fillSeries(buckets, daily.revenue, daily.costs),
    recent,
    alerts,
    /** Best sellers of the selected period, by sales value. */
    topProducts: top,
    credit: { owedToYou, youOwe },
  };
}

export type DashboardData = Awaited<ReturnType<typeof getDashboard>>;

export async function addEquityEntry(
  actor: Actor,
  data: { type: "contribution" | "drawing"; amount: number; date: string; note: string | null },
) {
  requireOwner(actor);
  const [row] = await db
    .insert(equityEntries)
    .values({ ...data, businessId: actor.businessId, createdBy: actor.id })
    .returning({ id: equityEntries.id });
  return row.id;
}

/** Capital and withdrawal entries, newest first. */
export async function listEquity(actor: Actor) {
  requireOwner(actor);
  return db
    .select({
      id: equityEntries.id,
      type: equityEntries.type,
      amount: equityEntries.amount,
      date: equityEntries.date,
      note: equityEntries.note,
    })
    .from(equityEntries)
    .where(eq(equityEntries.businessId, actor.businessId))
    .orderBy(desc(equityEntries.date), desc(equityEntries.id));
}

export async function deleteEquityEntry(actor: Actor, id: number) {
  requireOwner(actor);
  const [gone] = await db
    .delete(equityEntries)
    .where(and(eq(equityEntries.id, id), eq(equityEntries.businessId, actor.businessId)))
    .returning();
  return gone ?? notFound("Entry");
}

/** Which first steps a new shop has done. */
export async function setupProgress(actor: Actor) {
  requireOwner(actor);
  const b = actor.businessId;
  const [product, cashier, sale, loan] = await Promise.all([
    db.select({ id: products.id }).from(products).where(eq(products.businessId, b)).limit(1),
    db
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.businessId, b), eq(user.role, "cashier")))
      .limit(1),
    db.select({ id: sales.id }).from(sales).where(eq(sales.businessId, b)).limit(1),
    db
      .select({ id: creditSales.id })
      .from(creditSales)
      .where(eq(creditSales.businessId, b))
      .limit(1),
  ]);
  return {
    hasProducts: product.length > 0,
    hasCashiers: cashier.length > 0,
    hasSales: sale.length > 0 || loan.length > 0,
  };
}
