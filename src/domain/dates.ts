/** Businesses operate in Ethiopian time (UTC+3, no DST). */
export const APP_TIMEZONE = "Africa/Addis_Ababa";

/** Today's date (YYYY-MM-DD) in the business timezone. */
export function todayISO(now = new Date(), timeZone = APP_TIMEZONE): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
}

export function isISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}
