import {
  addMonths,
  addWeeks,
  differenceInCalendarDays,
  format,
  getDate,
  parseISO,
  setDate,
} from "date-fns";

export type Recurrence = "weekly" | "monthly";

export const RECURRING_REMIND_DAYS = 3;

/**
 * Next due date after `current`. Monthly bills keep their day of month
 * (`anchorDay`, e.g. the 31st) and clamp to the month's last day when needed.
 */
export function nextDueDate(current: string, recurrence: Recurrence, anchorDay?: number): string {
  const d = parseISO(current);
  if (recurrence === "weekly") return format(addWeeks(d, 1), "yyyy-MM-dd");
  const next = addMonths(d, 1); // date-fns clamps 31 Jan → 28/29 Feb
  if (anchorDay && anchorDay > getDate(next)) {
    const lastDay = getDate(new Date(next.getFullYear(), next.getMonth() + 1, 0));
    return format(setDate(next, Math.min(anchorDay, lastDay)), "yyyy-MM-dd");
  }
  return format(next, "yyyy-MM-dd");
}

export type RecurringDue = { status: "upcoming" | "due" | "overdue"; days: number } | null;

/** Whether a recurring expense needs a reminder today (within 3 days or past due). */
export function recurringDue(nextDue: string, today: string): RecurringDue {
  const days = differenceInCalendarDays(parseISO(nextDue), parseISO(today));
  if (days > RECURRING_REMIND_DAYS) return null;
  if (days > 0) return { status: "upcoming", days };
  if (days === 0) return { status: "due", days: 0 };
  return { status: "overdue", days: -days };
}
