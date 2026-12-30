import { and, between, eq, inArray, ne, sql, sum } from "drizzle-orm";

import { db } from "#/db";
import { creditSales, products, revenues } from "#/db/schema";
import type { DateRange } from "#/domain/finance";

import { localDate } from "./profit";

/** Units and value sold per product in a range: paid sales plus goods sold on credit. */
export async function productSales(businessId: number, r: DateRange) {
  const [paid, credit] = await Promise.all([
    db
      .select({
        productId: revenues.productId,
        qty: sum(revenues.quantity).mapWith(Number),
        amount: sum(revenues.amount).mapWith(Number),
      })
      .from(revenues)
      .where(
        and(
          eq(revenues.businessId, businessId),
          between(revenues.date, r.from, r.to),
          sql`${revenues.productId} is not null`,
        ),
      )
      .groupBy(revenues.productId),
    db
      .select({
        productId: creditSales.productId,
        qty: sum(creditSales.quantity).mapWith(Number),
        amount: sum(creditSales.amount).mapWith(Number),
      })
      .from(creditSales)
      .where(
        and(
          eq(creditSales.businessId, businessId),
          ne(creditSales.status, "deleted"),
          between(localDate(creditSales.createdAt), r.from, r.to),
        ),
      )
      .groupBy(creditSales.productId),
  ]);
  const sold = new Map<number, { qtySold: number; salesValue: number; creditQty: number }>();
  const entry = (id: number) => {
    const e = sold.get(id) ?? { qtySold: 0, salesValue: 0, creditQty: 0 };
    sold.set(id, e);
    return e;
  };
  for (const s of paid) {
    if (s.productId == null) continue;
    const e = entry(s.productId);
    e.qtySold += s.qty ?? 0;
    e.salesValue += s.amount;
  }
  for (const s of credit) {
    const e = entry(s.productId);
    e.qtySold += s.qty;
    e.salesValue += s.amount;
    e.creditQty += s.qty;
  }
  return sold;
}

/** Highest sales value first, then most units. */
export const bySales = (
  a: { qtySold: number; salesValue: number },
  b: { qtySold: number; salesValue: number },
) => b.salesValue - a.salesValue || b.qtySold - a.qtySold;

/** Best sellers of a range, with what is left in stock. */
export async function topProducts(businessId: number, r: DateRange, limit: number) {
  const top = [...(await productSales(businessId, r))]
    .map(([id, s]) => ({ id, ...s }))
    .filter((p) => p.qtySold > 0)
    .sort(bySales)
    .slice(0, limit);
  if (top.length === 0) return [];
  const info = await db
    .select({ id: products.id, name: products.name, inStock: products.quantity })
    .from(products)
    .where(
      inArray(
        products.id,
        top.map((p) => p.id),
      ),
    );
  return top.flatMap((p) => {
    const i = info.find((x) => x.id === p.id);
    return i ? [{ ...i, qtySold: p.qtySold, salesValue: p.salesValue }] : [];
  });
}
