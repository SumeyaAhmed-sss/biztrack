import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { creditSales, customers, products, revenues, stockMovements } from "#/db/schema";
import { todayISO } from "#/domain/dates";
import { AppError } from "#/server/app-error";
import * as categories from "#/server/services/categories";
import { listCashierSales } from "#/server/services/sales";
import * as tx from "#/server/services/transactions";
import { detectReceiptType, validateReceipt } from "#/server/storage";
import { expenseSchema } from "#/server/transactions.schemas";

import { makeBusiness, makeProduct, sellCash } from "./fixtures";

const today = todayISO();

const expense = (categoryId: number, amount = 50_000) => ({
  amount,
  date: today,
  categoryId,
  description: "Monthly rent",
  paymentMethod: "cash" as const,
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

describe("validation", () => {
  it("rejects negative / zero / malformed amounts (TC-03)", () => {
    for (const amount of ["-500", "0", "12.345", "abc", ""]) {
      const r = expenseSchema.safeParse({ ...expense(1), amount });
      expect(r.success, amount).toBe(false);
    }
    expect(expenseSchema.parse({ ...expense(1), amount: "1,250.50" }).amount).toBe(125_050);
  });

  it("rejects future dates", () => {
    const r = expenseSchema.safeParse({ ...expense(1), amount: "10", date: "2999-01-01" });
    expect(r.success).toBe(false);
  });

  it("detects receipts by magic bytes, not by name", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    const pdf = new TextEncoder().encode("%PDF-1.7");
    expect(detectReceiptType(png)?.mime).toBe("image/png");
    expect(detectReceiptType(pdf)?.mime).toBe("application/pdf");
    expect(() => validateReceipt(new TextEncoder().encode("<script>"))).toThrow(/JPG, PNG or PDF/);
    expect(() => validateReceipt(new Uint8Array(4 * 1024 * 1024 + 1).fill(0xff))).toThrow(/4 MB/);
  });
});

describe("categories", () => {
  it("creates custom categories and rejects duplicates (case-insensitive)", async () => {
    const b = await makeBusiness();
    await categories.createCategory(b.owner, { name: "Packaging", type: "expense" });
    await rejects(
      categories.createCategory(b.owner, { name: "packaging", type: "expense" }),
      400,
      /already exists/,
    );
    // same name is fine for the other type
    await categories.createCategory(b.owner, { name: "Packaging", type: "revenue" });
  });

  it("protects built-in and used categories", async () => {
    const b = await makeBusiness();
    await rejects(categories.deleteCategory(b.owner, b.categoryId.rent), 400, /Built-in/);
    await rejects(categories.renameCategory(b.owner, b.categoryId.rent, "Lease"), 400, /Built-in/);

    const id = await categories.createCategory(b.owner, { name: "Fuel", type: "expense" });
    await tx.createExpense(b.owner, expense(id), null);
    await rejects(categories.deleteCategory(b.owner, id), 400, /used by 1 transaction/);
  });

  it("lists categories with usage counts", async () => {
    const b = await makeBusiness();
    await tx.createExpense(b.owner, expense(b.categoryId.rent), null);
    await tx.createExpense(b.owner, expense(b.categoryId.rent), null);
    await sellCash(b.cashier, { amount: 1_000 });
    const list = await categories.listCategories(b.businessId);
    expect(list).toHaveLength(6);
    expect(list.find((c) => c.name === "Rent")?.usage).toBe(2);
    expect(list.find((c) => c.name === "Sales Income")?.usage).toBe(1);
    expect(list.find((c) => c.name === "Wages")?.usage).toBe(0);
    expect(await categories.listCategories(b.businessId, "revenue")).toHaveLength(1);
  });

  it("does not let cashiers manage categories", async () => {
    const b = await makeBusiness();
    await rejects(categories.createCategory(b.cashier, { name: "X", type: "expense" }), 403);
  });
});

describe("expenses", () => {
  it("creates, lists with totals, updates and deletes", async () => {
    const b = await makeBusiness();
    const id = await tx.createExpense(b.owner, expense(b.categoryId.rent, 50_000), null);
    await tx.createExpense(b.owner, expense(b.categoryId.transport, 2_500), null);

    let list = await tx.listExpenses(b.owner, {});
    expect(list.count).toBe(2);
    expect(list.total).toBe(52_500);

    await tx.updateExpense(b.owner, id, expense(b.categoryId.rent, 60_000), undefined);
    list = await tx.listExpenses(b.owner, { categoryId: b.categoryId.rent });
    expect(list.items.map((i) => i.amount)).toEqual([60_000]);

    await tx.deleteExpense(b.owner, id);
    expect((await tx.listExpenses(b.owner, {})).count).toBe(1);
  });

  it("rejects a revenue category on an expense", async () => {
    const b = await makeBusiness();
    await rejects(
      tx.createExpense(b.owner, expense(b.categoryId.sales), null),
      400,
      /expense category/,
    );
  });

  it("isolates businesses from each other (NFR-12)", async () => {
    const a = await makeBusiness("A");
    const b = await makeBusiness("B");
    const id = await tx.createExpense(a.owner, expense(a.categoryId.rent), null);

    await rejects(tx.deleteExpense(b.owner, id), 404);
    await rejects(tx.updateExpense(b.owner, id, expense(b.categoryId.rent), undefined), 404);
    // B can't even attach A's category to its own expense
    await rejects(tx.createExpense(b.owner, expense(a.categoryId.rent), null), 404);
    expect((await tx.listExpenses(b.owner, {})).count).toBe(0);
  });

  it("does not let cashiers see, edit or delete expenses (TC-05)", async () => {
    const b = await makeBusiness();
    const id = await tx.createExpense(b.owner, expense(b.categoryId.rent), null);
    await rejects(tx.listExpenses(b.cashier, {}), 403);
    await rejects(tx.createExpense(b.cashier, expense(b.categoryId.rent), null), 403);
    await rejects(tx.deleteExpense(b.cashier, id), 403);
    await rejects(tx.getExpenseReceipt(b.cashier, id), 403);
  });
});

describe("sales & revenue", () => {
  it("lets a cashier record a sale that reduces stock", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 10);

    const id = await sellCash(b.cashier, { productId, quantity: 3 });

    const [p] = await db.select().from(products).where(eq(products.id, productId));
    expect(p.quantity).toBe(7);
    expect(p.lastSaleDate).not.toBeNull();
    const moves = await db
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.productId, productId), eq(stockMovements.reason, "sale")));
    expect(moves[0].refId).toBe(id);
    expect(moves).toMatchObject([{ type: "out", quantity: 3, reason: "sale" }]);

    const today = await listCashierSales(b.cashier);
    expect(today.total).toBe(30_000);
    expect(today.sales[0].items[0]).toMatchObject({ description: "Sugar 1kg", quantity: 3 });
  });

  it("refuses a sale larger than the stock and writes nothing", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 2);
    await rejects(sellCash(b.owner, { productId, quantity: 3 }), 400, /Insufficient stock/);
    const [p] = await db.select().from(products).where(eq(products.id, productId));
    expect(p.quantity).toBe(2);
    expect((await listCashierSales(b.owner)).sales).toHaveLength(0);
  });

  it("blocks editing or deleting revenue that belongs to a cart sale", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 5);
    const saleId = await sellCash(b.owner, { productId, quantity: 2 });
    const [r] = await db.select().from(revenues).where(eq(revenues.saleId, saleId));
    await rejects(tx.deleteRevenue(b.owner, r.id), 400, /part of sale/);
    await rejects(
      tx.updateRevenue(b.owner, r.id, {
        amount: 1,
        date: today,
        categoryId: b.categoryId.sales,
        source: null,
        description: null,
        paymentMethod: "cash",
      }),
      400,
      /part of sale/,
    );
    const [p] = await db.select().from(products).where(eq(products.id, productId));
    expect(p.quantity).toBe(3);
  });

  it("deletes a manual revenue entry", async () => {
    const b = await makeBusiness();
    const id = await tx.createRevenue(b.owner, {
      amount: 20_000,
      date: today,
      categoryId: b.categoryId.sales,
      source: null,
      description: null,
      paymentMethod: "cash",
    });
    await tx.deleteRevenue(b.owner, id);
    expect((await tx.listRevenues(b.owner, {})).count).toBe(0);
  });

  it("does not let cashiers edit or delete revenue", async () => {
    const b = await makeBusiness();
    const id = await tx.createRevenue(b.owner, {
      amount: 1_000,
      date: today,
      categoryId: b.categoryId.sales,
      source: null,
      description: null,
      paymentMethod: "cash",
    });
    await rejects(tx.deleteRevenue(b.cashier, id), 403);
    await rejects(tx.listRevenues(b.cashier, {}), 403);
  });

  it("blocks deleting revenue linked to a credit sale", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 5);
    const [c] = await db
      .insert(customers)
      .values({ businessId: b.businessId, name: "Kebede", phone: "0911000000" })
      .returning({ id: customers.id });
    const [cs] = await db
      .insert(creditSales)
      .values({
        businessId: b.businessId,
        customerId: c.id,
        productId,
        quantity: 1,
        amount: 10_000,
        remainingBalance: 5_000,
        dueDate: today,
        createdBy: b.owner.id,
      })
      .returning({ id: creditSales.id });
    const [r] = await db
      .insert(revenues)
      .values({
        businessId: b.businessId,
        amount: 5_000,
        date: today,
        categoryId: b.categoryId.sales,
        paymentMethod: "cash",
        creditSaleId: cs.id,
        createdBy: b.owner.id,
      })
      .returning({ id: revenues.id });

    await rejects(tx.deleteRevenue(b.owner, r.id), 400, /linked to a credit sale/);
  });
});
