import { and, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { payments, products, revenues, sales, stockMovements, systemSettings } from "#/db/schema";
import { hmacSha256Hex } from "#/server/crypto";
import * as pay from "#/server/services/payments";
import * as saleSvc from "#/server/services/sales";
import * as sms from "#/server/services/sms";
import { smsOutbox, smsPhone } from "#/server/textbee";
import { cartSaleSchema } from "#/server/transactions.schemas";

import { installFakeChapa } from "./chapa-fake";
import { makeBusiness, makeProduct } from "./fixtures";
import { installFakeTextbee } from "./textbee-fake";

const SECRET = "CHASECK_TEST-abcdefghijklmnop";
const PUBLIC = "CHAPUBK_TEST-abcdefghijklmnop";
const WEBHOOK_SECRET = "whsec-0123456789abcdef";
const TEXTBEE_KEY = "tb-key-0123456789abcdef";

let chapa: ReturnType<typeof installFakeChapa>;
let textbee: ReturnType<typeof installFakeTextbee>;
beforeAll(() => {
  chapa = installFakeChapa();
  textbee = installFakeTextbee();
});
beforeEach(() => {
  chapa.reset();
  textbee.reset();
  smsOutbox.length = 0;
});

async function setup({ chapaKeys = true, smsKeys = true } = {}) {
  const b = await makeBusiness("Cart shop");
  if (chapaKeys)
    await pay.saveChapaKeys({
      publicKey: PUBLIC,
      secretKey: SECRET,
      webhookSecret: WEBHOOK_SECRET,
    });
  else await pay.removeChapaKeys();
  if (smsKeys) await sms.saveSmsSettings({ apiKey: TEXTBEE_KEY, deviceId: "dev12345" });
  else await sms.removeSmsSettings();
  const sugar = await makeProduct(b.businessId, 10, "Sugar 1kg"); // 100.00 each
  const oil = await makeProduct(b.businessId, 5, "Oil 1L");
  return { b, sugar, oil };
}

const stockOf = async (id: number) =>
  (await db.select({ q: products.quantity }).from(products).where(eq(products.id, id)))[0].q;
const revenuesOf = (saleId: number) =>
  db.select().from(revenues).where(eq(revenues.saleId, saleId));
const saleRow = async (id: number) => (await db.select().from(sales).where(eq(sales.id, id)))[0];
const linkOf = async (saleId: number) =>
  (await db.select().from(payments).where(eq(payments.saleId, saleId)))[0];

describe("cart schema", () => {
  it("requires a valid phone for online payment only", () => {
    const items = [{ productId: 1, quantity: 1 }];
    expect(cartSaleSchema.safeParse({ items, paymentMethod: "cash" }).success).toBe(true);
    expect(cartSaleSchema.safeParse({ items, paymentMethod: "chapa" }).success).toBe(false);
    expect(
      cartSaleSchema.safeParse({ items, paymentMethod: "chapa", customerPhone: "12345" }).success,
    ).toBe(false);
    expect(
      cartSaleSchema.safeParse({ items, paymentMethod: "chapa", customerPhone: "0911 223344" })
        .success,
    ).toBe(true);
    expect(cartSaleSchema.safeParse({ items: [], paymentMethod: "cash" }).success).toBe(false);
  });

  it("normalises phones to E.164", () => {
    expect(smsPhone("0911 223344")).toBe("+251911223344");
    expect(smsPhone("+251 711 223344")).toBe("+251711223344");
    expect(smsPhone("12345")).toBeNull();
  });
});

describe("cash cart", () => {
  it("records one paid sale, decrements stock and writes a revenue row per item", async () => {
    const { b, sugar, oil } = await setup();
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "cash",
      items: [
        { productId: sugar, quantity: 2 },
        { productId: oil, quantity: 1 },
        { productId: sugar, quantity: 1 }, // merged with the first line
        { quantity: 1, amount: 2_500, description: "Plastic bag" },
      ],
    });
    expect(r.status).toBe("paid");
    const s = await saleRow(r.id);
    expect(s).toMatchObject({ status: "paid", total: 3 * 10_000 + 10_000 + 2_500 });
    expect(await stockOf(sugar)).toBe(7);
    expect(await stockOf(oil)).toBe(4);
    const rev = await revenuesOf(r.id);
    expect(rev).toHaveLength(3);
    expect(rev.reduce((t, x) => t + x.amount, 0)).toBe(s.total);
    expect(rev.find((x) => x.productId === sugar)).toMatchObject({ quantity: 3, amount: 30_000 });
    expect(textbee.sent).toHaveLength(0);

    const list = await saleSvc.listCashierSales(b.cashier);
    expect(list.total).toBe(s.total);
    expect(list.sales[0].items).toHaveLength(3);
  });

  it("rolls back the whole cart when one item is out of stock", async () => {
    const { b, sugar, oil } = await setup();
    await expect(
      saleSvc.createSale(b.cashier, {
        paymentMethod: "cash",
        items: [
          { productId: sugar, quantity: 2 },
          { productId: oil, quantity: 6 },
        ],
      }),
    ).rejects.toThrow(/Insufficient stock/);
    expect(await stockOf(sugar)).toBe(10);
    expect(await db.select().from(sales).where(eq(sales.businessId, b.businessId))).toHaveLength(0);
  });

  it("never oversells when two tills race for the last items", async () => {
    const { b, oil } = await setup(); // 5 oil in stock
    const sell = () =>
      saleSvc.createSale(b.cashier, {
        paymentMethod: "cash",
        items: [{ productId: oil, quantity: 3 }],
      });
    // both read "5 left" before either writes
    const results = await Promise.allSettled([sell(), sell()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(String(failed.reason)).toMatch(/Insufficient stock/);
    expect(await stockOf(oil)).toBe(2);
    // the losing cart left nothing behind
    expect(await db.select().from(sales).where(eq(sales.businessId, b.businessId))).toHaveLength(1);
    expect(
      await db.select().from(stockMovements).where(eq(stockMovements.productId, oil)),
    ).toHaveLength(1);
  });

  it("handles a cart with many lines", async () => {
    const { b } = await setup();
    const ids = await Promise.all(
      Array.from({ length: 15 }, (_, i) => makeProduct(b.businessId, 3, `Item ${i}`)),
    );
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "cash",
      items: ids.map((productId) => ({ productId, quantity: 1 })),
    });
    expect(await revenuesOf(r.id)).toHaveLength(15);
  });
});

describe("online payment cart", () => {
  it("reserves stock, stays unpaid with no revenue and texts the Chapa link", async () => {
    const { b, sugar } = await setup();
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "chapa",
      customerPhone: "0911223344",
      items: [{ productId: sugar, quantity: 3 }],
    });
    expect(r).toMatchObject({ status: "pending", smsSent: true, simulated: false });
    expect(await stockOf(sugar)).toBe(7);
    expect(await revenuesOf(r.id)).toHaveLength(0);
    const link = await linkOf(r.id);
    expect(link).toMatchObject({ status: "pending", amount: 30_000 });
    expect(textbee.sent).toHaveLength(1);
    expect(textbee.sent[0]).toMatchObject({
      to: ["+251911223344"],
      deviceId: "dev12345",
      apiKey: TEXTBEE_KEY,
    });
    expect(textbee.sent[0].message).toContain(link.checkoutUrl);
    expect((await saleSvc.listCashierSales(b.cashier)).pendingTotal).toBe(30_000);
  });

  it("is marked paid exactly once when webhook and return page both confirm", async () => {
    const { b, sugar } = await setup();
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "chapa",
      customerPhone: "0711223344",
      items: [{ productId: sugar, quantity: 2 }],
    });
    const link = await linkOf(r.id);
    chapa.pay(link.txRef);
    const body = JSON.stringify({ tx_ref: link.txRef, status: "success" });
    await Promise.all([
      pay.handleWebhook(
        body,
        new Headers({ "x-chapa-signature": hmacSha256Hex(WEBHOOK_SECRET, body) }),
      ),
      pay.publicPaymentStatus(link.txRef),
      pay.confirmPayment(link.txRef, "callback"),
    ]);
    expect(await saleRow(r.id)).toMatchObject({ status: "paid" });
    const rev = await revenuesOf(r.id);
    expect(rev).toHaveLength(1);
    expect(rev[0]).toMatchObject({ amount: 20_000, paymentMethod: "chapa", quantity: 2 });
    expect(await stockOf(sugar)).toBe(8); // not decremented twice
  });

  it("keeps the sale unpaid with the error when the SMS fails, and can resend", async () => {
    const { b, sugar } = await setup();
    textbee.failNext(400, "No enabled device found.");
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "chapa",
      customerPhone: "0911223344",
      items: [{ productId: sugar, quantity: 1 }],
    });
    expect(r).toMatchObject({ status: "pending", smsSent: false });
    expect(r.smsError).toContain("No enabled device");
    expect((await saleRow(r.id)).smsError).toContain("No enabled device");

    const again = await saleSvc.resendSaleSms(b.cashier, r.id);
    expect(again.smsSent).toBe(true);
    expect((await saleRow(r.id)).smsError).toBeNull();
    // the same link is reused
    expect(await db.select().from(payments).where(eq(payments.saleId, r.id))).toHaveLength(1);
  });

  it("logs the SMS instead of sending when textbee isn't set up", async () => {
    const { b, sugar } = await setup({ smsKeys: false });
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "chapa",
      customerPhone: "0911223344",
      items: [{ productId: sugar, quantity: 1 }],
    });
    expect(r).toMatchObject({ smsSent: true, simulated: true });
    expect(textbee.sent).toHaveLength(0);
    expect(smsOutbox[0].to).toBe("+251911223344");
  });

  it("refuses before touching stock when Chapa isn't set up", async () => {
    const { b, sugar } = await setup({ chapaKeys: false });
    await expect(
      saleSvc.createSale(b.cashier, {
        paymentMethod: "chapa",
        customerPhone: "0911223344",
        items: [{ productId: sugar, quantity: 1 }],
      }),
    ).rejects.toThrow(/Chapa/);
    expect(await stockOf(sugar)).toBe(10);
  });

  it("returns the stock if Chapa refuses to create the link", async () => {
    const { b, sugar } = await setup();
    chapa.failNextInit(400, "Invalid currency");
    await expect(
      saleSvc.createSale(b.cashier, {
        paymentMethod: "chapa",
        customerPhone: "0911223344",
        items: [{ productId: sugar, quantity: 4 }],
      }),
    ).rejects.toThrow(/Invalid currency/);
    expect(await stockOf(sugar)).toBe(10);
    const [s] = await db.select().from(sales).where(eq(sales.businessId, b.businessId));
    expect(s.status).toBe("cancelled");
  });

  it("cancel closes the link and returns the stock", async () => {
    const { b, sugar, oil } = await setup();
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "chapa",
      customerPhone: "0911223344",
      items: [
        { productId: sugar, quantity: 2 },
        { productId: oil, quantity: 1 },
      ],
    });
    await saleSvc.cancelSale(b.cashier, r.id);
    expect(await saleRow(r.id)).toMatchObject({ status: "cancelled" });
    expect(await stockOf(sugar)).toBe(10);
    expect(await stockOf(oil)).toBe(5);
    expect((await linkOf(r.id)).status).toBe("failed");
    const back = await db
      .select()
      .from(stockMovements)
      .where(and(eq(stockMovements.refId, r.id), eq(stockMovements.type, "in")));
    expect(back).toHaveLength(2);
    expect(await revenuesOf(r.id)).toHaveLength(0);
  });

  it("won't cancel a sale the customer has already paid", async () => {
    const { b, sugar } = await setup();
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "chapa",
      customerPhone: "0911223344",
      items: [{ productId: sugar, quantity: 1 }],
    });
    chapa.pay((await linkOf(r.id)).txRef);
    await expect(saleSvc.cancelSale(b.cashier, r.id)).rejects.toThrow(/already paid/);
    expect(await saleRow(r.id)).toMatchObject({ status: "paid" });
    expect(await stockOf(sugar)).toBe(9);
  });

  it("switch to cash records cash revenue and keeps the stock out", async () => {
    const { b, sugar } = await setup();
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "chapa",
      customerPhone: "0911223344",
      items: [{ productId: sugar, quantity: 2 }],
    });
    await saleSvc.switchSaleToCash(b.cashier, r.id);
    expect(await saleRow(r.id)).toMatchObject({ status: "paid", paymentMethod: "cash" });
    const rev = await revenuesOf(r.id);
    expect(rev).toHaveLength(1);
    expect(rev[0]).toMatchObject({ paymentMethod: "cash", amount: 20_000 });
    expect(await stockOf(sugar)).toBe(8);
    expect((await linkOf(r.id)).status).toBe("failed");
  });

  it("flags a payment that arrives after the sale was cancelled", async () => {
    const { b, sugar } = await setup();
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "chapa",
      customerPhone: "0911223344",
      items: [{ productId: sugar, quantity: 1 }],
    });
    await saleSvc.cancelSale(b.cashier, r.id);
    const link = await linkOf(r.id);
    chapa.pay(link.txRef);
    await pay.confirmPayment(link.txRef, "webhook");
    expect(await saleRow(r.id)).toMatchObject({ status: "cancelled" });
    expect(await revenuesOf(r.id)).toHaveLength(0);
    const [logged] = (await pay.listPayments(b.owner)).filter((p) => p.saleId === r.id);
    expect(logged).toMatchObject({ status: "success", refundSale: true });
  });

  it("can't touch another business's sale", async () => {
    const { b, sugar } = await setup();
    const other = await makeBusiness("Other");
    const r = await saleSvc.createSale(b.cashier, {
      paymentMethod: "chapa",
      customerPhone: "0911223344",
      items: [{ productId: sugar, quantity: 1 }],
    });
    await expect(saleSvc.cancelSale(other.cashier, r.id)).rejects.toThrow(/not found/);
  });
});

describe("SMS settings (platform-wide)", () => {
  it("stores the API key encrypted and only returns it masked", async () => {
    await setup();
    const [row] = await db.select().from(systemSettings).where(eq(systemSettings.key, "sms"));
    expect(JSON.stringify(row.value)).not.toContain("0123456789");
    const st = await sms.getSmsSettings();
    expect(st).toMatchObject({ configured: true, deviceId: "dev12345" });
    expect(JSON.stringify(st)).not.toContain(TEXTBEE_KEY);
    await sms.sendTestSms("0911223344");
    expect(textbee.sent.at(-1)?.to).toEqual(["+251911223344"]);
  });

  it("every business sends through the same account", async () => {
    const one = await setup();
    const two = await setup();
    for (const { b, sugar } of [one, two])
      await saleSvc.createSale(b.cashier, {
        paymentMethod: "chapa",
        customerPhone: "0911223344",
        items: [{ productId: sugar, quantity: 1 }],
      });
    expect(textbee.sent.map((m) => m.apiKey)).toEqual([TEXTBEE_KEY, TEXTBEE_KEY]);
  });
});
