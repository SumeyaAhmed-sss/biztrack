import { addDays, format } from "date-fns";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { creditSales, customers, products, revenues, stockMovements } from "#/db/schema";
import { todayISO } from "#/domain/dates";
import { AppError } from "#/server/app-error";
import { creditSaleSchema } from "#/server/credit.schemas";
import * as credit from "#/server/services/credit";
import { getDashboard } from "#/server/services/dashboard";
import * as tx from "#/server/services/transactions";

import { makeBusiness, makeProduct } from "./fixtures";

const today = todayISO();
const inDays = (n: number) => format(addDays(new Date(`${today}T12:00:00`), n), "yyyy-MM-dd");

async function rejects(p: Promise<unknown>, status: number, message?: RegExp) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
  if (message) expect((err as AppError).message).toMatch(message);
}

async function setup(stock = 10) {
  const b = await makeBusiness();
  const productId = await makeProduct(b.businessId, stock);
  const customerId = await credit.createCustomer(b.owner, {
    name: "Almaz Bekele",
    phone: "0911223344",
    email: null,
    address: "Kezira, Dire Dawa",
  });
  const sale = (over: Partial<Parameters<typeof credit.createCreditSale>[1]> = {}) =>
    credit.createCreditSale(b.owner, {
      customerId,
      productId,
      quantity: 2,
      amount: 20_000,
      dueDate: inDays(14),
      note: null,
      ...over,
    });
  return { b, productId, customerId, sale };
}

const qty = async (id: number) =>
  (await db.select().from(products).where(eq(products.id, id)))[0].quantity;

describe("credit sale validation", () => {
  it("refuses due dates in the past", () => {
    const r = creditSaleSchema.safeParse({
      customerId: "1",
      productId: "1",
      quantity: "1",
      amount: "10",
      dueDate: "2020-01-01",
    });
    expect(r.success).toBe(false);
  });
});

describe("credit sales", () => {
  it("reduces stock and opens a pending loan", async () => {
    const { b, productId, sale } = await setup();
    const { id } = await sale();
    expect(await qty(productId)).toBe(8);
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, id));
    expect(loan).toMatchObject({ status: "pending", amount: 20_000, remainingBalance: 20_000 });
    const [move] = await db
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.refId, id), eq(stockMovements.reason, "credit_sale")));
    expect(move).toMatchObject({ type: "out", quantity: 2 });
    // no revenue until money is received (cash basis)
    expect(
      await db.select().from(revenues).where(eq(revenues.businessId, b.businessId)),
    ).toHaveLength(0);
  });

  it("refuses a credit sale when stock is zero (TC-04)", async () => {
    const { b, sale } = await setup(0);
    await rejects(sale({ quantity: 1 }), 400, /out of stock/);
    expect(
      await db.select().from(creditSales).where(eq(creditSales.businessId, b.businessId)),
    ).toHaveLength(0);
  });
});

describe("payments", () => {
  it("records partial then full payments, each as revenue", async () => {
    const { b, sale } = await setup();
    const { id } = await sale();

    const p1 = await credit.recordPayment(b.owner, {
      creditSaleId: id,
      amount: 5_000,
      method: "cash",
      date: today,
    });
    expect(p1).toMatchObject({ remainingBalance: 15_000, status: "partial" });

    const p2 = await credit.recordPayment(b.owner, {
      creditSaleId: id,
      amount: 15_000,
      method: "telebirr",
      date: today,
    });
    expect(p2).toMatchObject({ remainingBalance: 0, status: "paid" });

    const revs = await db.select().from(revenues).where(eq(revenues.creditSaleId, id));
    expect(revs.map((r) => r.amount).sort((x, y) => x - y)).toEqual([5_000, 15_000]);
    expect(revs.every((r) => r.categoryId === b.categoryId.sales)).toBe(true);

    // revenue tied to a credit sale can't be deleted from Transactions
    await rejects(tx.deleteRevenue(b.owner, revs[0].id), 400, /credit sale/);
  });

  it("applies concurrent payments one after the other, never below zero", async () => {
    const { b, sale } = await setup();
    const { id } = await sale(); // 20_000 owed
    const pay = (amount: number) =>
      credit.recordPayment(b.owner, { creditSaleId: id, amount, method: "cash", date: today });
    // both read "20_000 owed"; the second must recompute instead of overwriting the first
    const results = await Promise.allSettled([pay(15_000), pay(15_000)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, id));
    expect(loan).toMatchObject({ remainingBalance: 5_000, status: "partial" });
    const revs = await db.select().from(revenues).where(eq(revenues.creditSaleId, id));
    expect(revs).toHaveLength(1);

    // two that both fit are both recorded
    await Promise.all([pay(2_000), pay(3_000)]);
    const [after] = await db.select().from(creditSales).where(eq(creditSales.id, id));
    expect(after).toMatchObject({ remainingBalance: 0, status: "paid" });
  });

  it("prevents overpayment and paying a settled loan", async () => {
    const { b, sale } = await setup();
    const { id } = await sale();
    await rejects(
      credit.recordPayment(b.owner, {
        creditSaleId: id,
        amount: 20_001,
        method: "cash",
        date: today,
      }),
      400,
      /exceed the remaining balance/,
    );
    await credit.recordPayment(b.owner, {
      creditSaleId: id,
      amount: 20_000,
      method: "cash",
      date: today,
    });
    await rejects(
      credit.recordPayment(b.owner, { creditSaleId: id, amount: 1, method: "cash", date: today }),
      400,
      /already fully paid/,
    );
  });

  it("counts payments in dashboard revenue", async () => {
    const { b, sale } = await setup();
    const { id } = await sale();
    await credit.recordPayment(b.owner, {
      creditSaleId: id,
      amount: 7_500,
      method: "cash",
      date: today,
    });
    const d = await getDashboard(b.owner, "day");
    expect(d.totals.revenue).toBe(7_500);
  });
});

describe("loan deletion", () => {
  it("requires a reason, keeps the record and can return stock", async () => {
    const { b, productId, sale } = await setup();
    const { id } = await sale();
    await rejects(
      credit.deleteLoan(b.owner, { id, reason: " ", returnStock: true }),
      400,
      /reason/,
    );

    await credit.deleteLoan(b.owner, {
      id,
      reason: "Customer returned the goods",
      returnStock: true,
    });
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, id));
    expect(loan).toMatchObject({
      status: "deleted",
      deletionReason: "Customer returned the goods",
    });
    expect(loan.deletedAt).not.toBeNull();
    expect(await qty(productId)).toBe(10);

    await rejects(
      credit.deleteLoan(b.owner, { id, reason: "again", returnStock: false }),
      400,
      /already deleted/,
    );
    await rejects(
      credit.recordPayment(b.owner, { creditSaleId: id, amount: 1, method: "cash", date: today }),
      400,
      /deleted/,
    );
  });

  it("can write off a loan without returning stock", async () => {
    const { b, productId, sale } = await setup();
    const { id } = await sale();
    await credit.deleteLoan(b.owner, { id, reason: "Customer left town", returnStock: false });
    expect(await qty(productId)).toBe(8);
  });
});

describe("customers", () => {
  it("lists outstanding balances and next due date, debtors first", async () => {
    const { b, sale, customerId } = await setup();
    await credit.createCustomer(b.owner, {
      name: "Zero Debt",
      phone: "0911000000",
      email: null,
      address: null,
    });
    await sale({ amount: 10_000, dueDate: inDays(2) });
    await sale({ amount: 5_000, dueDate: inDays(20) });

    const list = await credit.listCustomers(b.owner);
    expect(list[0]).toMatchObject({
      id: customerId,
      outstanding: 15_000,
      openLoans: 2,
      nextDue: inDays(2),
      dueFlag: "due_soon",
    });
    expect(list[1]).toMatchObject({ name: "Zero Debt", outstanding: 0, dueFlag: null });
    expect(await credit.listCustomers(b.owner, "almaz")).toHaveLength(1);
    expect(await credit.listCustomers(b.owner, "0911223")).toHaveLength(1);
  });

  it("builds credit history and payment behaviour", async () => {
    const { b, customerId, sale } = await setup();
    const { id: a } = await sale({ amount: 10_000 });
    const { id: c } = await sale({ amount: 4_000 });
    await credit.recordPayment(b.owner, {
      creditSaleId: a,
      amount: 10_000,
      method: "cash",
      date: today,
    });
    await credit.recordPayment(b.owner, {
      creditSaleId: c,
      amount: 1_000,
      method: "cash",
      date: today,
    });

    const p = await credit.getCustomer(b.owner, customerId);
    expect(p.loans).toHaveLength(2);
    expect(p.loans.find((l) => l.id === a)).toMatchObject({ status: "paid", paidOn: today });
    expect(p.loans.find((l) => l.id === c)?.payments).toHaveLength(1);
    expect(p.behavior).toMatchObject({
      loans: 2,
      totalBorrowed: 14_000,
      totalPaid: 11_000,
      outstanding: 3_000,
      paidOnTime: 1,
      rating: "good",
    });
  });

  it("shows overdue loans as overdue and can persist the status", async () => {
    const { b, customerId, sale } = await setup();
    const { id } = await sale();
    await db
      .update(creditSales)
      .set({ dueDate: inDays(-3) })
      .where(eq(creditSales.id, id));

    const p = await credit.getCustomer(b.owner, customerId);
    expect(p.loans[0]).toMatchObject({ status: "overdue", dueFlag: "overdue" });
    expect(p.behavior.rating).toBe("risky");

    expect(await credit.markOverdue(b.businessId)).toBe(1);
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, id));
    expect(loan.status).toBe("overdue");
    // paying an overdue loan still works and settles it
    const r = await credit.recordPayment(b.owner, {
      creditSaleId: id,
      amount: 20_000,
      method: "cash",
      date: today,
    });
    expect(r.status).toBe("paid");
  });

  it("blocks deleting customers with open loans, archives those with history", async () => {
    const { b, customerId, sale } = await setup();
    const { id } = await sale();
    await rejects(credit.deleteCustomer(b.owner, customerId), 400, /still owes/);

    await credit.recordPayment(b.owner, {
      creditSaleId: id,
      amount: 20_000,
      method: "cash",
      date: today,
    });
    const r = await credit.deleteCustomer(b.owner, customerId);
    expect(r.archived).toBe(true);
    expect(await credit.listCustomers(b.owner)).toHaveLength(0);
    const [row] = await db.select().from(customers).where(eq(customers.id, customerId));
    expect(row.archivedAt).not.toBeNull();

    const fresh = await credit.createCustomer(b.owner, {
      name: "New",
      phone: "0911999999",
      email: null,
      address: null,
    });
    expect((await credit.deleteCustomer(b.owner, fresh)).archived).toBe(false);
  });

  it("is owner-only and tenant-scoped", async () => {
    const { b, customerId, sale } = await setup();
    const other = await makeBusiness("Other");
    const { id } = await sale();
    await rejects(credit.listCustomers(b.cashier), 403);
    await rejects(
      credit.recordPayment(b.cashier, { creditSaleId: id, amount: 1, method: "cash", date: today }),
      403,
    );
    await rejects(credit.getCustomer(other.owner, customerId), 404);
    await rejects(
      credit.recordPayment(other.owner, {
        creditSaleId: id,
        amount: 1,
        method: "cash",
        date: today,
      }),
      404,
    );
    await rejects(credit.deleteLoan(other.owner, { id, reason: "nope", returnStock: false }), 404);
  });
});
