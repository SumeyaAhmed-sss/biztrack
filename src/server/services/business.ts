import { and, eq, isNull } from "drizzle-orm";

import { db } from "#/db";
import {
  businesses,
  creditSales,
  equityEntries,
  expenses,
  revenues,
  sales,
  supplierPurchases,
} from "#/db/schema";

import { AppError } from "../app-error";
import { type Actor, requireOwner } from "./actor";

/** True once any amount is recorded: changing the currency would relabel it unconverted. */
export async function currencyLocked(businessId: number): Promise<boolean> {
  const found = await Promise.all([
    ...[sales, revenues, expenses, creditSales, supplierPurchases].map((t) =>
      db.select({ id: t.id }).from(t).where(eq(t.businessId, businessId)).limit(1),
    ),
    // opening stock doesn't lock it, like the product prices it comes from
    db
      .select({ id: equityEntries.id })
      .from(equityEntries)
      .where(and(eq(equityEntries.businessId, businessId), isNull(equityEntries.productId)))
      .limit(1),
  ]);
  return found.some((rows) => rows.length > 0);
}

export async function updateBusiness(actor: Actor, data: { name: string; currency: string }) {
  requireOwner(actor);
  const [b] = await db
    .select({ currency: businesses.currency })
    .from(businesses)
    .where(eq(businesses.id, actor.businessId));
  if (b?.currency !== data.currency && (await currencyLocked(actor.businessId)))
    throw new AppError(
      "The currency can't be changed once sales, expenses or debts are recorded, because past amounts would not be converted.",
    );
  await db
    .update(businesses)
    .set({ name: data.name, currency: data.currency })
    .where(eq(businesses.id, actor.businessId));
}
