import { eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { expenses, products, supplierPayments } from "#/db/schema";
import { todayISO } from "#/domain/dates";
import { stockInSchema } from "#/server/inventory.schemas";
import { createBackup, restoreBackup } from "#/server/services/backup";
import { createCustomer, createCreditSale } from "#/server/services/credit";
import { getDashboard } from "#/server/services/dashboard";
import { deleteProduct, productHistory, stockIn } from "#/server/services/inventory";
import * as sup from "#/server/services/suppliers";
import { deleteExpense, updateExpense } from "#/server/services/transactions";

import { makeBusiness, makeProduct, sellCash } from "./fixtures";

const today = todayISO();
const contact = { name: "Kezira Wholesale", phone: "0911000000", email: null, address: null };

async function setup() {
  const b = await makeBusiness();
  const supplierId = await sup.createSupplier(b.owner, contact);
  const productId = await makeProduct(b.businessId, 10);
  const receive = (over: Partial<Parameters<typeof stockIn>[1]> = {}) =>
    stockIn(b.owner, {
      productId,
      quantity: 5,
      unitCost: 8_000,
      date: today,
      recordExpense: true,
      note: null,
      supplierId,
      ...over,
    });
  const profile = () => sup.getSupplier(b.owner, supplierId);
  const stock = async () =>
    (await db.select().from(products).where(eq(products.id, productId)))[0].quantity;
  const expenseRows = () => db.select().from(expenses).where(eq(expenses.businessId, b.businessId));
  return { b, supplierId, productId, receive, profile, stock, expenseRows };
}
const later = { payLater: true, dueDate: today };

describe("suppliers", () => {
  it("records stock paid on the spot as a settled purchase with its expense", async () => {
    const t = await setup();
    const r = await t.receive();
    const p = await t.profile();
    expect(p.summary).toEqual({ total: 40_000, outstanding: 0, paid: 40_000 });
    expect(p.purchases[0]).toMatchObject({ quantity: 5, dueDate: null });
    expect(p.purchases[0].payments).toMatchObject([{ amount: 40_000 }]);
    expect((await t.expenseRows())[0]).toMatchObject({ id: r.expenseId, isStockPurchase: true });
    expect((await productHistory(t.b.owner, t.productId)).movements[0].note).toBe(contact.name);
  });

  it("owes the supplier when paying later, and records expenses only as it pays", async () => {
    const t = await setup();
    expect((await t.receive(later)).expenseId).toBeNull();
    expect(await t.stock()).toBe(15);
    expect(await t.expenseRows()).toHaveLength(0);
    expect((await sup.listSuppliers(t.b.owner))[0]).toMatchObject({
      outstanding: 40_000,
      nextDue: today,
      dueFlag: "due_soon",
    });

    const purchaseId = (await t.profile()).purchases[0].id;
    const pay = (amount: number) =>
      sup.paySupplier(t.b.owner, { purchaseId, amount, method: "telebirr", date: today });
    expect((await pay(15_000)).remainingBalance).toBe(25_000);
    await expect(pay(25_001)).rejects.toThrow(/exceed/);
    expect((await pay(25_000)).remainingBalance).toBe(0);
    await expect(pay(1)).rejects.toThrow(/already fully paid/);
    expect((await t.expenseRows()).map((e) => e.amount).sort((x, y) => x - y)).toEqual([
      15_000, 25_000,
    ]);
    // paying for stock is not a loss
    expect((await getDashboard(t.b.owner, "day")).totals).toMatchObject({
      profit: 0,
      stockPurchases: 40_000,
    });
  });

  it("never pays more than the debt when two payments race", async () => {
    const t = await setup();
    await t.receive(later);
    const purchaseId = (await t.profile()).purchases[0].id;
    const r = await Promise.allSettled(
      [1, 2].map(() =>
        sup.paySupplier(t.b.owner, { purchaseId, amount: 30_000, method: "cash", date: today }),
      ),
    );
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await t.profile()).summary.outstanding).toBe(10_000);
  });

  it("cancelling a purchase removes its stock, payments and expenses", async () => {
    const t = await setup();
    await t.receive();
    const purchaseId = (await t.profile()).purchases[0].id;
    await sellCash(t.b.owner, { productId: t.productId, quantity: 12 });
    await expect(sup.cancelPurchase(t.b.owner, purchaseId)).rejects.toThrow(/Only 3/);
    expect(await t.expenseRows()).toHaveLength(1);

    await t.receive({ ...later, quantity: 2 });
    await sup.cancelPurchase(t.b.owner, purchaseId);
    expect(await t.stock()).toBe(0);
    expect(await t.expenseRows()).toHaveLength(0);
    const p = await t.profile();
    expect(p.purchases).toHaveLength(1);
    expect((await getDashboard(t.b.owner, "day")).totals.stockLosses).toBe(0);
  });

  it("keeps supplier payments in step with the expense list", async () => {
    const t = await setup();
    const id = (await t.receive()).expenseId!;
    await expect(deleteExpense(t.b.owner, id)).rejects.toThrow(/payment to a supplier/);
    const [e] = await t.expenseRows();
    const same = {
      amount: e.amount,
      date: e.date,
      categoryId: e.categoryId,
      paymentMethod: "cash" as const,
      description: "Invoice 12",
    };
    await expect(updateExpense(t.b.owner, id, { ...same, amount: 1 }, undefined)).rejects.toThrow(
      /payment to a supplier/,
    );
    await updateExpense(t.b.owner, id, same, undefined);
    expect((await t.expenseRows())[0].description).toBe("Invoice 12");
  });

  it("archives suppliers with history and refuses while money is owed", async () => {
    const t = await setup();
    await t.receive(later);
    await expect(sup.deleteSupplier(t.b.owner, t.supplierId)).rejects.toThrow(/still owe/);
    const purchaseId = (await t.profile()).purchases[0].id;
    await sup.paySupplier(t.b.owner, { purchaseId, amount: 40_000, method: "cash", date: today });
    expect((await sup.deleteSupplier(t.b.owner, t.supplierId)).archived).toBe(true);
    expect(await sup.listSuppliers(t.b.owner)).toHaveLength(0);
    await expect(t.receive()).rejects.toThrow(/archived/);
    await expect(deleteProduct(t.b.owner, t.productId)).rejects.toThrow(/bought from a supplier/);

    const unused = await sup.createSupplier(t.b.owner, contact);
    expect((await sup.deleteSupplier(t.b.owner, unused)).archived).toBe(false);
  });

  it("is owner-only and tenant-scoped", async () => {
    const t = await setup();
    const other = await makeBusiness("Other");
    await t.receive(later);
    const purchaseId = (await t.profile()).purchases[0].id;
    const pay = { purchaseId, amount: 1, method: "cash" as const, date: today };
    await expect(sup.listSuppliers(t.b.cashier)).rejects.toThrow();
    await expect(sup.paySupplier(t.b.cashier, pay)).rejects.toThrow();
    await expect(sup.getSupplier(other.owner, t.supplierId)).rejects.toThrow(/not found/);
    await expect(sup.paySupplier(other.owner, pay)).rejects.toThrow(/not found/);
    await expect(sup.cancelPurchase(other.owner, purchaseId)).rejects.toThrow(/not found/);
    const theirs = await makeProduct(other.businessId, 0);
    await expect(
      stockIn(other.owner, {
        productId: theirs,
        quantity: 1,
        unitCost: 1,
        date: today,
        recordExpense: false,
        note: null,
        supplierId: t.supplierId,
      }),
    ).rejects.toThrow(/not found/);
  });

  it("needs a supplier and a due date to pay later", () => {
    const base = {
      productId: 1,
      quantity: "2",
      unitCost: "80",
      date: today,
      recordExpense: true,
      supplierId: "none",
    };
    const ok = (over: object) => stockInSchema.safeParse({ ...base, ...over }).success;
    expect(ok({})).toBe(true);
    expect(ok({ payLater: true, dueDate: today })).toBe(false);
    expect(ok({ supplierId: "3", payLater: true, dueDate: "" })).toBe(false);
    expect(ok({ supplierId: "3", payLater: true, dueDate: "2020-01-01" })).toBe(false);
    expect(ok({ supplierId: "3", payLater: true, dueDate: today })).toBe(true);
  });

  it("is part of backups", async () => {
    const t = await setup();
    await t.receive();
    const backup = await createBackup("manual");
    await restoreBackup(backup.id, t.b.owner.id);
    expect((await t.profile()).summary.paid).toBe(40_000);
    expect(await db.$count(supplierPayments, eq(supplierPayments.businessId, t.b.businessId))).toBe(
      1,
    );
  });
});

describe("home page", () => {
  it("ranks products by sales value, including credit sales, and totals both debts", async () => {
    const t = await setup();
    const tea = await makeProduct(t.b.businessId, 10, "Tea");
    await makeProduct(t.b.businessId, 10, "Unsold");
    await sellCash(t.b.owner, { productId: tea, quantity: 3 });
    await sellCash(t.b.owner, { productId: t.productId, quantity: 1 });
    await sellCash(t.b.owner, { amount: 900_000 }); // general items are not products
    const customerId = await createCustomer(t.b.owner, { ...contact, name: "Almaz" });
    await createCreditSale(t.b.owner, {
      customerId,
      productId: t.productId,
      quantity: 4,
      amount: 40_000,
      dueDate: today,
      note: null,
    });
    await t.receive(later);
    const d = await getDashboard(t.b.owner, "day");
    expect(d.topProducts).toMatchObject([
      { name: "Sugar 1kg", qtySold: 5, salesValue: 50_000, inStock: 10 },
      { name: "Tea", qtySold: 3, salesValue: 30_000, inStock: 7 },
    ]);
    expect(d.credit).toEqual({
      owedToYou: { total: 40_000, overdue: 0 },
      youOwe: { total: 40_000, overdue: 0 },
    });
  });
});
