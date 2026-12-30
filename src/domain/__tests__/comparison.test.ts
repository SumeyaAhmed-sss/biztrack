import { describe, expect, it } from "vite-plus/test";

import { comparisonRange } from "#/domain/finance";

describe("comparisonRange", () => {
  it("compares the same days, not the whole previous period", () => {
    expect(comparisonRange("day", "2026-03-01")).toEqual({ from: "2026-02-28", to: "2026-02-28" });
    // Wednesday → Monday to Wednesday of last week
    expect(comparisonRange("week", "2026-12-23")).toEqual({ from: "2026-12-14", to: "2026-12-16" });
    expect(comparisonRange("month", "2026-12-10")).toEqual({
      from: "2026-11-01",
      to: "2026-11-10",
    });
  });
  it("stops at the end of a shorter month", () => {
    expect(comparisonRange("month", "2026-03-31")).toEqual({
      from: "2026-02-01",
      to: "2026-02-28",
    });
  });
});
