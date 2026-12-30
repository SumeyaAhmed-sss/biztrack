import { describe, expect, it } from "vite-plus/test";

import { formatTime } from "#/lib/format";

describe("formatTime", () => {
  it("shows Addis Ababa time whatever the machine's timezone", () => {
    const at = new Date("2026-12-22T22:30:00Z");
    expect(formatTime(at)).toBe("23 Dec 2026, 01:30");
    expect(formatTime(at, "d MMM")).toBe("23 Dec");
  });
});
