import { describe, expect, it } from "vite-plus/test";

import { nextDueDate, recurringDue } from "../recurring.ts";

describe("nextDueDate", () => {
  it("adds a week", () => {
    expect(nextDueDate("2026-11-28", "weekly")).toBe("2026-12-05");
  });
  it("adds a month and keeps the anchor day across short months", () => {
    expect(nextDueDate("2026-01-31", "monthly", 31)).toBe("2026-02-28");
    expect(nextDueDate("2026-02-28", "monthly", 31)).toBe("2026-03-31");
    expect(nextDueDate("2026-11-15", "monthly", 15)).toBe("2026-12-15");
    expect(nextDueDate("2026-12-01", "monthly")).toBe("2027-01-01");
  });
});

describe("recurringDue", () => {
  it("reminds 3 days ahead, on the day and when overdue", () => {
    expect(recurringDue("2026-11-21", "2026-11-17")).toBeNull();
    expect(recurringDue("2026-11-20", "2026-11-17")).toEqual({ status: "upcoming", days: 3 });
    expect(recurringDue("2026-11-17", "2026-11-17")).toEqual({ status: "due", days: 0 });
    expect(recurringDue("2026-11-10", "2026-11-17")).toEqual({ status: "overdue", days: 7 });
  });
});
