/**
 * Profit figures shared by the dashboard and the reports.
 *
 * Stock bought through stock-in is not a loss when it's paid for: its cost
 * reaches profit as cost of goods sold (revenues.cost) when it sells, or as
 * a stock loss when it's written off as damaged / expired / lost.
 */
import { type SQL, and, between, eq, sql, sum } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

import { db } from "#/db";
import { expenses, revenues, stockMovements } from "#/db/schema";
import type { DailyAmount } from "#/domain/dashboard";
import { APP_TIMEZONE } from "#/domain/dates";
import { type DateRange, type Profit, profitStatement } from "#/domain/finance";

/** Calendar date in the app's time zone (Ethiopia) of a timestamp column. */
export const localDate = (col: PgColumn) =>
  sql<string>`(${col} at time zone ${sql.raw(`'${APP_TIMEZONE}'`)})::date`;

/** Restrict a dated column to a range, or to everything before `before`. */
export type Window = DateRange | { before: string } | undefined;

function inWindow(col: PgColumn | SQL, w: Window) {
  if (!w) return undefined;
  if ("before" in w) return sql`${col} < ${w.before}`;
  return sql`${col} between ${w.from} and ${w.to}`;
}

const lossDate = localDate(stockMovements.createdAt);
const isLoss = and(eq(stockMovements.type, "out"), eq(stockMovements.reason, "adjustment"));
const lossValue = sql`${stockMovements.quantity} * coalesce(${stockMovements.unitCost}, 0)`;

/** Profit statement for a business over a window (all time when omitted). */
export async function profitFor(businessId: number, w?: Window): Promise<Profit> {
  const [[rev], [opex], [losses]] = await Promise.all([
    db
      .select({
        revenue: sum(revenues.amount).mapWith(Number),
        cogs: sum(revenues.cost).mapWith(Number),
      })
      .from(revenues)
      .where(and(eq(revenues.businessId, businessId), inWindow(revenues.date, w))),
    db
      .select({ total: sum(expenses.amount).mapWith(Number) })
      .from(expenses)
      .where(
        and(
          eq(expenses.businessId, businessId),
          eq(expenses.isStockPurchase, false),
          inWindow(expenses.date, w),
        ),
      ),
    db
      .select({ total: sum(lossValue).mapWith(Number) })
      .from(stockMovements)
      .where(and(eq(stockMovements.businessId, businessId), isLoss, inWindow(lossDate, w))),
  ]);
  return profitStatement({
    revenue: rev?.revenue ?? 0,
    cogs: rev?.cogs ?? 0,
    operatingExpenses: opex?.total ?? 0,
    stockLosses: losses?.total ?? 0,
  });
}

/** Cash paid for stock (stock-in purchases) in the window — shown for information. */
export async function stockPurchasesFor(businessId: number, w?: Window) {
  const [row] = await db
    .select({ total: sum(expenses.amount).mapWith(Number) })
    .from(expenses)
    .where(
      and(
        eq(expenses.businessId, businessId),
        eq(expenses.isStockPurchase, true),
        inWindow(expenses.date, w),
      ),
    );
  return row?.total ?? 0;
}

/**
 * Daily revenue and daily costs (COGS + operating expenses + stock losses),
 * ready for fillSeries(): its "expenses" side becomes total costs, so each
 * bucket's profit is net profit.
 */
export async function dailyProfit(
  businessId: number,
  r: DateRange,
): Promise<{ revenue: DailyAmount[]; costs: DailyAmount[] }> {
  const [rev, opex, losses] = await Promise.all([
    db
      .select({
        date: revenues.date,
        amount: sum(revenues.amount).mapWith(Number),
        cost: sum(revenues.cost).mapWith(Number),
      })
      .from(revenues)
      .where(and(eq(revenues.businessId, businessId), between(revenues.date, r.from, r.to)))
      .groupBy(revenues.date),
    db
      .select({ date: expenses.date, amount: sum(expenses.amount).mapWith(Number) })
      .from(expenses)
      .where(
        and(
          eq(expenses.businessId, businessId),
          eq(expenses.isStockPurchase, false),
          between(expenses.date, r.from, r.to),
        ),
      )
      .groupBy(expenses.date),
    db
      .select({ date: lossDate, amount: sum(lossValue).mapWith(Number) })
      .from(stockMovements)
      .where(
        and(eq(stockMovements.businessId, businessId), isLoss, between(lossDate, r.from, r.to)),
      )
      .groupBy(lossDate),
  ]);

  const costs = new Map<string, number>();
  const add = (date: string, amount: number) =>
    amount && costs.set(date, (costs.get(date) ?? 0) + amount);
  for (const d of rev) add(d.date, d.cost);
  for (const d of opex) add(d.date, d.amount);
  for (const d of losses) add(String(d.date), d.amount);

  return {
    revenue: rev.map((d) => ({ date: d.date, amount: d.amount })),
    costs: [...costs]
      .map(([date, amount]) => ({ date, amount }))
      .sort((a, b) => (a.date < b.date ? -1 : 1)),
  };
}
