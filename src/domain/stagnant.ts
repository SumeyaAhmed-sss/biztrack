import { differenceInCalendarDays } from "date-fns";

export const STAGNANT_THRESHOLD_DAYS = 30;
export const STAGNANT_SNOOZE_DAYS = 7;

export type StagnantSuggestion = {
  days: number;
  severity: "warning" | "danger";
  suggestion: "Offer 10% discount" | "Offer 20% discount" | "Consider returning to supplier";
};

/**
 * Spec (Stagnant Stock Alerts):
 *  30–45 days → "Offer 10% discount"
 *  46–60 days → "Offer 20% discount"
 *  > 60 days  → "Consider returning to supplier"
 * Products never sold are measured from when they were added.
 */
export function daysWithoutSale(
  lastSaleDate: Date | null,
  createdAt: Date,
  now = new Date(),
): number {
  return differenceInCalendarDays(now, lastSaleDate ?? createdAt);
}

export function stagnantSuggestion(days: number): StagnantSuggestion | null {
  if (days < STAGNANT_THRESHOLD_DAYS) return null;
  if (days <= 45) return { days, severity: "warning", suggestion: "Offer 10% discount" };
  if (days <= 60) return { days, severity: "warning", suggestion: "Offer 20% discount" };
  return { days, severity: "danger", suggestion: "Consider returning to supplier" };
}

export function isStagnant(
  product: { quantity: number; lastSaleDate: Date | null; createdAt: Date },
  now = new Date(),
): StagnantSuggestion | null {
  // Nothing on the shelf → nothing stagnant.
  if (product.quantity <= 0) return null;
  return stagnantSuggestion(daysWithoutSale(product.lastSaleDate, product.createdAt, now));
}
