import {
  addDays,
  addMonths,
  addWeeks,
  endOfMonth,
  endOfWeek,
  format,
  parseISO,
  startOfMonth,
  startOfWeek,
} from "date-fns";

import type { Period } from "./finance.ts";
import type { Cents } from "./money.ts";

export type Bucket = { key: string; label: string; from: string; to: string };
export type SeriesPoint = Bucket & { revenue: Cents; expenses: Cents; profit: Cents };

const ymd = (d: Date) => format(d, "yyyy-MM-dd");

/** How many buckets the chart shows for each period view. */
export const BUCKET_COUNT: Record<Period, number> = { day: 7, week: 8, month: 6 };

/**
 * Chart buckets ending at `today` (YYYY-MM-DD, business timezone), oldest first:
 * day → last 7 days, week → last 8 Monday-weeks, month → last 6 months.
 */
export function chartBuckets(period: Period, today: string): Bucket[] {
  const t = parseISO(today);
  const n = BUCKET_COUNT[period];
  return Array.from({ length: n }, (_, i) => {
    const offset = i - (n - 1);
    switch (period) {
      case "day": {
        const d = addDays(t, offset);
        return { key: ymd(d), label: format(d, "EEE d"), from: ymd(d), to: ymd(d) };
      }
      case "week": {
        const s = startOfWeek(addWeeks(t, offset), { weekStartsOn: 1 });
        return {
          key: ymd(s),
          label: format(s, "d MMM"),
          from: ymd(s),
          to: ymd(endOfWeek(s, { weekStartsOn: 1 })),
        };
      }
      case "month": {
        const s = startOfMonth(addMonths(t, offset));
        return { key: ymd(s), label: format(s, "MMM yyyy"), from: ymd(s), to: ymd(endOfMonth(s)) };
      }
    }
  });
}

export type DailyAmount = { date: string; amount: Cents };

/** Sum daily totals into buckets (dates outside every bucket are ignored). */
export function fillSeries(
  buckets: Bucket[],
  revenue: DailyAmount[],
  expenses: DailyAmount[],
): SeriesPoint[] {
  const sumIn = (rows: DailyAmount[], b: Bucket) =>
    rows.reduce((s, r) => (r.date >= b.from && r.date <= b.to ? s + r.amount : s), 0);
  return buckets.map((b) => {
    const rev = sumIn(revenue, b);
    const exp = sumIn(expenses, b);
    return { ...b, revenue: rev, expenses: exp, profit: rev - exp };
  });
}

/**
 * Owner equity = capital contributed − drawings + retained earnings
 * (all-time net profit). Unsold stock is part of it: buying stock moves
 * cash into goods without changing equity.
 */
export function ownerEquity(t: { contributions: Cents; drawings: Cents; netProfit: Cents }): Cents {
  return t.contributions - t.drawings + t.netProfit;
}

/** % change from `previous` to `current`, or null when there's no baseline. */
export function percentChange(current: Cents, previous: Cents): number | null {
  if (previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}
