import type { Tx } from "#/db";
import { stockMovements } from "#/db/schema";

import type { Actor } from "./actor";

/**
 * Count goods that are gone for good (voided sale, unpaid loan) as a stock loss.
 * They already left the stock, so an "in" is paired with "out / adjustment" rows,
 * which the profit statement adds up as losses. The outs total exactly `cost`.
 */
export async function writeOffGoods(
  tx: Tx,
  actor: Actor,
  goods: { productId: number; quantity: number; cost: number; note: string; refId: number },
) {
  const { productId, quantity, cost, note, refId } = goods;
  if (cost <= 0 || quantity <= 0) return;
  const row = { businessId: actor.businessId, productId, note, refId, createdBy: actor.id };
  const unitCost = Math.floor(cost / quantity);
  const dearer = cost - unitCost * quantity; // units that carry one more cent
  const outs = [
    { quantity: quantity - dearer, unitCost },
    { quantity: dearer, unitCost: unitCost + 1 },
  ].filter((o) => o.quantity > 0);
  await tx
    .insert(stockMovements)
    .values([
      { ...row, type: "in", reason: "return", quantity, unitCost },
      ...outs.map((o) => ({ ...row, ...o, type: "out" as const, reason: "adjustment" as const })),
    ]);
}
