import { db } from "#/db";
import { PREDEFINED_CATEGORIES, businesses, categories, products, user } from "#/db/schema";
import type { Actor } from "#/server/services/actor";

let seq = 0;

/** A fresh business with an owner, a cashier and the predefined categories. */
export async function makeBusiness(name = "Test Shop") {
  seq += 1;
  const [b] = await db
    .insert(businesses)
    .values({ name: `${name} ${seq}` })
    .returning({ id: businesses.id });
  await db
    .insert(categories)
    .values(PREDEFINED_CATEGORIES.map((c) => ({ ...c, businessId: b.id, isPredefined: true })));
  const ownerId = crypto.randomUUID();
  const cashierId = crypto.randomUUID();
  await db.insert(user).values([
    {
      id: ownerId,
      name: "Owner",
      email: `owner${seq}-${ownerId}@t.test`,
      role: "owner",
      businessId: b.id,
    },
    {
      id: cashierId,
      name: "Cashier",
      email: `cashier${seq}-${cashierId}@t.test`,
      role: "cashier",
      businessId: b.id,
    },
  ]);
  const cats = await db.query.categories.findMany({ where: (c, { eq }) => eq(c.businessId, b.id) });
  const cat = (n: string) => cats.find((c) => c.name === n)!.id;
  return {
    businessId: b.id,
    owner: { id: ownerId, role: "owner", businessId: b.id } satisfies Actor,
    cashier: { id: cashierId, role: "cashier", businessId: b.id } satisfies Actor,
    categoryId: {
      rent: cat("Rent"),
      transport: cat("Transport"),
      inventory: cat("Inventory Purchase"),
      sales: cat("Sales Income"),
    },
  };
}

export async function makeProduct(businessId: number, quantity: number, name = "Sugar 1kg") {
  const [p] = await db
    .insert(products)
    .values({ businessId, name, quantity, costPrice: 8_000, sellingPrice: 10_000 })
    .returning({ id: products.id });
  return p.id;
}

/** Ring up a paid cash sale at the till (one stocked product or one general item). */
export async function sellCash(
  actor: Actor,
  item: { productId: number; quantity: number } | { amount: number; description?: string },
) {
  const { createSale } = await import("#/server/services/sales");
  const line =
    "productId" in item
      ? item
      : { quantity: 1 as const, amount: item.amount, description: item.description ?? "Item" };
  const r = await createSale(actor, { items: [line], paymentMethod: "cash" });
  return r.id;
}
