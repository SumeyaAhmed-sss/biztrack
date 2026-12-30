import { db } from "#/db";
import { businesses } from "#/db/schema";
import { todayISO } from "#/domain/dates";

import { emailDigest, syncAlerts } from "./alerts";
import { markOverdue } from "./credit";
import { recheckPendingPayments } from "./payments";

export type AlertJobSummary = {
  businesses: number;
  overdueMarked: number;
  paymentsSettled: number;
  created: number;
  reactivated: number;
  resolved: number;
  emailed: number;
  failed: { businessId: number; error: string }[];
};

/**
 * Scheduled job (see vercel.json): settle online payments whose webhook was lost,
 * mark overdue loans, sync alerts for every business and email new alerts. One business failing never stops the others.
 */
export async function runAlertJob(today = todayISO(), now = new Date()): Promise<AlertJobSummary> {
  const summary: AlertJobSummary = {
    businesses: 0,
    overdueMarked: 0,
    paymentsSettled: 0,
    created: 0,
    reactivated: 0,
    resolved: 0,
    emailed: 0,
    failed: [],
  };
  // first, so a payment that just arrived doesn't raise an alert
  const recheck = await recheckPendingPayments(now);
  summary.paymentsSettled = recheck.settled;
  summary.failed.push(...recheck.failed);
  summary.overdueMarked = await markOverdue(undefined, today);
  const all = await db.select({ id: businesses.id }).from(businesses);
  for (const { id } of all) {
    try {
      const r = await syncAlerts(id, today, now);
      summary.created += r.created;
      summary.reactivated += r.reactivated;
      summary.resolved += r.resolved;
      summary.emailed += await emailDigest(id, now);
      summary.businesses += 1;
    } catch (err) {
      summary.failed.push({
        businessId: id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return summary;
}
