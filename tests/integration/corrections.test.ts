/** Undoing mistakes: voids, refunds, loan write-offs, and safe retries. */
import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import {
  businesses,
  categories,
  creditPayments,
  creditSales,
  payments,
  products,
  recurringExpenses,
  revenues,
  sales,
} from "#/db/schema";
import { todayISO } from "#/domain/dates";
import type { AppError } from "#/server/app-error";
import { updateBusiness } from "#/server/services/business";
import * as credit from "#/server/services/credit";
import { addEquityEntry, deleteEquityEntry, listEquity } from "#/server/services/dashboard";
import * as pay from "#/server/services/payments";
import { profitFor } from "#/server/services/profit";
import * as recurring from "#/server/services/recurring";
import * as saleSvc from "#/server/services/sales";

import { installFakeChapa } from "./chapa-fake";
import { makeBusiness, makeProduct, sellCash } from "./fixtures";

const today = todayISO();
let chapa: ReturnType<typeof installFakeChapa>;
beforeAll(() => {
  chapa = installFakeChapa();
});
beforeEach(async () => {
  chapa.reset();
  await pay.saveChapaKeys({
    publicKey: "CHAPUBK_TEST-abcdefghijklmnop",
    secretKey: "CHASECK_TEST-abcdefghijklmnop",
    webhookSecret: "whsec-0123456789abcdef",
  });
});

const status = async (p: Promise<unknown>) =>
  ((await p.catch((e: unknown) => e)) as AppError).status;
const qty = async (id: number) =>
  (await db.select().from(products).where(eq(products.id, id)))[0].quantity;
const saleRow = async (id: number) => (await db.select().from(sales).where(eq(sales.id, id)))[0];
const loanRow = async (id: number) =>
  (await db.select().from(creditSales).where(eq(creditSales.id, id)))[0];

async function shop(stock = 10) {
  const b = await makeBusiness();
  const productId = await makeProduct(b.businessId, stock); // cost 80, price 100
  return { b, productId };
}

async function withLoan() {
  const { b, productId } = await shop();
  const customerId = await credit.createCustomer(b.owner, {
    name: "Almaz Bekele",
    phone: "0911223344",
    email: null,
    address: null,
  });
  const { id: loanId } = await credit.createCreditSale(b.owner, {
    customerId,
    productId,
    quantity: 2,
    amount: 20_000,
    dueDate: today,
    note: null,
  });
  const payLoan = (amount: number) =>
    credit.recordPayment(b.owner, { creditSaleId: loanId, amount, method: "cash", date: today });
  const paymentsOf = () =>
    db
      .select()
      .from(creditPayments)
      .where(eq(creditPayments.creditSaleId, loanId))
      .orderBy(creditPayments.id);
  return { b, productId, customerId, loanId, payLoan, paymentsOf };
}

async function onlineSale(b: Awaited<ReturnType<typeof makeBusiness>>, productId: number) {
  const { id } = await saleSvc.createSale(b.cashier, {
    paymentMethod: "chapa",
    customerPhone: "0911223344",
    items: [{ productId, quantity: 2 }],
  });
  const [p] = await db.select().from(payments).where(eq(payments.saleId, id));
  return { id, payment: p };
}

/** Makes settling fail the way a dropped connection would: after Chapa said "paid". */
const breakSettlement = (businessId: number, broken: boolean) =>
  db
    .update(categories)
    .set({ isPredefined: !broken })
    .where(and(eq(categories.businessId, businessId), eq(categories.name, "Sales Income")));

describe("an online payment whose settlement fails can be retried", () => {
  it("for a shop sale", async () => {
    const { b, productId } = await shop();
    const { id, payment } = await onlineSale(b, productId);
    chapa.pay(payment.txRef);

    await breakSettlement(b.businessId, true);
    await expect(pay.confirmPayment(payment.txRef, "webhook")).rejects.toThrow();
    const [p] = await db.select().from(payments).where(eq(payments.id, payment.id));
    expect(p.status).toBe("pending"); // not claimed, so Chapa's retry works

    await breakSettlement(b.businessId, false);
    expect((await pay.confirmPayment(payment.txRef, "webhook")).status).toBe("success");
    expect((await saleRow(id)).status).toBe("paid");
  });

  it("for a loan", async () => {
    const { b, loanId } = await withLoan();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    chapa.pay(link.txRef);
    await breakSettlement(b.businessId, true);
    await expect(pay.confirmPayment(link.txRef, "webhook")).rejects.toThrow();
    await breakSettlement(b.businessId, false);
    await pay.confirmPayment(link.txRef, "webhook");
    expect(await loanRow(loanId)).toMatchObject({ status: "paid", remainingBalance: 0 });
  });

  it("flags money paid on a deleted loan instead of losing it", async () => {
    const { b, loanId } = await withLoan();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    await credit.deleteLoan(b.owner, { id: loanId, reason: "Mistake", returnStock: true });
    chapa.pay(link.txRef);
    await pay.confirmPayment(link.txRef, "webhook");
    const [p] = await pay.listPayments(b.owner);
    expect(p.overpaidBy).toBe(20_000);
  });
});

describe("voiding a paid sale", () => {
  it("returns the goods and removes the revenue and cost", async () => {
    const { b, productId } = await shop();
    const id = await sellCash(b.cashier, { productId, quantity: 3 });
    expect((await profitFor(b.businessId)).netProfit).toBe(6_000);

    await saleSvc.voidSale(b.owner, id, { reason: "Wrong item", returnStock: true });
    expect((await saleRow(id)).status).toBe("refunded");
    expect(await qty(productId)).toBe(10);
    expect(await profitFor(b.businessId)).toMatchObject({
      revenue: 0,
      cogs: 0,
      stockLosses: 0,
      netProfit: 0,
    });
    // only once
    expect(
      await status(saleSvc.voidSale(b.owner, id, { reason: "Again", returnStock: true })),
    ).toBe(400);
    expect(await qty(productId)).toBe(10);
  });

  it("counts goods that don't come back as a loss", async () => {
    const { b, productId } = await shop();
    const id = await sellCash(b.cashier, { productId, quantity: 3 });
    await saleSvc.voidSale(b.owner, id, { reason: "Broken", returnStock: false });
    expect(await qty(productId)).toBe(7);
    expect(await profitFor(b.businessId)).toMatchObject({
      revenue: 0,
      cogs: 0,
      stockLosses: 24_000,
      netProfit: -24_000,
    });
  });

  it("is owner-only, tenant-scoped and needs a paid sale", async () => {
    const { b, productId } = await shop();
    const other = await makeBusiness("Other");
    const id = await sellCash(b.cashier, { productId, quantity: 1 });
    const v = { reason: "Test", returnStock: true };
    expect(await status(saleSvc.voidSale(b.cashier, id, v))).toBe(403);
    expect(await status(saleSvc.voidSale(other.owner, id, v))).toBe(404);
    const online = await onlineSale(b, productId);
    expect(await status(saleSvc.voidSale(b.owner, online.id, v))).toBe(400);
  });

  it("runs when an online shop payment is marked refunded", async () => {
    const { b, productId } = await shop();
    const { id, payment } = await onlineSale(b, productId);
    chapa.pay(payment.txRef);
    await pay.confirmPayment(payment.txRef, "webhook");
    await pay.markRefunded(b.owner, payment.id, { returnStock: true });
    expect((await saleRow(id)).status).toBe("refunded");
    expect(await qty(productId)).toBe(10);
    expect((await profitFor(b.businessId)).revenue).toBe(0);
    expect((await pay.listPayments(b.owner))[0].status).toBe("refunded");
  });

  it("only changes the label when the payment arrived after the sale was cancelled", async () => {
    const { b, productId } = await shop();
    const { id, payment } = await onlineSale(b, productId);
    await saleSvc.cancelSale(b.owner, id);
    chapa.pay(payment.txRef);
    await pay.confirmPayment(payment.txRef, "webhook");
    await pay.markRefunded(b.owner, payment.id);
    expect((await saleRow(id)).status).toBe("cancelled");
    expect(await qty(productId)).toBe(10);
  });
});

describe("voiding a sale that was switched to cash", () => {
  it("keeps a late online payment marked as still to be refunded", async () => {
    const { b, productId } = await shop();
    const { id, payment } = await onlineSale(b, productId);
    await saleSvc.switchSaleToCash(b.owner, id);
    chapa.pay(payment.txRef);
    await pay.confirmPayment(payment.txRef, "webhook");
    await saleSvc.voidSale(b.owner, id, { reason: "Changed mind", returnStock: true });
    expect((await pay.listPayments(b.owner))[0]).toMatchObject({
      status: "success",
      refundSale: true,
    });
    await pay.markRefunded(b.owner, payment.id);
    expect(await qty(productId)).toBe(10); // the goods came back once
  });
});

describe("undoing a credit payment", () => {
  it("restores the balance, status, revenue and cost", async () => {
    const { b, loanId, payLoan, paymentsOf } = await withLoan();
    await payLoan(5_000);
    await payLoan(15_000);
    const [first, second] = await paymentsOf();

    await credit.undoPayment(b.owner, second.id);
    expect(await loanRow(loanId)).toMatchObject({ status: "partial", remainingBalance: 15_000 });
    expect(await profitFor(b.businessId)).toMatchObject({ revenue: 5_000, cogs: 4_000 });

    // paying again ends on exactly the full cost
    await payLoan(15_000);
    await credit.undoPayment(b.owner, first.id);
    expect(await loanRow(loanId)).toMatchObject({ status: "partial", remainingBalance: 5_000 });
    await payLoan(5_000);
    expect(await profitFor(b.businessId)).toMatchObject({ revenue: 20_000, cogs: 16_000 });
  });

  it("refuses other businesses, cashiers and online payments", async () => {
    const { b, loanId, payLoan, paymentsOf } = await withLoan();
    const other = await makeBusiness("Other");
    await payLoan(1_000);
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId, amount: 2_000 });
    chapa.pay(link.txRef);
    await pay.confirmPayment(link.txRef, "webhook");
    const [cash, online] = await paymentsOf();
    expect(await status(credit.undoPayment(other.owner, cash.id))).toBe(404);
    expect(await status(credit.undoPayment(b.cashier, cash.id))).toBe(403);
    expect(await status(credit.undoPayment(b.owner, online.id))).toBe(400);

    // an online payment is undone by marking it refunded
    await pay.markRefunded(b.owner, link.id);
    expect(await loanRow(loanId)).toMatchObject({ status: "partial", remainingBalance: 19_000 });
    const revs = await db.select().from(revenues).where(eq(revenues.creditSaleId, loanId));
    expect(revs.map((r) => r.amount)).toEqual([1_000]);
  });
});

describe("deleting a loan", () => {
  it("records unpaid goods as a loss when they don't come back", async () => {
    const { b, productId, loanId, payLoan } = await withLoan(); // goods cost 160.00
    await payLoan(5_000); // a quarter of the cost is recognised
    await credit.deleteLoan(b.owner, { id: loanId, reason: "Left town", returnStock: false });
    expect(await qty(productId)).toBe(8);
    expect(await profitFor(b.businessId)).toMatchObject({
      revenue: 5_000,
      cogs: 4_000,
      stockLosses: 12_000,
    });
  });

  it("won't take goods back while payments are still recorded", async () => {
    const { b, productId, loanId, payLoan, paymentsOf } = await withLoan();
    await payLoan(5_000);
    const back = { id: loanId, reason: "Returned", returnStock: true };
    expect(await status(credit.deleteLoan(b.owner, back))).toBe(400);
    await credit.undoPayment(b.owner, (await paymentsOf())[0].id);
    await credit.deleteLoan(b.owner, back);
    expect(await qty(productId)).toBe(10);
    expect(await profitFor(b.businessId)).toMatchObject({ revenue: 0, cogs: 0, stockLosses: 0 });
  });

  it("refuses a fully paid loan", async () => {
    const { b, loanId, payLoan } = await withLoan();
    await payLoan(20_000);
    expect(
      await status(credit.deleteLoan(b.owner, { id: loanId, reason: "Oops", returnStock: false })),
    ).toBe(400);
  });
});

describe("checkout retries", () => {
  const cart = (productId: number, clientKey: string) => ({
    paymentMethod: "cash" as const,
    clientKey,
    items: [{ productId, quantity: 2 }],
  });

  it("records the same cart once, even when both requests race for the last items", async () => {
    const { b, productId } = await shop(2);
    const key = crypto.randomUUID();
    const [x, y] = await Promise.all([
      saleSvc.createSale(b.cashier, cart(productId, key)),
      saleSvc.createSale(b.cashier, cart(productId, key)),
    ]);
    expect(x.id).toBe(y.id);
    expect(await qty(productId)).toBe(0);
    expect((await profitFor(b.businessId)).revenue).toBe(20_000);
  });

  it("can be retried after Chapa refused the link", async () => {
    const { b, productId } = await shop();
    const data = {
      ...cart(productId, crypto.randomUUID()),
      paymentMethod: "chapa" as const,
      customerPhone: "0911223344",
    };
    chapa.failNextInit(400, "Try later");
    expect(await status(saleSvc.createSale(b.cashier, data))).toBe(502);
    chapa.reset();
    expect((await saleSvc.createSale(b.cashier, data)).status).toBe("pending");
    expect(await qty(productId)).toBe(8);
  });
});

describe("recurring bills", () => {
  const rent = (b: Awaited<ReturnType<typeof makeBusiness>>, nextDueDate: string) => ({
    name: "Rent",
    amount: 100_000,
    categoryId: b.categoryId.rent,
    recurrence: "monthly" as const,
    nextDueDate,
  });
  const row = async (id: number) =>
    (await db.select().from(recurringExpenses).where(eq(recurringExpenses.id, id)))[0];

  it("keeps the 31st when a bill is edited in February", async () => {
    const b = await makeBusiness();
    const id = await recurring.createRecurring(b.owner, rent(b, "2026-01-31"));
    await recurring.skipRecurring(b.owner, id);
    await recurring.updateRecurring(b.owner, id, { ...rent(b, "2026-02-28"), amount: 120_000 });
    expect((await recurring.skipRecurring(b.owner, id)).nextDueDate).toBe("2026-03-31");
    // a new date sets a new day
    await recurring.updateRecurring(b.owner, id, rent(b, "2026-04-15"));
    expect((await recurring.skipRecurring(b.owner, id)).nextDueDate).toBe("2026-05-15");
  });

  it("handles a double click once", async () => {
    const b = await makeBusiness();
    const id = await recurring.createRecurring(b.owner, rent(b, "2026-01-10"));
    await recurring.skipRecurring(b.owner, id, "2026-01-10");
    expect(await status(recurring.skipRecurring(b.owner, id, "2026-01-10"))).toBe(409);
    expect(
      await status(recurring.recordRecurring(b.owner, id, today, { dueDate: "2026-01-10" })),
    ).toBe(409);
    expect((await row(id)).nextDueDate).toBe("2026-02-10");
  });

  it("records the amount and method actually used", async () => {
    const b = await makeBusiness();
    const id = await recurring.createRecurring(b.owner, rent(b, "2026-01-10"));
    const r = await recurring.recordRecurring(b.owner, id, today, {
      amount: 90_000,
      paymentMethod: "telebirr",
    });
    const e = await db.query.expenses.findFirst({
      where: (x, { eq: is }) => is(x.id, r.expenseId),
    });
    expect(e).toMatchObject({ amount: 90_000, paymentMethod: "telebirr" });
    expect((await row(id)).amount).toBe(100_000);
  });
});

describe("owner equity and currency", () => {
  it("lists and deletes capital entries", async () => {
    const b = await makeBusiness();
    const other = await makeBusiness("Other");
    const id = await addEquityEntry(b.owner, {
      type: "contribution",
      amount: 50_000,
      date: today,
      note: "Savings",
    });
    expect(await listEquity(b.owner)).toMatchObject([{ id, amount: 50_000, note: "Savings" }]);
    expect(await status(listEquity(b.cashier))).toBe(403);
    expect(await status(deleteEquityEntry(other.owner, id))).toBe(404);
    await deleteEquityEntry(b.owner, id);
    expect(await listEquity(b.owner)).toHaveLength(0);
  });

  it("locks the currency once money has been recorded", async () => {
    const { b, productId } = await shop();
    await updateBusiness(b.owner, { name: "New name", currency: "USD" });
    await sellCash(b.cashier, { productId, quantity: 1 });
    expect(await status(updateBusiness(b.owner, { name: "New name", currency: "ETB" }))).toBe(400);
    await updateBusiness(b.owner, { name: "Newer name", currency: "USD" });
    const [row] = await db.select().from(businesses).where(eq(businesses.id, b.businessId));
    expect(row).toMatchObject({ name: "Newer name", currency: "USD" });
  });
});
