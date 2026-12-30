import {
  eachDayOfInterval,
  endOfDay,
  endOfMonth,
  endOfWeek,
  format,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
  subMonths,
} from "date-fns";

import type { Cents } from "./money.ts";

export type Period = "day" | "week" | "month";

export type DateRange = { from: string; to: string }; // inclusive, YYYY-MM-DD

export const ymd = (d: Date) => format(d, "yyyy-MM-dd");

/** Date range covering the current day/week/month around `now`. Weeks start on Monday. */
export function periodRange(period: Period, now = new Date()): DateRange {
  switch (period) {
    case "day":
      return { from: ymd(startOfDay(now)), to: ymd(endOfDay(now)) };
    case "week":
      return {
        from: ymd(startOfWeek(now, { weekStartsOn: 1 })),
        to: ymd(endOfWeek(now, { weekStartsOn: 1 })),
      };
    case "month":
      return { from: ymd(startOfMonth(now)), to: ymd(endOfMonth(now)) };
  }
}

/**
 * What to compare the current period with: yesterday, or the same days of the
 * previous week/month up to `today` (YYYY-MM-DD). Comparing a half-finished month
 * with a full one would always look like a fall.
 */
export function comparisonRange(period: Period, today: string): DateRange {
  const t = parseISO(today);
  switch (period) {
    case "day":
      return periodRange("day", subDays(t, 1));
    case "week":
      return { from: periodRange("week", subDays(t, 7)).from, to: ymd(subDays(t, 7)) };
    case "month": {
      const sameDay = subMonths(t, 1); // clamped: 31 March → 28 February
      return { from: ymd(startOfMonth(sameDay)), to: ymd(sameDay) };
    }
  }
}

export function netProfit(revenue: Cents, expenses: Cents): Cents {
  return revenue - expenses;
}

export type DailyTotal = { date: string; amount: Cents };
export type DailySeriesPoint = { date: string; revenue: Cents; expenses: Cents };

/** Fill a revenue-vs-expense series for the last `days` days (oldest first), zero-filling gaps. */
export function dailySeries(
  revenue: DailyTotal[],
  expenses: DailyTotal[],
  days = 7,
  now = new Date(),
): DailySeriesPoint[] {
  const rev = new Map(revenue.map((r) => [r.date, r.amount]));
  const exp = new Map(expenses.map((e) => [e.date, e.amount]));
  return eachDayOfInterval({ start: subDays(startOfDay(now), days - 1), end: startOfDay(now) }).map(
    (d) => {
      const key = ymd(d);
      return { date: key, revenue: rev.get(key) ?? 0, expenses: exp.get(key) ?? 0 };
    },
  );
}

/** Inputs to the profit statement for one period (all integer cents). */
export type ProfitInputs = {
  revenue: Cents;
  /** Cost of goods sold: cost price of the stock that the revenue paid for. */
  cogs: Cents;
  /** Expenses except stock purchases (rent, wages, transport…). */
  operatingExpenses: Cents;
  /** Cost of stock written off as damaged, expired or lost. */
  stockLosses: Cents;
};

export type Profit = ProfitInputs & {
  grossProfit: Cents;
  /** Everything subtracted from revenue: COGS + operating expenses + stock losses. */
  costs: Cents;
  netProfit: Cents;
  /** Net margin in whole percent, null without revenue. */
  margin: number | null;
};

/**
 * Accrual-style profit for a shop: buying stock is not a loss, selling it is
 * what moves its cost into the statement.
 *   gross profit = revenue − COGS
 *   net profit   = gross profit − operating expenses − stock losses
 */
export function profitStatement(i: ProfitInputs): Profit {
  const grossProfit = i.revenue - i.cogs;
  const costs = i.cogs + i.operatingExpenses + i.stockLosses;
  const netProfit = i.revenue - costs;
  return {
    ...i,
    grossProfit,
    costs,
    netProfit,
    margin: i.revenue > 0 ? Math.round((netProfit / i.revenue) * 100) : null,
  };
}

/**
 * Cost to recognise with one credit payment. Pro rata to the amount paid;
 * the payment that settles the loan takes whatever cost is left, so the
 * recognised parts always add up to the loan's full cost.
 */
export function creditPaymentCost(loan: {
  cost: Cents;
  amount: Cents;
  payment: Cents;
  remainingAfter: Cents;
  costRecognisedBefore: Cents;
}): Cents {
  const left = Math.max(0, loan.cost - loan.costRecognisedBefore);
  if (loan.remainingAfter <= 0 || loan.amount <= 0) return left;
  return Math.min(left, Math.floor((loan.cost * loan.payment) / loan.amount));
}

/** Weighted-average unit cost after receiving `inQty` units at `inCost` each. */
export function averageCost(
  stock: { quantity: number; unitCost: Cents },
  inQty: number,
  inCost: Cents,
): Cents {
  if (stock.quantity <= 0) return inCost;
  return Math.round((stock.quantity * stock.unitCost + inQty * inCost) / (stock.quantity + inQty));
}

/**
 * Cost per unit after goods bought for `value` leave stock again: the reverse of
 * averageCost(). Keeps the current cost when nothing is left, or when so much was
 * sold meanwhile that the rest would be worth nothing.
 */
export function costWithout(
  stock: { quantity: number; unitCost: Cents },
  quantity: number,
  value: Cents,
): Cents {
  const left = stock.quantity - quantity;
  if (left <= 0) return stock.unitCost;
  const cost = Math.round((stock.quantity * stock.unitCost - value) / left);
  return cost > 0 ? cost : stock.unitCost;
}
