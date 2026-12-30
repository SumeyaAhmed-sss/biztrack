import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { creditPayments, creditSales, payments, revenues, systemSettings } from "#/db/schema";
import { todayISO } from "#/domain/dates";
import { AppError } from "#/server/app-error";
import { chapaPhone } from "#/server/chapa";
import { hmacSha256Hex } from "#/server/crypto";
import { devOutbox } from "#/server/mailer";
import * as credit from "#/server/services/credit";
import * as pay from "#/server/services/payments";

import { installFakeChapa } from "./chapa-fake";
import { makeBusiness, makeProduct } from "./fixtures";

const SECRET = "CHASECK_TEST-abcdefghijklmnop";
const PUBLIC = "CHAPUBK_TEST-abcdefghijklmnop";
const WEBHOOK_SECRET = "whsec-0123456789abcdef";

let chapa: ReturnType<typeof installFakeChapa>;
beforeAll(() => {
  chapa = installFakeChapa();
});
beforeEach(() => {
  chapa.reset();
  devOutbox.length = 0;
});

async function setup({ keys = true, email = "almaz@example.com" as string | null } = {}) {
  const b = await makeBusiness("Pay shop");
  if (keys)
    await pay.saveChapaKeys({
      publicKey: PUBLIC,
      secretKey: SECRET,
      webhookSecret: WEBHOOK_SECRET,
    });
  else await pay.removeChapaKeys();
  const productId = await makeProduct(b.businessId, 10);
  const customerId = await credit.createCustomer(b.owner, {
    name: "Almaz Bekele",
    phone: "+251 911 223344",
    email,
    address: null,
  });
  const { id: loanId } = await credit.createCreditSale(b.owner, {
    customerId,
    productId,
    quantity: 2,
    amount: 20_000,
    dueDate: todayISO(),
    note: null,
  });
  return { b, loanId, customerId };
}

const status = async (p: Promise<unknown>) =>
  ((await p.catch((e: unknown) => e)) as AppError).status;

function signedHeaders(body: string, secret = WEBHOOK_SECRET) {
  return new Headers({
    "x-chapa-signature": hmacSha256Hex(secret, body),
    "content-type": "application/json",
  });
}

describe("Chapa settings", () => {
  it("stores the secret encrypted and only ever returns it masked", async () => {
    await setup();
    const [row] = await db.select().from(systemSettings).where(eq(systemSettings.key, "chapa"));
    // the public key is stored as-is; the secrets only encrypted
    expect(JSON.stringify(row.value)).not.toContain(SECRET);
    expect(JSON.stringify(row.value)).not.toContain(WEBHOOK_SECRET);
    const s = await pay.getChapaSettings();
    expect(s).toMatchObject({
      configured: true,
      testMode: true,
      hasWebhookSecret: true,
      publicKey: PUBLIC,
      secretKeyMasked: "CHASECK_TEST-…mnop",
    });
    // neither secret is ever returned to the client
    expect(JSON.stringify(s)).not.toContain(SECRET);
    expect(JSON.stringify(s)).not.toContain(WEBHOOK_SECRET);
    expect(s.webhookUrl).toMatch(/\/api\/webhooks\/chapa$/);
  });

  it("validates key formats and keeps the saved secret when left blank", async () => {
    await setup();
    expect(await status(pay.saveChapaKeys({ publicKey: "nope", secretKey: "" }))).toBe(400);
    expect(await status(pay.saveChapaKeys({ publicKey: PUBLIC, secretKey: "sk_live_123" }))).toBe(
      400,
    );
    expect(
      await status(pay.saveChapaKeys({ publicKey: "CHAPUBK-livekey12345", secretKey: SECRET })),
    ).toBe(400); // test/live mix
    await pay.saveChapaKeys({ publicKey: PUBLIC, secretKey: "" });
    expect((await pay.getChapaSettings()).configured).toBe(true);
    // businesses only see whether payments are available, never key material
    expect(await pay.chapaStatus()).toEqual({ configured: true, testMode: true });
  });
});

describe("payment links", () => {
  it("initialises a Chapa checkout for the amount owed", async () => {
    const { b, loanId } = await setup();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    expect(link.checkoutUrl).toMatch(/^https:\/\/checkout\.chapa\.co\//);
    expect(link.txRef).toMatch(/^bt\d+-[A-Za-z0-9_-]{12}$/);
    const init = chapa.requests.find((r) => r.url.endsWith("/initialize"));
    expect(init?.auth).toBe(`Bearer ${SECRET}`);
    expect(init?.body).toMatchObject({
      amount: "200.00",
      currency: "ETB",
      tx_ref: link.txRef,
      first_name: "Almaz",
      last_name: "Bekele",
      phone_number: "0911223344",
    });
    expect(String(init?.body?.return_url)).toMatch(new RegExp(`/pay/${link.txRef}$`));
    const [p] = await db.select().from(payments).where(eq(payments.id, link.id));
    expect(p).toMatchObject({ status: "pending", amount: 20_000, creditSaleId: loanId });
  });

  it("refuses without keys, for settled loans, or for more than is owed", async () => {
    const noKeys = await setup({ keys: false });
    expect(
      await status(pay.createPaymentLink(noKeys.b.owner, { creditSaleId: noKeys.loanId })),
    ).toBe(400);
    const { b, loanId } = await setup();
    expect(
      await status(pay.createPaymentLink(b.owner, { creditSaleId: loanId, amount: 20_001 })),
    ).toBe(400);
    await credit.recordPayment(b.owner, {
      creditSaleId: loanId,
      amount: 20_000,
      method: "cash",
      date: todayISO(),
    });
    expect(await status(pay.createPaymentLink(b.owner, { creditSaleId: loanId }))).toBe(400);
  });

  it("marks the payment failed when Chapa rejects the request", async () => {
    const { b, loanId } = await setup();
    chapa.failNextInit(400, "Invalid currency, currency is not supported");
    expect(await status(pay.createPaymentLink(b.owner, { creditSaleId: loanId }))).toBe(502);
    const list = await pay.listPayments(b.owner);
    expect(list[0]).toMatchObject({ status: "failed" });
    expect(list[0].error).toMatch(/Invalid currency/);
  });

  it("emails the link to the customer", async () => {
    const { b, loanId } = await setup();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    await pay.emailPaymentLink(b.owner, link.id);
    expect(devOutbox[0].to).toBe("almaz@example.com");
    expect(devOutbox[0].subject).toMatch(/^Payment request from Pay shop/);
    expect(devOutbox[0].text).toContain(link.checkoutUrl);

    const noEmail = await setup({ email: null });
    const l2 = await pay.createPaymentLink(noEmail.b.owner, { creditSaleId: noEmail.loanId });
    expect(await status(pay.emailPaymentLink(noEmail.b.owner, l2.id))).toBe(400);
  });

  it("normalises phone numbers to Chapa's 10-digit format", () => {
    expect(chapaPhone("+251 911 223344")).toBe("0911223344");
    expect(chapaPhone("0711223344")).toBe("0711223344");
    expect(chapaPhone("12345")).toBeUndefined();
  });
});

describe("confirming payments", () => {
  it("records a verified payment once, as revenue against the loan", async () => {
    const { b, loanId } = await setup();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });

    expect((await pay.confirmPayment(link.txRef, "return_page")).status).toBe("pending");
    chapa.pay(link.txRef);

    const r = await pay.confirmPayment(link.txRef, "callback");
    expect(r.status).toBe("success");
    expect(r.payment).toMatchObject({
      paymentMethod: "telebirr",
      chapaTxId: expect.stringMatching(/^ref-/),
    });

    // repeated confirmation (webhook retries, page refresh) does nothing more
    await pay.confirmPayment(link.txRef, "webhook");
    await pay.confirmPayment(link.txRef, "return_page");

    const cps = await db
      .select()
      .from(creditPayments)
      .where(eq(creditPayments.creditSaleId, loanId));
    expect(cps).toHaveLength(1);
    expect(cps[0]).toMatchObject({ amount: 20_000, method: "chapa", paymentId: link.id });
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, loanId));
    expect(loan).toMatchObject({ status: "paid", remainingBalance: 0 });
    const revs = await db.select().from(revenues).where(eq(revenues.creditSaleId, loanId));
    expect(revs).toHaveLength(1);
    expect(revs[0].paymentMethod).toBe("chapa");
  });

  it("doesn't double-record when webhook and return page race", async () => {
    const { b, loanId } = await setup();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId, amount: 5_000 });
    chapa.pay(link.txRef);
    await Promise.all([
      pay.confirmPayment(link.txRef, "webhook"),
      pay.confirmPayment(link.txRef, "return_page"),
      pay.confirmPayment(link.txRef, "callback"),
    ]);
    const cps = await db
      .select()
      .from(creditPayments)
      .where(eq(creditPayments.creditSaleId, loanId));
    expect(cps).toHaveLength(1);
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, loanId));
    expect(loan).toMatchObject({ status: "partial", remainingBalance: 15_000 });
  });

  it("marks failed payments and rejects amount mismatches", async () => {
    const { b, loanId } = await setup();
    const failed = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    chapa.pay(failed.txRef, "failed");
    expect((await pay.confirmPayment(failed.txRef, "callback")).status).toBe("failed");

    const tampered = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    chapa.pay(tampered.txRef, "success", "1.00");
    expect(await status(pay.confirmPayment(tampered.txRef, "callback"))).toBe(409);
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, loanId));
    expect(loan.remainingBalance).toBe(20_000);
    expect((await pay.listPayments(b.owner)).find((p) => p.id === tampered.id)?.needsReview).toBe(
      true,
    );
  });

  it("records only what's still owed if the customer also paid cash", async () => {
    const { b, loanId } = await setup();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    await credit.recordPayment(b.owner, {
      creditSaleId: loanId,
      amount: 15_000,
      method: "cash",
      date: todayISO(),
    });
    chapa.pay(link.txRef);
    await pay.confirmPayment(link.txRef, "webhook");
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, loanId));
    expect(loan).toMatchObject({ status: "paid", remainingBalance: 0 });
    expect((await pay.listPayments(b.owner)).find((p) => p.id === link.id)?.overpaidBy).toBe(
      15_000,
    );
  });
});

describe("webhook", () => {
  it("accepts a correctly signed webhook and settles via the verify API", async () => {
    const { b, loanId } = await setup();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    chapa.pay(link.txRef);
    const body = JSON.stringify({
      event: "charge.success",
      tx_ref: link.txRef,
      status: "success",
      amount: "200.00",
    });
    expect(await pay.handleWebhook(body, signedHeaders(body))).toEqual({ status: "success" });
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, loanId));
    expect(loan.status).toBe("paid");
  });

  it("rejects an invalid signature and leaves the loan unchanged (TC-06)", async () => {
    const { b, loanId } = await setup();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    chapa.pay(link.txRef);
    const body = JSON.stringify({ event: "charge.success", tx_ref: link.txRef, status: "success" });
    expect(await status(pay.handleWebhook(body, signedHeaders(body, "wrong-secret-123456")))).toBe(
      401,
    );
    expect(await status(pay.handleWebhook(body, new Headers()))).toBe(401);
    // a body altered after signing fails too
    const forged = body.replace("success", "success ");
    expect(await status(pay.handleWebhook(forged, signedHeaders(body)))).toBe(401);
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, loanId));
    expect(loan).toMatchObject({ status: "pending", remainingBalance: 20_000 });
    const [p] = await db.select().from(payments).where(eq(payments.id, link.id));
    expect(p.status).toBe("pending");
  });

  it("doesn't trust the webhook body: Chapa's verify API decides", async () => {
    const { b, loanId } = await setup();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    // signed "success" webhook, but Chapa says it's still unpaid
    const body = JSON.stringify({ event: "charge.success", tx_ref: link.txRef, status: "success" });
    expect(await pay.handleWebhook(body, signedHeaders(body))).toEqual({ status: "pending" });
    const [loan] = await db.select().from(creditSales).where(eq(creditSales.id, loanId));
    expect(loan.remainingBalance).toBe(20_000);
  });

  it("accepts the chapa-signature header form and ignores unknown references", async () => {
    const { b, loanId } = await setup();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    chapa.pay(link.txRef);
    const body = JSON.stringify({ tx_ref: link.txRef });
    const headers = new Headers({
      "chapa-signature": hmacSha256Hex(WEBHOOK_SECRET, WEBHOOK_SECRET),
    });
    expect(await pay.handleWebhook(body, headers)).toEqual({ status: "success" });
    expect(
      await pay.handleWebhook(JSON.stringify({ tx_ref: "someone-else" }), new Headers()),
    ).toEqual({
      status: "ignored",
    });
    expect(await status(pay.handleWebhook("not json", new Headers()))).toBe(400);
  });
});

describe("public payment page & owner actions", () => {
  it("shows minimal info and confirms on visit", async () => {
    const { b, loanId } = await setup();
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId });
    let pub = await pay.publicPaymentStatus(link.txRef);
    expect(pub).toEqual({
      status: "pending",
      amount: 20_000,
      currency: "ETB",
      checkoutUrl: link.checkoutUrl,
      businessName: expect.stringMatching(/^Pay shop/),
    });
    chapa.pay(link.txRef);
    pub = await pay.publicPaymentStatus(link.txRef);
    expect(pub.status).toBe("success");
    expect(await status(pay.publicPaymentStatus("../../etc/passwd"))).toBe(404);
    expect(await status(pay.publicPaymentStatus("bt1-AAAAAAAAAAAA"))).toBe(404);
  });

  it("cancels unpaid links, marks refunds, and stays tenant-scoped", async () => {
    const { b, loanId } = await setup();
    const other = await makeBusiness("Other");
    const link = await pay.createPaymentLink(b.owner, { creditSaleId: loanId, amount: 1_000 });
    expect(await status(pay.cancelPaymentLink(other.owner, link.id))).toBe(404);
    await pay.cancelPaymentLink(b.owner, link.id);
    expect((await pay.listPayments(b.owner))[0].status).toBe("failed");

    const paid = await pay.createPaymentLink(b.owner, { creditSaleId: loanId, amount: 1_000 });
    chapa.pay(paid.txRef);
    await pay.confirmPayment(paid.txRef, "owner");
    expect(await status(pay.cancelPaymentLink(b.owner, paid.id))).toBe(400);
    await pay.markRefunded(b.owner, paid.id);
    expect((await pay.listPayments(b.owner, loanId)).find((p) => p.id === paid.id)?.status).toBe(
      "refunded",
    );
    expect(await pay.listPayments(other.owner)).toHaveLength(0);
  });
});
