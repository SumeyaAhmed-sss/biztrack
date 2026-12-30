import { expect, it } from "vite-plus/test";

import { averageCost, costWithout } from "../finance";

it("taking goods out again reverses the average cost", () => {
  const before = { quantity: 10, unitCost: 8_000 };
  const unitCost = averageCost(before, 10, 24_000);
  expect(unitCost).toBe(16_000);
  expect(costWithout({ quantity: 20, unitCost }, 10, 240_000)).toBe(8_000);
});

it("keeps the current cost when nothing sensible is left", () => {
  expect(costWithout({ quantity: 10, unitCost: 16_000 }, 10, 240_000)).toBe(16_000);
  // most of the cheap goods were sold meanwhile
  expect(costWithout({ quantity: 12, unitCost: 16_000 }, 10, 240_000)).toBe(16_000);
});
