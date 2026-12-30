import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  endOfMonth,
  endOfWeek,
  endOfYear,
  format,
  max,
  min,
  parseISO,
  startOfMonth,
  startOfWeek,
  startOfYear,
  subMonths,
} from "date-fns";

import type { Bucket } from "./dashboard.ts";
import type { Cents } from "./money.ts";

const ymd = (d: Date) => format(d, "yyyy-MM-dd");

export type DateRange = { from: string; to: string };

/** Inclusive number of days in a range. */
export function rangeDays(r: DateRange): number {
  return differenceInCalendarDays(parseISO(r.to), parseISO(r.from)) + 1;
}

export const MAX_REPORT_DAYS = 3 * 366;

export type RangePreset =
  | "this_month"
  | "last_month"
  | "last_3_months"
  | "this_year"
  | "last_12_months";

export const RANGE_PRESETS: { value: RangePreset; label: string }[] = [
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "last_3_months", label: "Last 3 months" },
  { value: "this_year", label: "This year" },
  { value: "last_12_months", label: "Last 12 months" },
];

export function presetRange(preset: RangePreset, today: string): DateRange {
  const t = parseISO(today);
  switch (preset) {
    case "this_month":
      return { from: ymd(startOfMonth(t)), to: today };
    case "last_month": {
      const m = subMonths(t, 1);
      return { from: ymd(startOfMonth(m)), to: ymd(endOfMonth(m)) };
    }
    case "last_3_months":
      return { from: ymd(startOfMonth(subMonths(t, 2))), to: today };
    case "this_year":
      return { from: ymd(startOfYear(t)), to: today };
    case "last_12_months":
      return { from: ymd(startOfMonth(subMonths(t, 11))), to: today };
  }
}

/** Monday-start weeks overlapping the range, clipped to it. */
export function weekBuckets(r: DateRange): Bucket[] {
  const from = parseISO(r.from);
  const to = parseISO(r.to);
  const out: Bucket[] = [];
  for (let s = startOfWeek(from, { weekStartsOn: 1 }); s <= to; s = addDays(s, 7)) {
    const a = max([s, from]);
    const b = min([endOfWeek(s, { weekStartsOn: 1 }), to]);
    out.push({ key: ymd(s), label: format(a, "d MMM"), from: ymd(a), to: ymd(b) });
  }
  return out;
}

/** Calendar months overlapping the range, clipped to it. */
export function monthBuckets(r: DateRange): Bucket[] {
  const from = parseISO(r.from);
  const to = parseISO(r.to);
  const out: Bucket[] = [];
  for (let s = startOfMonth(from); s <= to; s = addMonths(s, 1)) {
    const a = max([s, from]);
    const b = min([endOfMonth(s), to]);
    out.push({ key: format(s, "yyyy-MM"), label: format(s, "MMM yyyy"), from: ymd(a), to: ymd(b) });
  }
  return out;
}

/** Calendar years overlapping the range, clipped to it. */
export function yearBuckets(r: DateRange): Bucket[] {
  const from = parseISO(r.from);
  const to = parseISO(r.to);
  const out: Bucket[] = [];
  for (let y = from.getFullYear(); y <= to.getFullYear(); y++) {
    const s = new Date(y, 0, 1);
    const a = max([s, from]);
    const b = min([endOfYear(s), to]);
    out.push({ key: String(y), label: String(y), from: ymd(a), to: ymd(b) });
  }
  return out;
}

export type EquityPeriodInput = Bucket & {
  contributions: Cents;
  drawings: Cents;
  profit: Cents;
};
export type EquityPeriod = EquityPeriodInput & { opening: Cents; closing: Cents };

/** Running owner equity: each period's closing = opening + capital − drawings + profit. */
export function equityTimeline(opening: Cents, periods: EquityPeriodInput[]): EquityPeriod[] {
  let running = opening;
  return periods.map((p) => {
    const start = running;
    running = start + p.contributions - p.drawings + p.profit;
    return { ...p, opening: start, closing: running };
  });
}

/** Share of each row in the total, as whole-number percentages. */
export function withShares<T extends { amount: Cents }>(rows: T[]): (T & { share: number })[] {
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return rows.map((r) => ({ ...r, share: total > 0 ? Math.round((r.amount / total) * 100) : 0 }));
}

export type ProductStats = {
  quantity: number; // in stock now
  lowStockThreshold: number;
  qtySold: number; // in the report range
  rangeDays: number;
  daysSinceLastSale: number | null; // null = never sold
};

/**
 * Restocking advice for the product performance report.
 * Fast sellers that will run out soon → restock; unsold stock → don't reorder.
 */
export function restockSuggestion(p: ProductStats): string | null {
  const perDay = p.rangeDays > 0 ? p.qtySold / p.rangeDays : 0;
  if (p.quantity <= 0 && p.qtySold > 0) return "Out of stock — restock now";
  if (perDay > 0) {
    const daysLeft = p.quantity / perDay;
    if (daysLeft <= 7 || p.quantity <= p.lowStockThreshold)
      return `Restock soon — about ${Math.max(Math.floor(daysLeft), 0)} days of stock left`;
  }
  if (p.qtySold === 0 && p.quantity > 0) {
    if (p.daysSinceLastSale == null || p.daysSinceLastSale >= 30)
      return "Not selling — don't reorder; consider a discount";
    return "No sales in this period — hold off on reordering";
  }
  return null;
}
