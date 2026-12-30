import { describe, expect, it } from "vite-plus/test";

import { chartBuckets, fillSeries, ownerEquity, percentChange } from "../dashboard.ts";

const today = "2026-11-17"; // Tuesday

describe("chartBuckets", () => {
  it("day view: last 7 days ending today", () => {
    const b = chartBuckets("day", today);
    expect(b).toHaveLength(7);
    expect(b[0]).toMatchObject({ from: "2026-11-11", to: "2026-11-11" });
    expect(b[6]).toMatchObject({ from: today, to: today, label: "Tue 17" });
  });

  it("week view: 8 Monday-start weeks, current week last", () => {
    const b = chartBuckets("week", today);
    expect(b).toHaveLength(8);
    expect(b[7]).toMatchObject({ from: "2026-11-16", to: "2026-11-22" });
    expect(b[0]).toMatchObject({ from: "2026-09-28", to: "2026-10-04" });
  });

  it("month view: last 6 months, across a year boundary", () => {
    const b = chartBuckets("month", "2026-02-10");
    expect(b.map((x) => x.from)).toEqual([
      "2025-09-01",
      "2025-10-01",
      "2025-11-01",
      "2025-12-01",
      "2026-01-01",
      "2026-02-01",
    ]);
    expect(b[5].to).toBe("2026-02-28");
  });
});

describe("fillSeries", () => {
  it("sums daily amounts into buckets and computes profit", () => {
    const buckets = chartBuckets("week", today);
    const s = fillSeries(
      buckets,
      [
        { date: "2026-11-16", amount: 1_000 },
        { date: "2026-11-17", amount: 500 },
        { date: "2026-11-10", amount: 200 },
        { date: "2020-01-01", amount: 9_999 }, // outside → ignored
      ],
      [{ date: "2026-11-17", amount: 300 }],
    );
    expect(s[7]).toMatchObject({ revenue: 1_500, expenses: 300, profit: 1_200 });
    expect(s[6]).toMatchObject({ revenue: 200, expenses: 0 });
    expect(s.reduce((t, p) => t + p.revenue, 0)).toBe(1_700);
  });
});

describe("equity & change", () => {
  it("computes owner equity", () => {
    expect(ownerEquity({ contributions: 50_000, drawings: 10_000, netProfit: 18_000 })).toBe(
      58_000,
    );
  });
  it("percent change handles zero baselines", () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(-50, 100)).toBe(-150);
    expect(percentChange(100, 0)).toBeNull();
  });
});
