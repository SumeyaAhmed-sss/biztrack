import { format, parseISO } from "date-fns";

import { APP_TIMEZONE } from "#/domain/dates";

/** 1536 → "1.5 KB" */
export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

/**
 * Show a timestamp in shop time. Plain date-fns uses the server's timezone while
 * rendering and the browser's afterwards, so times jumped by hours.
 */
export function formatTime(at: Date, pattern = "d MMM yyyy, HH:mm") {
  // sv-SE writes "2026-12-23 14:05:00"
  const wallClock = at.toLocaleString("sv-SE", { timeZone: APP_TIMEZONE });
  return format(parseISO(wallClock.replace(" ", "T")), pattern);
}
