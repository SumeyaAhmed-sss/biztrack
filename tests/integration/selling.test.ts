/** Sales history, alerts and the daily job around everyday selling. */
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { account, payments, products, sales, session, user } from "#/db/schema";
import { todayISO } from "#/domain/dates";
import type { AppError } from "#/server/app-error";
import { verifyPassword } from "#/server/password";
import { currentAlerts, listNotifications } from "#/server/services/alerts";
import { stockIn } from "#/server/services/inventory";
import { runAlertJob } from "#/server/services/jobs";
import * as pay from "#/server/services/payments";
import * as saleSvc from "#/server/services/sales";
import { createSupplier } from "#/server/services/suppliers";
import { resetCashierPassword } from "#/server/services/team";
import { listRevenues, listSaleProducts } from "#/server/services/transactions";

import { installFakeChapa } from "./chapa-fake";
import { makeBusiness, makeProduct, sellCash } from "./fixtures";

const today = todayISO();
const HOUR = 3_600_000;
const daysFromNow = (n: number) => todayISO(new Date(Date.now() + n * 24 * HOUR));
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

async function onlineSale(b: Awaited<ReturnType<typeof makeBusiness>>, productId: number) {
  const { id } = await saleSvc.createSale(b.cashier, {
    paymentMethod: "chapa",
    customerPhone: "0911223344",
    items: [{ productId, quantity: 1 }],
  });
  const [p] = await db.select().from(payments).where(eq(payments.saleId, id));
  return { id, payment: p };
}

describe("sales lists", () => {
  it("filters history by date and status, and opens one sale", async () => {
    const b = await makeBusiness();
    const other = await makeBusiness("Other");
    const productId = await makeProduct(b.businessId, 10);
    const old = await sellCash(b.cashier, { productId, quantity: 1 });
    await db.update(sales).set({ date: "2026-01-05" }).where(eq(sales.id, old));
    const voided = await sellCash(b.cashier, { productId, quantity: 2 });
    await saleSvc.voidSale(b.owner, voided, { reason: "Test", returnStock: true });
    const kept = await sellCash(b.cashier, { productId, quantity: 3 });

    const all = await saleSvc.listSalesHistory(b.owner, {});
    expect(all.sales.map((s) => s.id)).toEqual([kept, voided, old]);
    expect(all).toMatchObject({ count: 3, total: 40_000, hasMore: false }); // voided isn't counted
    expect(all.sales[0].items).toMatchObject([{ quantity: 3 }]);

    const ids = async (f: Parameters<typeof saleSvc.listSalesHistory>[1]) =>
      (await saleSvc.listSalesHistory(b.owner, f)).sales.map((s) => s.id);
    expect(await ids({ to: "2026-01-31" })).toEqual([old]);
    expect(await ids({ status: "refunded" })).toEqual([voided]);
    expect(await ids({ id: old })).toEqual([old]);
    expect((await saleSvc.listSalesHistory(other.owner, { id: old })).sales).toEqual([]);
    expect(await status(saleSvc.listSalesHistory(b.cashier, {}))).toBe(403);
    // Transactions can link to the sale
    expect((await listRevenues(b.owner, {})).items[0].saleId).toBe(kept);
  });

  it("counts today's total beyond the rows shown", async () => {
    const b = await makeBusiness();
    await db.insert(sales).values(
      Array.from({ length: 305 }, () => ({
        businessId: b.businessId,
        date: today,
        total: 100,
        paymentMethod: "cash" as const,
        status: "paid" as const,
        createdBy: b.cashier.id,
      })),
    );
    const r = await saleSvc.listCashierSales(b.cashier);
    expect(r.sales).toHaveLength(300);
    expect(r.total).toBe(30_500);
  });

  it("marks expired products for the till", async () => {
    const b = await makeBusiness();
    const old = await makeProduct(b.businessId, 5, "Old milk");
    await makeProduct(b.businessId, 5, "Sugar");
    await db
      .update(products)
      .set({ expiryDate: daysFromNow(-1) })
      .where(eq(products.id, old));
    const r = await listSaleProducts(b.cashier);
    expect(r.products.map((p) => [p.name, p.expired])).toEqual([
      ["Old milk", true],
      ["Sugar", false],
    ]);
  });
});

describe("alerts for suppliers and unpaid sales", () => {
  it("warns before a supplier payment is due and when it is late", async () => {
    const b = await makeBusiness();
    const supplierId = await createSupplier(b.owner, {
      name: "Kezira Wholesale",
      phone: "0911000000",
      email: null,
      address: null,
    });
    const productId = await makeProduct(b.businessId, 50);
    const owe = (dueDate: string) =>
      stockIn(b.owner, {
        productId,
        quantity: 1,
        unitCost: 8_000,
        date: today,
        recordExpense: true,
        note: null,
        supplierId,
        payLater: true,
        dueDate,
      });
    await owe(daysFromNow(20)); // not yet
    await owe(daysFromNow(2));
    await owe(daysFromNow(-1));
    const found = (await currentAlerts(b.businessId)).filter((a) => a.supplierId === supplierId);
    expect(found.map((a) => [a.kind, a.severity])).toEqual([
      ["supplier_overdue", "danger"],
      ["supplier_due", "warning"],
    ]);
    const { items } = await listNotifications(b.owner);
    expect(items.filter((n) => n.supplierId === supplierId)).toHaveLength(2);
  });

  it("reminds about online sales unpaid for over a day", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 50);
    const { id } = await onlineSale(b, productId);
    const unpaid = async () =>
      (await currentAlerts(b.businessId)).filter((a) => a.kind === "unpaid_sale");
    expect(await unpaid()).toHaveLength(0);
    await db
      .update(sales)
      .set({ createdAt: new Date(Date.now() - 25 * HOUR) })
      .where(eq(sales.id, id));
    expect(await unpaid()).toMatchObject([{ ref: `sale:${id}`, severity: "warning" }]);
  });

  it("settles payments whose webhook never arrived, before raising alerts", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 50);
    const paid = await onlineSale(b, productId);
    const waiting = await onlineSale(b, productId);
    chapa.pay(paid.payment.txRef);
    expect((await runAlertJob()).paymentsSettled).toBe(1);
    const st = async (id: number) =>
      (await db.select().from(sales).where(eq(sales.id, id)))[0].status;
    expect(await st(paid.id)).toBe("paid");
    expect(await st(waiting.id)).toBe("pending");
  });
});

describe("cashier password reset", () => {
  it("changes the password, ends sessions and lifts a lockout", async () => {
    const b = await makeBusiness();
    const other = await makeBusiness("Other");
    const id = b.cashier.id;
    await db.insert(account).values({
      id: crypto.randomUUID(),
      accountId: id,
      providerId: "credential",
      userId: id,
      password: "old",
    });
    await db.insert(session).values({
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      userId: id,
      expiresAt: new Date(Date.now() + HOUR),
    });
    await db
      .update(user)
      .set({ lockedUntil: new Date(Date.now() + HOUR) })
      .where(eq(user.id, id));

    expect(await status(resetCashierPassword(other.owner, id, "new-password"))).toBe(404);
    expect(await status(resetCashierPassword(b.cashier, id, "new-password"))).toBe(403);
    expect(await status(resetCashierPassword(b.owner, b.owner.id, "new-password"))).toBe(404);

    await resetCashierPassword(b.owner, id, "new-password");
    const [a] = await db.select().from(account).where(eq(account.userId, id));
    expect(await verifyPassword({ hash: a.password ?? "", password: "new-password" })).toBe(true);
    expect(await db.select().from(session).where(eq(session.userId, id))).toHaveLength(0);
    const [u] = await db.select().from(user).where(eq(user.id, id));
    expect(u.lockedUntil).toBeNull();
  });
});

describe("closing an unpaid sale when Chapa can't confirm its link", () => {
  const stock = async (id: number) =>
    (await db.select().from(products).where(eq(products.id, id)))[0].quantity;
  const payment = async (id: number) =>
    (await db.select().from(payments).where(eq(payments.id, id)))[0];

  it("cancels while Chapa is unreachable, and flags a payment that arrives later", async () => {
    const b = await makeBusiness();
    const productId = await makeProduct(b.businessId, 10);
    const s = await onlineSale(b, productId);
    expect(await stock(productId)).toBe(9);
    chapa.setOffline(true);
    expect(await saleSvc.cancelSale(b.cashier, s.id)).toEqual({ unchecked: true });
    expect(await stock(productId)).toBe(10);

    chapa.setOffline(false);
    chapa.pay(s.payment.txRef);
    await pay.confirmPayment(s.payment.txRef, "webhook");
    expect(await payment(s.payment.id)).toMatchObject({
      status: "success",
      rawResponse: { saleNotPending: true },
    });
    expect(await stock(productId)).toBe(10);
  });

  it("switches to cash after an amount mismatch, which stays marked for review", async () => {
    const b = await makeBusiness();
    const s = await onlineSale(b, await makeProduct(b.businessId, 10));
    chapa.pay(s.payment.txRef, "success", "1.00");
    expect(await saleSvc.switchSaleToCash(b.cashier, s.id)).toEqual({ unchecked: true });
    const [sale] = await db.select().from(sales).where(eq(sales.id, s.id));
    expect(sale).toMatchObject({ status: "paid", paymentMethod: "cash" });
    expect(await payment(s.payment.id)).toMatchObject({
      status: "failed",
      rawResponse: { mismatch: true },
    });
  });

  it("never overwrites a payment recorded while the link is being cancelled", async () => {
    const b = await makeBusiness();
    const s = await onlineSale(b, await makeProduct(b.businessId, 10));
    chapa.onNextVerify(async () => {
      chapa.pay(s.payment.txRef);
      await pay.confirmPayment(s.payment.txRef, "webhook");
    });
    await expect(pay.cancelPaymentLink(b.owner, s.payment.id)).rejects.toThrow(/already paid/);
    expect((await payment(s.payment.id)).status).toBe("success");
  });
});
