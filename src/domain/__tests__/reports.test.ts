import { describe, expect, it } from "vite-plus/test";

import {
  equityTimeline,
  monthBuckets,
  presetRange,
  rangeDays,
  restockSuggestion,
  weekBuckets,
  withShares,
  yearBuckets,
} from "../reports.ts";

describe("ranges", () => {
  it("presets relative to today", () => {
    expect(presetRange("this_month", "2026-11-17")).toEqual({
      from: "2026-11-01",
      to: "2026-11-17",
    });
    expect(presetRange("last_month", "2026-01-10")).toEqual({
      from: "2025-12-01",
      to: "2025-12-31",
    });
    expect(presetRange("last_12_months", "2026-11-17")).toEqual({
      from: "2025-12-01",
      to: "2026-11-17",
    });
    expect(presetRange("this_year", "2026-11-17").from).toBe("2026-01-01");
  });

  it("counts days inclusively", () => {
    expect(rangeDays({ from: "2026-11-01", to: "2026-11-30" })).toBe(30);
    expect(rangeDays({ from: "2026-11-17", to: "2026-11-17" })).toBe(1);
  });
});

describe("buckets", () => {
  it("clips weeks to the range", () => {
    const w = weekBuckets({ from: "2026-11-04", to: "2026-11-17" }); // Wed → Tue
    expect(w.map((b) => [b.from, b.to])).toEqual([
      ["2026-11-04", "2026-11-08"],
      ["2026-11-09", "2026-11-15"],
      ["2026-11-16", "2026-11-17"],
    ]);
  });

  it("clips months and years to the range", () => {
    const m = monthBuckets({ from: "2026-10-15", to: "2026-12-03" });
    expect(m.map((b) => [b.key, b.from, b.to])).toEqual([
      ["2026-10", "2026-10-15", "2026-10-31"],
      ["2026-11", "2026-11-01", "2026-11-30"],
      ["2026-12", "2026-12-01", "2026-12-03"],
    ]);
    const y = yearBuckets({ from: "2025-11-01", to: "2026-02-01" });
    expect(y.map((b) => [b.key, b.from, b.to])).toEqual([
      ["2025", "2025-11-01", "2025-12-31"],
      ["2026", "2026-01-01", "2026-02-01"],
    ]);
  });
});

describe("equity timeline", () => {
  it("rolls closing equity forward", () => {
    const b = { key: "", label: "", from: "", to: "" };
    const t = equityTimeline(1_000, [
      { ...b, contributions: 500, drawings: 0, profit: 200 },
      { ...b, contributions: 0, drawings: 300, profit: -100 },
    ]);
    expect(t.map((p) => [p.opening, p.closing])).toEqual([
      [1_000, 1_700],
      [1_700, 1_300],
    ]);
  });
});

describe("shares", () => {
  it("computes whole-number percentages", () => {
    expect(withShares([{ amount: 300 }, { amount: 100 }]).map((r) => r.share)).toEqual([75, 25]);
    expect(withShares([{ amount: 0 }])[0].share).toBe(0);
  });
});

describe("restock suggestions", () => {
  const base = { lowStockThreshold: 5, rangeDays: 30, daysSinceLastSale: 1 };
  it("flags fast sellers about to run out", () => {
    expect(restockSuggestion({ ...base, quantity: 6, qtySold: 60 })).toMatch(
      /Restock soon — about 3 days/,
    );
    expect(restockSuggestion({ ...base, quantity: 0, qtySold: 10 })).toMatch(/Out of stock/);
  });
  it("leaves healthy stock alone", () => {
    expect(restockSuggestion({ ...base, quantity: 100, qtySold: 30 })).toBeNull();
  });
  it("warns against reordering unsold stock", () => {
    expect(restockSuggestion({ ...base, quantity: 20, qtySold: 0, daysSinceLastSale: 45 })).toMatch(
      /don't reorder/,
    );
    expect(
      restockSuggestion({ ...base, quantity: 20, qtySold: 0, daysSinceLastSale: null }),
    ).toMatch(/don't reorder/);
    expect(restockSuggestion({ ...base, quantity: 20, qtySold: 0, daysSinceLastSale: 10 })).toMatch(
      /hold off/,
    );
  });
});
