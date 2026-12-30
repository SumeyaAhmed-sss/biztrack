import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { backups, businesses, products, revenues, sales, stockMovements } from "#/db/schema";
import { files } from "#/server/files";
import { createBackup, restoreBackup } from "#/server/services/backup";
import { createCreditSale, createCustomer, listCustomers } from "#/server/services/credit";
import { listProducts, stockIn } from "#/server/services/inventory";
import { createSale } from "#/server/services/sales";

import { makeBusiness, makeProduct, sellCash } from "./fixtures";

const stockOf = async (id: number) =>
  (await db.select({ q: products.quantity }).from(products).where(eq(products.id, id)))[0].q;

describe("concurrent writes", () => {
  it("carts holding the same products in opposite order don't deadlock or oversell", async () => {
    const b = await makeBusiness();
    const p1 = await makeProduct(b.businessId, 10, "A");
    const p2 = await makeProduct(b.businessId, 10, "B");
    const cart = (ids: number[]) =>
      createSale(b.cashier, {
        items: ids.map((productId) => ({ productId, quantity: 1 })),
        paymentMethod: "cash",
      });
    const results = await Promise.allSettled(
      Array.from({ length: 16 }, (_, i) => cart(i % 2 ? [p1, p2] : [p2, p1])),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(10);
    for (const r of results)
      if (r.status === "rejected") expect(String(r.reason)).toMatch(/Insufficient stock/);
    expect([await stockOf(p1), await stockOf(p2)]).toEqual([0, 0]);
    // rejected carts left nothing behind
    const count = (t: typeof sales | typeof revenues) =>
      db.$count(t, eq(t.businessId, b.businessId));
    expect([await count(sales), await count(revenues)]).toEqual([10, 20]);
  });

  it("links every stock movement to its own sale when shops sell at the same time", async () => {
    const shops = await Promise.all(Array.from({ length: 6 }, () => makeBusiness()));
    await Promise.all(
      shops.map(async (b) => {
        const productId = await makeProduct(b.businessId, 5);
        const saleId = await sellCash(b.cashier, { productId, quantity: 2 });
        const [m] = await db
          .select()
          .from(stockMovements)
          .where(eq(stockMovements.productId, productId));
        expect(m).toMatchObject({ refId: saleId, businessId: b.businessId });
      }),
    );
  });

  it("cash and credit sales racing for the last item: only one wins", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 1);
    const customerId = await createCustomer(b.owner, {
      name: "Abel",
      phone: "0911000000",
    } as never);
    const results = await Promise.allSettled([
      sellCash(b.cashier, { productId, quantity: 1 }),
      createCreditSale(b.owner, {
        customerId,
        productId,
        quantity: 1,
        amount: 10_000,
        dueDate: "2027-01-31",
      } as never),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await stockOf(productId)).toBe(0);
  });

  it("keeps every unit when deliveries and sales overlap", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 10);
    await Promise.all([
      ...Array.from({ length: 5 }, () => sellCash(b.cashier, { productId, quantity: 1 })),
      ...Array.from({ length: 5 }, () =>
        stockIn(b.owner, {
          productId,
          quantity: 3,
          unitCost: 8_000,
          date: "2026-12-01",
          recordExpense: false,
        } as never),
      ),
    ]);
    expect(await stockOf(productId)).toBe(20);
  });
});

describe("Postgres behaviour", () => {
  it("search ignores case and treats % and _ literally", async () => {
    const b = await makeBusiness();
    await makeProduct(b.businessId, 1, "Sugar 100%");
    await makeProduct(b.businessId, 1, "Sugar 1000");
    const names = async (q: string) => (await listProducts(b.owner, q)).map((p) => p.name);
    expect(await names("SUGAR")).toHaveLength(2);
    expect(await names("100%")).toEqual(["Sugar 100%"]);
    await createCustomer(b.owner, { name: "Almaz", phone: "0911223344" } as never);
    expect(await listCustomers(b.owner, "almaz")).toHaveLength(1);
  });

  it("stores amounts above the 32-bit limit as exact numbers", async () => {
    const b = await makeBusiness();
    const amount = 9_000_000_000; // 90 million birr in santim
    const id = await sellCash(b.owner, { amount });
    const [s] = await db.select().from(sales).where(eq(sales.id, id));
    expect(s.total).toBe(amount);
  });
});

describe("backup details", () => {
  it("restores timestamps and amounts exactly, and new rows get fresh ids", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 5);
    await sellCash(b.owner, { productId, quantity: 1 });
    const all = () => db.select().from(revenues).orderBy(revenues.id);
    const before = await all();
    const backup = await createBackup("manual");
    await restoreBackup(backup.id, b.owner.id);
    expect(await all()).toEqual(before);

    // an empty identity counter would collide with the restored ids
    await db.execute(sql`select setval(pg_get_serial_sequence('public.products', 'id'), 1, false)`);
    await restoreBackup(backup.id, b.owner.id);
    expect(await makeProduct(b.businessId, 1)).toBeGreaterThan(productId);
  });

  it("a failed restore changes nothing", async () => {
    const b = await makeBusiness("Survivor");
    const backup = await createBackup("manual");
    const lines = [
      JSON.stringify({ format: "biztrack-postgres-1" }),
      JSON.stringify({ table: "products", rows: [{ id: 1, name: "orphan" }] }),
    ];
    const body = new Response(
      new Blob([lines.join("\n")]).stream().pipeThrough(new CompressionStream("gzip")),
    );
    const key = `backups/${backup.fileName}`;
    await files().delete(key);
    await files().put(key, new Uint8Array(await body.arrayBuffer()), "application/gzip");
    await expect(restoreBackup(backup.id, b.owner.id)).rejects.toThrow(/nothing was changed/);
    expect(await db.$count(businesses, eq(businesses.id, b.businessId))).toBe(1);
    expect(await db.$count(backups, eq(backups.id, backup.id))).toBe(1);
  });
});
