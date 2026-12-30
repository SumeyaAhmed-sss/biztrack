import { randomBytes } from "node:crypto";

import { subDays } from "date-fns";
import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";

import { db } from "#/db";
import { businesses, creditSales, customers, payments, products, sales, user } from "#/db/schema";
import { todayISO } from "#/domain/dates";
import { formatMoney } from "#/domain/money";
import { env } from "#/env";

import { AppError } from "../app-error";
import {
  PUBLIC_KEY_RE,
  SECRET_KEY_RE,
  cancelTransaction,
  initializeTransaction,
  isTestKey,
  verifyTransaction,
  verifyWebhookSignature,
} from "../chapa";
import { decryptSecret, encryptSecret, maskKey } from "../crypto";
import { logError } from "../error-log";
import { sendMail } from "../mailer";
import { type Actor, notFound, requireOwner } from "./actor";
import { lockLoan, recordPayment, reverseOnlinePayment } from "./credit";
import { markSalePaid, voidSale } from "./sales";
import { getSetting, setSetting } from "./settings";

const appUrl = () => env().BETTER_AUTH_URL.replace(/\/$/, "");
export const webhookUrl = () => `${appUrl()}/api/webhooks/chapa`;
export const payPageUrl = (txRef: string) => `${appUrl()}/pay/${txRef}`;

// ---------------------------------------------------------------- settings (admin)

/** One Chapa merchant account for the whole platform, managed by the admin. */
export async function getChapaSettings() {
  const c = await getSetting("chapa");
  const secret = c.secretKeyEnc ? decryptSecret(c.secretKeyEnc) : null;
  return {
    publicKey: c.publicKey,
    secretKeyMasked: secret ? maskKey(secret) : null,
    testMode: secret ? isTestKey(secret) : null,
    hasWebhookSecret: Boolean(c.webhookSecretEnc),
    webhookUrl: webhookUrl(),
    configured: Boolean(secret),
  };
}

/** What a business may know: are online payments available, and in test mode? */
export async function chapaStatus() {
  const { configured, testMode } = await getChapaSettings();
  return { configured, testMode };
}

export type ChapaKeysInput = {
  publicKey: string;
  /** blank = keep the saved one */
  secretKey?: string;
  webhookSecret?: string;
};

export async function saveChapaKeys(input: ChapaKeysInput) {
  const publicKey = input.publicKey.trim();
  const secretKey = input.secretKey?.trim();
  const webhookSecret = input.webhookSecret?.trim();
  if (publicKey && !PUBLIC_KEY_RE.test(publicKey))
    throw new AppError("The public key should start with CHAPUBK- or CHAPUBK_TEST-.");
  if (secretKey && !SECRET_KEY_RE.test(secretKey))
    throw new AppError("The secret key should start with CHASECK- or CHASECK_TEST-.");
  if (secretKey && publicKey && isTestKey(secretKey) !== isTestKey(publicKey))
    throw new AppError("Use both test keys or both live keys, not a mix.");
  if (webhookSecret !== undefined && webhookSecret !== "" && webhookSecret.length < 16)
    throw new AppError("Use a webhook secret of at least 16 random characters.");

  const current = await getSetting("chapa");
  await setSetting("chapa", {
    publicKey,
    secretKeyEnc: secretKey ? encryptSecret(secretKey) : current.secretKeyEnc,
    webhookSecretEnc: webhookSecret ? encryptSecret(webhookSecret) : current.webhookSecretEnc,
  });
}

export async function removeChapaKeys() {
  await setSetting("chapa", { publicKey: "", secretKeyEnc: "", webhookSecretEnc: "" });
}

export async function chapaSecretKey(): Promise<string> {
  const c = await getSetting("chapa");
  if (!c.secretKeyEnc)
    throw new AppError(
      "Online payments aren't set up yet. Ask the BizTrack admin to add the Chapa keys.",
    );
  return decryptSecret(c.secretKeyEnc);
}

// ---------------------------------------------------------------- payment links

/** Unique, unguessable reference (Chapa requires tx_ref to be unique). */
const newTxRef = (businessId: number) => `bt${businessId}-${randomBytes(9).toString("base64url")}`;

export async function createPaymentLink(
  actor: Actor,
  input: { creditSaleId: number; amount?: number },
) {
  requireOwner(actor);
  const secretKey = await chapaSecretKey();
  const [loan] = await db
    .select({
      id: creditSales.id,
      remainingBalance: creditSales.remainingBalance,
      status: creditSales.status,
      quantity: creditSales.quantity,
      productName: products.name,
      customerName: customers.name,
      customerEmail: customers.email,
      customerPhone: customers.phone,
      businessName: businesses.name,
      currency: businesses.currency,
    })
    .from(creditSales)
    .innerJoin(customers, eq(customers.id, creditSales.customerId))
    .innerJoin(products, eq(products.id, creditSales.productId))
    .innerJoin(businesses, eq(businesses.id, creditSales.businessId))
    .where(
      and(eq(creditSales.id, input.creditSaleId), eq(creditSales.businessId, actor.businessId)),
    );
  if (!loan) notFound("Credit sale");
  if (loan.status === "paid" || loan.status === "deleted" || loan.remainingBalance <= 0)
    throw new AppError("This loan has nothing left to pay.");
  const amount = input.amount ?? loan.remainingBalance;
  if (amount <= 0 || amount > loan.remainingBalance)
    throw new AppError("The amount must be more than zero and no more than what's owed.");

  const txRef = newTxRef(actor.businessId);
  const [p] = await db
    .insert(payments)
    .values({
      businessId: actor.businessId,
      txRef,
      creditSaleId: loan.id,
      amount,
      currency: loan.currency,
      status: "pending",
    })
    .returning({ id: payments.id });

  const [first, ...rest] = loan.customerName.trim().split(/\s+/);
  try {
    const { checkoutUrl, raw } = await initializeTransaction(secretKey, {
      txRef,
      amount,
      currency: loan.currency,
      email: loan.customerEmail,
      firstName: first,
      lastName: rest.join(" ") || undefined,
      phone: loan.customerPhone,
      callbackUrl: `${webhookUrl()}?trx_ref=${txRef}`,
      returnUrl: payPageUrl(txRef),
      title: loan.businessName,
      description: `${loan.quantity} x ${loan.productName}`,
    });
    await db.update(payments).set({ checkoutUrl, rawResponse: raw }).where(eq(payments.id, p.id));
    return {
      id: p.id,
      txRef,
      checkoutUrl,
      amount,
      customerName: loan.customerName,
      customerEmail: loan.customerEmail,
    };
  } catch (err) {
    await db
      .update(payments)
      .set({
        status: "failed",
        rawResponse: { error: err instanceof Error ? err.message : String(err) },
      })
      .where(eq(payments.id, p.id));
    throw err;
  }
}

/**
 * Chapa checkout link for a pending cashier sale (telebirr / e-birr).
 * Callable by owner or cashier — the amount always comes from the sale.
 */
export async function createSalePaymentLink(actor: Actor, saleId: number) {
  const secretKey = await chapaSecretKey();
  const [sale] = await db
    .select({
      id: sales.id,
      total: sales.total,
      status: sales.status,
      phone: sales.customerPhone,
      businessName: businesses.name,
      currency: businesses.currency,
    })
    .from(sales)
    .innerJoin(businesses, eq(businesses.id, sales.businessId))
    .where(and(eq(sales.id, saleId), eq(sales.businessId, actor.businessId)));
  if (!sale) notFound("Sale");
  if (sale.status !== "pending") throw new AppError("This sale isn't waiting for payment.");

  const txRef = newTxRef(actor.businessId);
  const [p] = await db
    .insert(payments)
    .values({
      businessId: actor.businessId,
      txRef,
      saleId: sale.id,
      amount: sale.total,
      currency: sale.currency,
      status: "pending",
    })
    .returning({ id: payments.id });
  try {
    const { checkoutUrl, raw } = await initializeTransaction(secretKey, {
      txRef,
      amount: sale.total,
      currency: sale.currency,
      firstName: "Customer",
      phone: sale.phone,
      callbackUrl: `${webhookUrl()}?trx_ref=${txRef}`,
      returnUrl: payPageUrl(txRef),
      title: sale.businessName,
      description: `Sale ${sale.id}`,
    });
    await db.update(payments).set({ checkoutUrl, rawResponse: raw }).where(eq(payments.id, p.id));
    return { id: p.id, txRef, checkoutUrl, amount: sale.total, currency: sale.currency };
  } catch (err) {
    await db
      .update(payments)
      .set({
        status: "failed",
        rawResponse: { error: err instanceof Error ? err.message : String(err) },
      })
      .where(eq(payments.id, p.id));
    throw err;
  }
}

async function getOwnPayment(businessId: number, id: number) {
  const [p] = await db
    .select()
    .from(payments)
    .where(and(eq(payments.id, id), eq(payments.businessId, businessId)));
  return p ?? notFound("Payment");
}

export async function emailPaymentLink(actor: Actor, id: number, to?: string) {
  requireOwner(actor);
  const p = await getOwnPayment(actor.businessId, id);
  if (p.status !== "pending" || !p.checkoutUrl)
    throw new AppError("Only pending payment links can be sent.");
  const [row] = await db
    .select({
      customerName: customers.name,
      customerEmail: customers.email,
      businessName: businesses.name,
    })
    .from(creditSales)
    .innerJoin(customers, eq(customers.id, creditSales.customerId))
    .innerJoin(businesses, eq(businesses.id, creditSales.businessId))
    .where(eq(creditSales.id, p.creditSaleId ?? -1));
  const email = (to ?? row?.customerEmail ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new AppError("Add an email address for this customer first.");
  await sendMail({
    to: email,
    subject: `Payment request from ${row?.businessName ?? "BizTrack"}`,
    text: `Hello ${row?.customerName ?? ""},\n\n${row?.businessName} has sent you a payment request of ${formatMoney(p.amount, p.currency)}.\n\nPay securely with telebirr, CBE Birr, card or bank transfer through Chapa:\n${p.checkoutUrl}\n\nThank you.`,
  });
  return { email };
}

/**
 * Expire closed links at Chapa too, so customers can't pay them any more. Best effort:
 * if Chapa refuses, a late payment is still recorded and flagged to be refunded.
 */
export async function expireLinks(txRefs: string[]) {
  if (txRefs.length === 0) return;
  try {
    const secretKey = await chapaSecretKey();
    for (const txRef of txRefs)
      if (!(await cancelTransaction(secretKey, txRef)))
        await logError("chapa.cancel", new Error("Chapa didn't cancel a link"), { txRef }, "warn");
  } catch (err) {
    await logError("chapa.cancel", err, { txRefs }, "warn");
  }
}

/**
 * Ask Chapa about a link that is about to be closed. "unchecked": Chapa couldn't be
 * reached or reported another amount. The link may still be closed: a late payment is
 * recorded and flagged to be refunded, and a mismatch stays marked for review.
 */
export async function checkBeforeClosing(txRef: string): Promise<"paid" | "unpaid" | "unchecked"> {
  try {
    const r = await confirmPayment(txRef, "owner");
    return r.status === "success" ? "paid" : "unpaid";
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    await logError("chapa.verify", err, { txRef }, "warn");
    return "unchecked";
  }
}

/** Owner cancels an unpaid link (e.g. customer paid cash instead). */
export async function cancelPaymentLink(actor: Actor, id: number) {
  requireOwner(actor);
  const p = await getOwnPayment(actor.businessId, id);
  if (p.status !== "pending") throw new AppError("Only pending links can be cancelled.");
  // Make sure it wasn't paid in the meantime.
  const alreadyPaid = () => new AppError("This link was already paid — it's been recorded.");
  const check = await checkBeforeClosing(p.txRef);
  if (check === "paid") throw alreadyPaid();
  // The webhook can still record a payment after that check: never overwrite it.
  await db
    .update(payments)
    .set({ status: "failed" })
    .where(and(eq(payments.id, p.id), eq(payments.status, "pending")));
  const now = await getOwnPayment(actor.businessId, id);
  if (now.status !== "failed") throw alreadyPaid();
  await expireLinks([p.txRef]);
  return { unchecked: check === "unchecked" };
}

/** Owner asks Chapa for the latest status of one of their payments. */
export async function checkPayment(actor: Actor, id: number) {
  requireOwner(actor);
  const p = await getOwnPayment(actor.businessId, id);
  const r = await confirmPayment(p.txRef, "owner");
  return { status: r.status };
}

/**
 * Refunds happen in the Chapa dashboard; this records them here. A refunded shop
 * sale is voided, and a refunded loan payment is owed again. `extraOnly`: just the
 * part paid beyond what was owed went back, so the loan payment stays.
 */
export async function markRefunded(
  actor: Actor,
  id: number,
  opts: { returnStock?: boolean; extraOnly?: boolean } = {},
) {
  requireOwner(actor);
  const p = await getOwnPayment(actor.businessId, id);
  if (p.status !== "success")
    throw new AppError("Only successful payments can be marked refunded.");
  if (opts.extraOnly) return markExtraRefunded(p.id);
  const info = (p.rawResponse ?? {}) as { saleNotPending?: boolean };
  // Paid after the sale was cancelled or settled in cash: nothing was recorded for it.
  if (p.saleId && !info.saleNotPending) {
    await voidSale(actor, p.saleId, {
      reason: "Online payment refunded",
      returnStock: opts.returnStock ?? true,
    });
    return p;
  }
  await db.transaction(async (tx) => {
    if (p.creditSaleId) await reverseOnlinePayment(tx, actor, p.creditSaleId, p.id);
    await tx.update(payments).set({ status: "refunded" }).where(eq(payments.id, p.id));
  });
  return p;
}

/** Only the overpaid part was sent back: what was applied to the loan stays paid. */
async function markExtraRefunded(id: number) {
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(payments).where(eq(payments.id, id)).for("update");
    const { overpaidBy, ...info } = (p.rawResponse ?? {}) as { overpaidBy?: number };
    if (p.status !== "success" || !overpaidBy || overpaidBy >= p.amount)
      throw new AppError("This payment has no extra amount to refund.");
    await tx
      .update(payments)
      .set({ rawResponse: { ...info, extraRefunded: overpaidBy } })
      .where(eq(payments.id, p.id));
    return { ...p, amount: overpaidBy };
  });
}

// ---------------------------------------------------------------- confirmation

export type ConfirmSource = "webhook" | "callback" | "return_page" | "owner" | "job";

/**
 * Settle a payment from Chapa's own verify API (never from request data).
 * Idempotent: a payment that's already successful is returned unchanged.
 */
export async function confirmPayment(txRef: string, source: ConfirmSource) {
  const [p] = await db.select().from(payments).where(eq(payments.txRef, txRef));
  if (!p) throw new AppError("Unknown payment reference.", 404);
  if (p.status === "success" || p.status === "refunded") return { status: p.status, payment: p };

  const secretKey = await chapaSecretKey();
  const v = await verifyTransaction(secretKey, txRef);
  if (v.status === "pending") return { status: "pending" as const, payment: p };

  if (v.status === "failed") {
    // a cancelled link is already "failed"; keep the first verdict
    if (p.status === "pending")
      await db
        .update(payments)
        .set({ status: "failed", rawResponse: v.raw as object })
        .where(and(eq(payments.id, p.id), eq(payments.status, "pending")));
    return { status: "failed" as const, payment: p };
  }

  // success — the amount and currency must match what we asked for
  if (v.amount !== p.amount || (v.currency && v.currency !== p.currency)) {
    await db
      .update(payments)
      .set({ rawResponse: { mismatch: true, verify: v.raw, source } })
      .where(eq(payments.id, p.id));
    throw new AppError("Payment amount from Chapa doesn't match — needs manual review.", 409);
  }

  const owner = p.creditSaleId ? await businessOwner(p.businessId) : null;

  // Claim the payment and settle the sale or loan together: if settling fails,
  // the payment stays unclaimed and Chapa's next webhook (or a check) retries it.
  let closedLinks: string[] = [];
  const result = await db.transaction(async (tx) => {
    // Same lock order as cancelling a sale: the sale or loan first, then its payment.
    const loan = p.creditSaleId ? await lockLoan(tx, p.creditSaleId) : null;
    if (p.saleId)
      await tx.select({ id: sales.id }).from(sales).where(eq(sales.id, p.saleId)).for("update");

    // Only one of several concurrent confirmations gets past this.
    const claimed = await tx
      .update(payments)
      .set({
        status: "success",
        chapaTxId: v.reference,
        paymentMethod: v.method,
        rawResponse: { verify: v.raw, source },
      })
      .where(and(eq(payments.id, p.id), inArray(payments.status, ["pending", "failed"])))
      .returning({ id: payments.id });
    if (claimed.length === 0) {
      const [now] = await tx.select().from(payments).where(eq(payments.id, p.id));
      return { status: now.status, payment: now };
    }

    let problem: Record<string, unknown> | null = null;
    if (p.saleId) {
      // false: the sale was cancelled or switched to cash before the customer paid
      if (!(await markSalePaid(tx, p.saleId)))
        problem = {
          saleNotPending: true,
          note: "Sale was already cancelled or paid in cash — refund this payment in Chapa.",
        };
    } else if (p.creditSaleId && owner) {
      // If the customer also paid cash meanwhile, record only what's still owed.
      const owed = loan && loan.status !== "deleted" ? loan.remainingBalance : 0;
      const apply = Math.min(p.amount, owed);
      if (apply > 0)
        ({ closedLinks } = await recordPayment(
          { id: owner.id, role: "owner", businessId: p.businessId },
          { creditSaleId: p.creditSaleId, amount: apply, method: "chapa", date: todayISO() },
          { paymentId: p.id, tx },
        ));
      if (apply < p.amount)
        problem = {
          overpaidBy: p.amount - apply,
          note: "Customer paid more than was owed — refund the difference in Chapa.",
        };
    }
    if (problem)
      await tx
        .update(payments)
        .set({ rawResponse: { verify: v.raw, source, ...problem } })
        .where(eq(payments.id, p.id));
    const [done] = await tx.select().from(payments).where(eq(payments.id, p.id));
    return { status: "success" as const, payment: done };
  });
  await expireLinks(closedLinks);
  return result;
}

async function businessOwner(businessId: number) {
  const [o] = await db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.businessId, businessId), eq(user.role, "owner")))
    .limit(1);
  if (!o) throw new AppError("Business has no owner.", 500);
  return o;
}

/**
 * Chapa webhook: the body is only used to find the payment; the signature is
 * checked with that business's secret, then Chapa's verify API decides.
 */
export async function handleWebhook(rawBody: string, headers: Headers) {
  let txRef: string | undefined;
  try {
    const body = JSON.parse(rawBody) as { tx_ref?: unknown; trx_ref?: unknown };
    txRef = typeof body.tx_ref === "string" ? body.tx_ref : (body.trx_ref as string | undefined);
  } catch {
    throw new AppError("Invalid JSON.", 400);
  }
  if (!txRef) throw new AppError("Missing tx_ref.", 400);

  const [p] = await db
    .select({ businessId: payments.businessId })
    .from(payments)
    .where(eq(payments.txRef, txRef));
  // Unknown reference: acknowledge so Chapa stops retrying (could be another app's tx).
  if (!p) return { status: "ignored" as const };

  const { webhookSecretEnc } = await getSetting("chapa");
  if (!webhookSecretEnc) throw new AppError("Webhook secret not configured.", 401);
  if (!verifyWebhookSignature(rawBody, headers, decryptSecret(webhookSecretEnc)))
    throw new AppError("Invalid signature.", 401);

  const r = await confirmPayment(txRef, "webhook");
  return { status: r.status };
}

// ---------------------------------------------------------------- listing

export async function listPayments(actor: Actor, creditSaleId?: number) {
  requireOwner(actor);
  const rows = await db
    .select({
      id: payments.id,
      txRef: payments.txRef,
      amount: payments.amount,
      currency: payments.currency,
      status: payments.status,
      paymentMethod: payments.paymentMethod,
      chapaTxId: payments.chapaTxId,
      checkoutUrl: payments.checkoutUrl,
      creditSaleId: payments.creditSaleId,
      saleId: payments.saleId,
      customerId: customers.id,
      customerName: customers.name,
      raw: payments.rawResponse,
      createdAt: payments.createdAt,
      updatedAt: payments.updatedAt,
    })
    .from(payments)
    .leftJoin(creditSales, eq(creditSales.id, payments.creditSaleId))
    .leftJoin(customers, eq(customers.id, creditSales.customerId))
    .where(
      and(
        eq(payments.businessId, actor.businessId),
        creditSaleId ? eq(payments.creditSaleId, creditSaleId) : undefined,
      ),
    )
    .orderBy(desc(payments.createdAt), desc(payments.id))
    .limit(200);
  return rows.map(({ raw, ...r }) => {
    const info = (raw ?? {}) as {
      overpaidBy?: number;
      extraRefunded?: number;
      mismatch?: boolean;
      saleNotPending?: boolean;
      error?: string;
    };
    return {
      ...r,
      /** Still to be sent back to the customer. */
      overpaidBy: r.status === "success" ? (info.overpaidBy ?? null) : null,
      extraRefunded: info.extraRefunded ?? null,
      needsReview: Boolean(info.mismatch),
      refundSale: Boolean(info.saleNotPending),
      error: r.status === "failed" ? (info.error ?? null) : null,
    };
  });
}

/** Public payment page data: only what the customer needs to see. */
export async function publicPaymentStatus(txRef: string) {
  if (!/^bt\d+-[A-Za-z0-9_-]{12}$/.test(txRef)) throw new AppError("Payment not found.", 404);
  const r = await confirmPayment(txRef, "return_page").catch((err: unknown) => {
    if (err instanceof AppError && err.status === 404) throw err;
    return null; // Chapa unreachable etc. → show stored status
  });
  const [row] = await db
    .select({
      status: payments.status,
      amount: payments.amount,
      currency: payments.currency,
      checkoutUrl: payments.checkoutUrl,
      businessName: businesses.name,
    })
    .from(payments)
    .innerJoin(businesses, eq(businesses.id, payments.businessId))
    .where(eq(payments.txRef, txRef));
  if (!row) throw new AppError("Payment not found.", 404);
  return { ...row, status: r?.status ?? row.status };
}

/** Stop asking about links older than this. */
const RECHECK_DAYS = 30;
const RECHECK_LIMIT = 200;

/**
 * Daily safety net for lost webhooks: ask Chapa about links that still look
 * unpaid. Stops early when Chapa itself is failing (down, or a rejected key).
 */
export async function recheckPendingPayments(now = new Date()) {
  const result = { checked: 0, settled: 0, failed: [] as { businessId: number; error: string }[] };
  if (!(await getChapaSettings()).configured) return result;
  const open = await db
    .select({ txRef: payments.txRef, businessId: payments.businessId })
    .from(payments)
    .where(
      and(
        eq(payments.status, "pending"),
        isNotNull(payments.checkoutUrl),
        gte(payments.createdAt, subDays(now, RECHECK_DAYS)),
      ),
    )
    .orderBy(desc(payments.id))
    .limit(RECHECK_LIMIT);
  let failuresInARow = 0;
  for (const p of open) {
    if (failuresInARow >= 3) break;
    try {
      const r = await confirmPayment(p.txRef, "job");
      failuresInARow = 0;
      result.checked += 1;
      if (r.status === "success") result.settled += 1;
    } catch (err) {
      // wrong amount: already flagged for review on the Online payments page
      if (err instanceof AppError && err.status === 409) continue;
      failuresInARow += 1;
      result.failed.push({
        businessId: p.businessId,
        error: `payment ${p.txRef}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }
  return result;
}
