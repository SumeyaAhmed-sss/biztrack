/** Refunds, late payments, supplier returns and opening stock keep the books right. */
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { creditSales, equityEntries, expenses, payments, products, sales } from "#/db/schema";
import { todayISO } from "#/domain/dates";
import { AppError } from "#/server/app-error";
import { toAppError } from "#/server/errors";
import { updateBusiness } from "#/server/services/business";
import { createCategory, deleteCategory, listCategories } from "#/server/services/categories";
import * as credit from "#/server/services/credit";
import { getDashboard } from "#/server/services/dashboard";
import * as inv from "#/server/services/inventory";
import * as pay from "#/server/services/payments";
import { createRecurring } from "#/server/services/recurring";
import * as saleSvc from "#/server/services/sales";
import * as sup from "#/server/services/suppliers";
import { updateExpense } from "#/server/services/transactions";

import { installFakeChapa } from "./chapa-fake";
import { makeBusiness, makeProduct } from "./fixtures";

const today = todayISO();
const contact = { name: "Abebe", phone: "0911223344", email: null, address: null };
let chapa: ReturnType<typeof installFakeChapa>;
beforeAll(async () => {
  await pay.saveChapaKeys({
    publicKey: "CHAPUBK_TEST-abcdefghijklmnop",
    secretKey: "CHASECK_TEST-abcdefghijklmnop",
    webhookSecret: "whsec-0123456789abcdef",
  });
});
beforeEach(() => {
  chapa = installFakeChapa();
});

/** A customer owing 20_000. */
async function loanShop() {
  const b = await makeBusiness();
  const productId = await makeProduct(b.businessId, 10);
  const customerId = await credit.createCustomer(b.owner, contact);
  const { id: loanId } = await credit.createCreditSale(b.owner, {
    customerId,
    productId,
    quantity: 2,
    amount: 20_000,
    dueDate: today,
    note: null,
  });
  const link = (amount?: number) =>
    pay.createPaymentLink(b.owner, { creditSaleId: loanId, amount });
  const cash = (amount: number) =>
    credit.recordPayment(b.owner, { creditSaleId: loanId, amount, method: "cash", date: today });
  const owed = async () =>
    (await db.select().from(creditSales).where(eq(creditSales.id, loanId)))[0].remainingBalance;
  const linkStatus = async (id: number) =>
    (await db.select().from(payments).where(eq(payments.id, id)))[0].status;
  return { b, link, cash, owed, linkStatus };
}

describe("overpaid loans", () => {
  async function overpaid() {
    const t = await loanShop();
    const l = await t.link();
    await t.cash(5_000);
    chapa.pay(l.txRef);
    await pay.confirmPayment(l.txRef, "webhook");
    const row = async () => (await pay.listPayments(t.b.owner))[0];
    expect(await row()).toMatchObject({ status: "success", overpaidBy: 5_000 });
    return { ...t, id: l.id, row };
  }

  it("refunding only the extra keeps the loan paid", async () => {
    const t = await overpaid();
    await pay.markRefunded(t.b.owner, t.id, { extraOnly: true });
    expect(await t.owed()).toBe(0);
    expect(await t.row()).toMatchObject({
      status: "success",
      overpaidBy: null,
      extraRefunded: 5_000,
    });
    await expect(pay.markRefunded(t.b.owner, t.id, { extraOnly: true })).rejects.toThrow(
      /no extra amount/,
    );
  });

  it("refunding everything makes the applied part owed again", async () => {
    const t = await overpaid();
    await pay.markRefunded(t.b.owner, t.id);
    expect(await t.owed()).toBe(15_000);
    expect(await t.row()).toMatchObject({ status: "refunded", overpaidBy: null });
  });
});

describe("open payment links", () => {
  it("are closed, also at Chapa, once they ask for more than is owed", async () => {
    const t = await loanShop();
    const [full, half] = [await t.link(), await t.link(10_000)];
    await t.cash(10_000);
    expect(await t.linkStatus(full.id)).toBe("failed");
    expect(await t.linkStatus(half.id)).toBe("pending"); // still a valid instalment
    expect(chapa.cancelled).toEqual([full.txRef]);
    await t.cash(10_000);
    expect(await t.linkStatus(half.id)).toBe("failed");
    expect(chapa.cancelled).toEqual([full.txRef, half.txRef]);
  });

  it("are closed when another link is paid", async () => {
    const t = await loanShop();
    const [a, b] = [await t.link(), await t.link()];
    chapa.pay(a.txRef);
    await pay.confirmPayment(a.txRef, "webhook");
    expect(await t.linkStatus(b.id)).toBe("failed");
    expect(chapa.cancelled).toEqual([b.txRef]);
  });

  it("already paid online: that is recorded instead of the cash", async () => {
    const t = await loanShop();
    chapa.pay((await t.link(10_000)).txRef);
    await expect(t.cash(10_000)).rejects.toThrow(/already paid online/);
    expect(await t.owed()).toBe(10_000);
  });

  it("cash can be recorded while Chapa is down", async () => {
    const t = await loanShop();
    await t.link();
    const { chapaHttp } = await import("#/server/chapa");
    chapaHttp.fetch = () => Promise.reject(new Error("offline"));
    await t.cash(20_000);
    expect(await t.owed()).toBe(0);
  });
});

it("the till counts an earlier sale on the day its money comes in", async () => {
  const b = await makeBusiness();
  const productId = await makeProduct(b.businessId, 10);
  const ring = async () =>
    (
      await saleSvc.createSale(b.cashier, {
        paymentMethod: "chapa",
        customerPhone: "0911223344",
        items: [{ productId, quantity: 1 }],
      })
    ).id;
  const [collected, old] = [await ring(), await ring()];
  await db.update(sales).set({ date: "2026-01-05" }).where(eq(sales.businessId, b.businessId));
  await saleSvc.switchSaleToCash(b.cashier, collected);
  await saleSvc.switchSaleToCash(b.cashier, old);
  await db
    .update(sales)
    .set({ paidAt: new Date("2026-01-06T09:00:00Z") })
    .where(eq(sales.id, old));
  const till = await saleSvc.listCashierSales(b.cashier);
  expect(till.sales.map((s) => s.id)).toEqual([collected]);
  expect(till.total).toBe(10_000);
});

describe("goods sent back to a supplier", () => {
  async function shop() {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 10); // cost 8_000
    const supplierId = await sup.createSupplier(b.owner, contact);
    const receive = (payLater: boolean) =>
      inv.stockIn(b.owner, {
        productId,
        quantity: 10,
        unitCost: 24_000,
        date: today,
        recordExpense: true,
        supplierId,
        note: null,
        ...(payLater && { payLater, dueDate: today }),
      });
    const profile = () => sup.getSupplier(b.owner, supplierId);
    const product = async () =>
      (await db.select().from(products).where(eq(products.id, productId)))[0];
    const spent = async () =>
      (await db.select().from(expenses).where(eq(expenses.businessId, b.businessId))).map(
        (e) => e.amount,
      );
    const sendBack = async (quantity: number) =>
      inv.stockOut(b.owner, {
        productId,
        quantity,
        reason: "return",
        purchaseId: (await profile()).purchases[0].id,
        note: null,
      });
    return { b, receive, profile, product, spent, sendBack };
  }

  it("cancelling a purchase restores the average cost", async () => {
    const t = await shop();
    await t.receive(false);
    expect((await t.product()).costPrice).toBe(16_000);
    await sup.cancelPurchase(t.b.owner, (await t.profile()).purchases[0].id);
    expect(await t.product()).toMatchObject({ quantity: 10, costPrice: 8_000 });
  });

  it("a return lowers the debt first, then what was paid", async () => {
    const t = await shop();
    await t.receive(true); // owes 240_000
    const purchaseId = (await t.profile()).purchases[0].id;
    await sup.paySupplier(t.b.owner, { purchaseId, amount: 200_000, method: "cash", date: today });

    expect(await t.sendBack(3)).toMatchObject({ owedLess: 40_000, refunded: 32_000 });
    expect((await t.profile()).summary).toEqual({ total: 168_000, outstanding: 0, paid: 168_000 });
    expect(await t.spent()).toEqual([168_000]);
    await expect(t.sendBack(8)).rejects.toThrow(/only 7/);

    await t.sendBack(7);
    expect((await t.profile()).purchases).toHaveLength(0);
    expect(await t.spent()).toEqual([]);
    expect(await t.product()).toMatchObject({ quantity: 10, costPrice: 8_000 });
  });

  it("is tenant-scoped and only takes the product's own purchases", async () => {
    const t = await shop();
    await t.receive(true);
    const purchaseId = (await t.profile()).purchases[0].id;
    const other = await makeBusiness("Other");
    const back = { quantity: 1, reason: "return" as const, purchaseId, note: null };
    const theirs = await makeProduct(other.businessId, 5);
    await expect(inv.stockOut(other.owner, { ...back, productId: theirs })).rejects.toThrow(
      /not found/,
    );
    const tea = await makeProduct(t.b.businessId, 5, "Tea");
    await expect(inv.stockOut(t.b.owner, { ...back, productId: tea })).rejects.toThrow(/not found/);
    expect(await sup.listProductPurchases(t.b.owner, tea)).toEqual([]);
  });
});

describe("opening stock", () => {
  const rice = {
    name: "Rice",
    quantity: 10,
    costPrice: 10_000,
    sellingPrice: 15_000,
    lowStockThreshold: 1,
  };
  const equity = async (b: Awaited<ReturnType<typeof makeBusiness>>) =>
    (await getDashboard(b.owner, "day")).equity.total;

  it("counts as capital, and goes away with the product", async () => {
    const b = await makeBusiness();
    const id = await inv.createProduct(b.owner, rice);
    expect(await equity(b)).toBe(100_000);
    await updateBusiness(b.owner, { name: "Shop", currency: "USD" }); // doesn't lock it
    await inv.stockOut(b.owner, { productId: id, quantity: 2, reason: "adjustment", note: null });
    expect(await equity(b)).toBe(80_000);
    await inv.deleteProduct(b.owner, id);
    expect(await equity(b)).toBe(0);
    expect(await db.$count(equityEntries, eq(equityEntries.businessId, b.businessId))).toBe(0);
  });

  it("can be left out when that money is already recorded", async () => {
    const b = await makeBusiness();
    await inv.createProduct(b.owner, { ...rice, countAsCapital: false });
    expect(await equity(b)).toBe(0);
  });
});

it("a stock purchase moved to Rent becomes an operating expense, and back", async () => {
  const b = await makeBusiness();
  const productId = await makeProduct(b.businessId, 1);
  const { expenseId } = await inv.stockIn(b.owner, {
    productId,
    quantity: 1,
    unitCost: 8_000,
    date: today,
    recordExpense: true,
    note: null,
  });
  const move = async (categoryId: number) => {
    await updateExpense(
      b.owner,
      expenseId!,
      { amount: 8_000, date: today, categoryId, description: "x", paymentMethod: "cash" },
      undefined,
    );
    const { operatingExpenses, stockPurchases } = (await getDashboard(b.owner, "day")).totals;
    return { operatingExpenses, stockPurchases };
  };
  expect(await move(b.categoryId.rent)).toEqual({ operatingExpenses: 8_000, stockPurchases: 0 });
  expect(await move(b.categoryId.inventory)).toEqual({
    operatingExpenses: 0,
    stockPurchases: 8_000,
  });
});

describe("deletes that something still depends on", () => {
  it("explain themselves", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 10);
    const { id } = await saleSvc.createSale(b.cashier, {
      paymentMethod: "cash",
      items: [{ productId, quantity: 1 }],
    });
    await saleSvc.voidSale(b.owner, id, { reason: "mistake", returnStock: true });
    await expect(inv.deleteProduct(b.owner, productId)).rejects.toThrow(/sales history/);

    const cat = await createCategory(b.owner, { name: "Security", type: "expense" });
    await createRecurring(b.owner, {
      name: "Guard",
      amount: 5_000,
      categoryId: cat,
      recurrence: "monthly",
      nextDueDate: today,
    });
    expect((await listCategories(b.businessId)).find((c) => c.id === cat)).toMatchObject({
      usage: 0,
      bills: 1,
    });
    await expect(deleteCategory(b.owner, cat)).rejects.toThrow(/1 recurring bill\b/);
  });

  it("never show the failed SQL", async () => {
    const err = await db
      .insert(products)
      .values({ businessId: -1, name: "x", costPrice: 1, sellingPrice: 1 })
      .catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/Failed query/);
    expect(toAppError(err).message).toBe("Something went wrong. Please try again.");
    const known = new AppError("Name taken.");
    expect(toAppError(known)).toBe(known);
  });
});
