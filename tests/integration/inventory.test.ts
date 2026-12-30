import { addDays, subDays } from "date-fns";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { expenses, products, stockMovements } from "#/db/schema";
import { todayISO } from "#/domain/dates";
import { AppError } from "#/server/app-error";
import { newProductSchema, productSchema } from "#/server/inventory.schemas";
import { getDashboard } from "#/server/services/dashboard";
import * as inv from "#/server/services/inventory";

import { makeBusiness, sellCash } from "./fixtures";

const today = todayISO();

const product = (over: Partial<Parameters<typeof inv.createProduct>[1]> = {}) => ({
  name: "Coffee 500g",
  quantity: 10,
  costPrice: 15_000,
  sellingPrice: 20_000,
  lowStockThreshold: 3,
  expiryDate: undefined,
  ...over,
});

async function rejects(p: Promise<unknown>, status: number, message?: RegExp) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
  if (message) expect((err as AppError).message).toMatch(message);
}

const qty = async (id: number) =>
  (await db.select().from(products).where(eq(products.id, id)))[0].quantity;

describe("product validation", () => {
  it("requires positive prices and allows selling below cost", () => {
    const base = {
      name: "Tea",
      costPrice: "10",
      sellingPrice: "12",
      lowStockThreshold: "5",
      quantity: "0",
    };
    expect(newProductSchema.safeParse(base).success).toBe(true);
    expect(newProductSchema.safeParse({ ...base, costPrice: "-1" }).success).toBe(false);
    expect(newProductSchema.safeParse({ ...base, quantity: "1.5" }).success).toBe(false);
    // clearance prices; the form only warns
    expect(productSchema.safeParse({ ...base, sellingPrice: "8" }).success).toBe(true);
  });
});

describe("products", () => {
  it("creates a product with an opening-stock movement", async () => {
    const b = await makeBusiness();
    const id = await inv.createProduct(b.owner, product());
    const h = await inv.productHistory(b.owner, id);
    expect(h.product.quantity).toBe(10);
    expect(h.movements).toMatchObject([{ type: "in", quantity: 10, note: "Opening stock" }]);
  });

  it("rejects duplicate names (case-insensitive) per business only", async () => {
    const a = await makeBusiness("A");
    const b = await makeBusiness("B");
    await inv.createProduct(a.owner, product());
    await rejects(
      inv.createProduct(a.owner, product({ name: "coffee 500G" })),
      400,
      /already have/,
    );
    await inv.createProduct(b.owner, product()); // other business is fine
  });

  it("edits details but never the quantity", async () => {
    const b = await makeBusiness();
    const id = await inv.createProduct(b.owner, product());
    await inv.updateProduct(b.owner, id, {
      name: "Coffee 1kg",
      costPrice: 28_000,
      sellingPrice: 35_000,
      lowStockThreshold: 2,
      expiryDate: "2027-01-31",
    });
    const [p] = await db.select().from(products).where(eq(products.id, id));
    expect(p).toMatchObject({ name: "Coffee 1kg", quantity: 10, expiryDate: "2027-01-31" });
  });

  it("searches by name, escaping LIKE wildcards", async () => {
    const b = await makeBusiness();
    await inv.createProduct(b.owner, product({ name: "Sugar 1kg" }));
    await inv.createProduct(b.owner, product({ name: "Brown sugar" }));
    await inv.createProduct(b.owner, product({ name: "Salt" }));
    expect((await inv.listProducts(b.owner, "sugar")).map((p) => p.name)).toEqual([
      "Brown sugar",
      "Sugar 1kg",
    ]);
    expect(await inv.listProducts(b.owner, "%")).toHaveLength(0);
  });

  it("only deletes products that were never sold", async () => {
    const b = await makeBusiness();
    const unsold = await inv.createProduct(b.owner, product({ name: "Unsold" }));
    const sold = await inv.createProduct(b.owner, product({ name: "Sold" }));
    await sellCash(b.owner, { productId: sold, quantity: 1 });
    await rejects(inv.deleteProduct(b.owner, sold), 400, /sales history/);
    await inv.deleteProduct(b.owner, unsold);
    expect(
      await db.select().from(stockMovements).where(eq(stockMovements.productId, unsold)),
    ).toHaveLength(0);
  });

  it("is owner-only and tenant-scoped", async () => {
    const a = await makeBusiness("A");
    const b = await makeBusiness("B");
    const id = await inv.createProduct(a.owner, product());
    await rejects(inv.listProducts(a.cashier), 403);
    await rejects(inv.createProduct(a.cashier, product({ name: "X" })), 403);
    await rejects(
      inv.stockIn(a.cashier, {
        productId: id,
        quantity: 1,
        unitCost: 1,
        date: today,
        recordExpense: false,
        note: null,
      }),
      403,
    );
    await rejects(inv.updateProduct(b.owner, id, product()), 404);
    await rejects(inv.deleteProduct(b.owner, id), 404);
    await rejects(inv.productHistory(b.owner, id), 404);
    expect(await inv.listProducts(b.owner)).toHaveLength(0);
  });
});

describe("stock in / out", () => {
  it("stock-in adds quantity, averages the cost and can record an expense", async () => {
    const b = await makeBusiness();
    const id = await inv.createProduct(b.owner, product());
    const r = await inv.stockIn(b.owner, {
      productId: id,
      quantity: 5,
      unitCost: 16_000,
      date: today,
      recordExpense: true,
      note: "Supplier A",
    });
    expect(r.quantity).toBe(15);
    const [p] = await db.select().from(products).where(eq(products.id, id));
    // 10 × 150.00 + 5 × 160.00 over 15 units
    expect(p.costPrice).toBe(15_333);
    const [e] = await db.select().from(expenses).where(eq(expenses.id, r.expenseId!));
    expect(e).toMatchObject({
      amount: 80_000,
      categoryId: b.categoryId.inventory,
      isStockPurchase: true,
    });
    expect(e.description).toMatch(/5 × Coffee 500g — Supplier A/);
  });

  it("stock-in without an expense leaves expenses untouched", async () => {
    const b = await makeBusiness();
    const id = await inv.createProduct(b.owner, product());
    const r = await inv.stockIn(b.owner, {
      productId: id,
      quantity: 2,
      unitCost: 15_000,
      date: today,
      recordExpense: false,
      note: null,
    });
    expect(r.expenseId).toBeNull();
    expect(
      await db.select().from(expenses).where(eq(expenses.businessId, b.businessId)),
    ).toHaveLength(0);
  });

  it("stock-out reduces quantity and refuses more than available", async () => {
    const b = await makeBusiness();
    const id = await inv.createProduct(b.owner, product({ quantity: 4 }));
    await inv.stockOut(b.owner, {
      productId: id,
      quantity: 1,
      reason: "adjustment",
      note: "Broken",
    });
    expect(await qty(id)).toBe(3);
    await rejects(
      inv.stockOut(b.owner, { productId: id, quantity: 4, reason: "return", note: null }),
      400,
      /Insufficient stock/,
    );
    expect(await qty(id)).toBe(3);
    const h = await inv.productHistory(b.owner, id);
    expect(h.movements[0]).toMatchObject({ type: "out", quantity: 1, reason: "adjustment" });
  });
});

describe("stagnant stock", () => {
  async function agedProduct(
    b: Awaited<ReturnType<typeof makeBusiness>>,
    days: number,
    name: string,
  ) {
    const id = await inv.createProduct(b.owner, product({ name }));
    await db
      .update(products)
      .set({ createdAt: subDays(new Date(), days) })
      .where(eq(products.id, id));
    return id;
  }

  it("lists stagnant products with suggestions, oldest first", async () => {
    const b = await makeBusiness();
    await agedProduct(b, 35, "A");
    await agedProduct(b, 50, "B");
    await agedProduct(b, 70, "C");
    await agedProduct(b, 10, "Fresh");
    const list = await inv.listStagnant(b.owner);
    expect(list.map((p) => [p.name, p.suggestion])).toEqual([
      ["C", "Consider returning to supplier"],
      ["B", "Offer 20% discount"],
      ["A", "Offer 10% discount"],
    ]);
  });

  it("a sale clears stagnation", async () => {
    const b = await makeBusiness();
    const id = await agedProduct(b, 40, "Old");
    await sellCash(b.owner, { productId: id, quantity: 1 });
    expect(await inv.listStagnant(b.owner)).toHaveLength(0);
  });

  it("dismissing snoozes the dashboard alert for 7 days, then it returns", async () => {
    const b = await makeBusiness();
    const id = await agedProduct(b, 40, "Old");
    const stagnantAlerts = async () =>
      (await getDashboard(b.owner, "day")).alerts.filter((a) => a.kind === "stagnant");

    expect(await stagnantAlerts()).toHaveLength(1);
    await inv.dismissStagnant(b.owner, id);
    expect(await stagnantAlerts()).toHaveLength(0);
    expect((await inv.listStagnant(b.owner))[0].snoozedUntil).not.toBeNull();

    // dismissing again just extends the same alert row (no duplicates)
    await inv.dismissStagnant(b.owner, id);

    // 8 days later the snooze has expired → alert is back
    const later = addDays(new Date(), 8);
    expect((await inv.listStagnant(b.owner, later))[0].snoozedUntil).toBeNull();
    const snoozed = await inv.snoozedStagnant(b.businessId, later);
    expect(snoozed.has(id)).toBe(false);
  });

  it("deleting a product removes its alert rows", async () => {
    const b = await makeBusiness();
    const id = await agedProduct(b, 40, "Old");
    await inv.dismissStagnant(b.owner, id);
    await inv.deleteProduct(b.owner, id);
    const { alerts } = await import("#/db/schema");
    const rows = await db
      .select()
      .from(alerts)
      .where(and(eq(alerts.businessId, b.businessId), eq(alerts.entityRef, `product:${id}`)));
    expect(rows).toHaveLength(0);
  });
});
