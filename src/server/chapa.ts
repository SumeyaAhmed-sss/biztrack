/**
 * Minimal Chapa client (https://developer.chapa.co).
 * - initialize: POST /v1/transaction/initialize → data.checkout_url
 * - verify:     GET  /v1/transaction/verify/{tx_ref} → data.status success|failed|pending
 * - cancel:     PUT  /v1/transaction/cancel/{tx_ref} → the checkout link expires
 * - webhooks:   x-chapa-signature = HMAC-SHA256(secret, payload) hex,
 *               chapa-signature   = HMAC-SHA256(secret, secret) hex
 */
import { AppError } from "./app-error";
import { hmacSha256Hex, safeEqualHex } from "./crypto";

export const CHAPA_API = "https://api.chapa.co/v1";

/** Swappable for tests (no network). */
export const chapaHttp = { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) };

export const SECRET_KEY_RE = /^CHASECK(_TEST)?-[A-Za-z0-9]{8,}$/;
export const PUBLIC_KEY_RE = /^CHAPUBK(_TEST)?-[A-Za-z0-9]{8,}$/;
export const isTestKey = (k: string) => k.includes("_TEST-");

export type InitializeParams = {
  txRef: string;
  amount: number; // cents
  currency: string;
  email?: string | null;
  firstName?: string;
  lastName?: string;
  phone?: string | null;
  callbackUrl: string;
  returnUrl: string;
  title: string;
  description: string;
};

type ChapaEnvelope<T> = { status?: string; message?: unknown; data?: T };

function messageOf(body: ChapaEnvelope<unknown> | null, fallback: string): string {
  const m = body?.message;
  if (typeof m === "string") return m;
  if (m && typeof m === "object") return Object.values(m).flat().join(" ");
  return fallback;
}

/** Chapa only accepts 10-digit local numbers (09… / 07…). */
export function chapaPhone(phone: string | null | undefined): string | undefined {
  if (!phone) return undefined;
  let d = phone.replace(/\D/g, "");
  if (d.startsWith("251") && d.length === 12) d = `0${d.slice(3)}`;
  return /^0[79]\d{8}$/.test(d) ? d : undefined;
}

/** Chapa limits customization text; keep it short and plain. */
const clip = (s: string, n: number) => s.replace(/[^\p{L}\p{N} .,'-]/gu, "").slice(0, n);

async function call<T>(secretKey: string, path: string, init: RequestInit = {}) {
  let res: Response;
  try {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${secretKey}`);
    headers.set("Content-Type", "application/json");
    res = await chapaHttp.fetch(`${CHAPA_API}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("Couldn't reach Chapa. Check your internet connection and try again.", 502);
  }
  let body: ChapaEnvelope<T> | null = null;
  try {
    body = (await res.json()) as ChapaEnvelope<T>;
  } catch {
    body = null;
  }
  return { ok: res.ok && body?.status === "success", status: res.status, body };
}

export async function initializeTransaction(secretKey: string, p: InitializeParams) {
  const { ok, status, body } = await call<{ checkout_url?: string }>(
    secretKey,
    "/transaction/initialize",
    {
      method: "POST",
      body: JSON.stringify({
        amount: (p.amount / 100).toFixed(2),
        currency: p.currency,
        tx_ref: p.txRef,
        email: p.email || undefined,
        first_name: p.firstName || undefined,
        last_name: p.lastName || undefined,
        phone_number: chapaPhone(p.phone),
        callback_url: p.callbackUrl,
        return_url: p.returnUrl,
        customization: { title: clip(p.title, 16), description: clip(p.description, 50) },
      }),
    },
  );
  const checkoutUrl = body?.data?.checkout_url;
  if (!ok || !checkoutUrl) {
    const msg = messageOf(body, `Chapa returned an error (${status}).`);
    throw new AppError(
      status === 401 ? "Chapa rejected your secret key. Check it in Settings." : `Chapa: ${msg}`,
      502,
    );
  }
  return { checkoutUrl, raw: body };
}

export type VerifyResult = {
  status: "success" | "failed" | "pending";
  amount: number | null; // cents
  currency: string | null;
  reference: string | null;
  method: string | null;
  raw: unknown;
};

/** Ask Chapa for the authoritative status of a transaction. */
export async function verifyTransaction(secretKey: string, txRef: string): Promise<VerifyResult> {
  const { status, body } = await call<{
    status?: string;
    amount?: number | string;
    currency?: string;
    reference?: string;
    method?: string;
  }>(secretKey, `/transaction/verify/${encodeURIComponent(txRef)}`);
  // 404 / null status = not paid yet
  if (status === 404 || !body?.data) {
    if (status === 401) throw new AppError("Chapa rejected your secret key.", 502);
    return {
      status: "pending",
      amount: null,
      currency: null,
      reference: null,
      method: null,
      raw: body,
    };
  }
  const d = body.data;
  const s = String(d.status ?? "").toLowerCase();
  const amount = d.amount == null ? null : Math.round(Number(d.amount) * 100);
  return {
    status:
      s === "success" ? "success" : s === "failed" || s === "cancelled" ? "failed" : "pending",
    amount: Number.isFinite(amount) ? amount : null,
    currency: d.currency ?? null,
    reference: d.reference ?? null,
    method: d.method ?? null,
    raw: body,
  };
}

/** Expire an unpaid checkout link. False when Chapa refused (e.g. it was just paid). */
export async function cancelTransaction(secretKey: string, txRef: string): Promise<boolean> {
  const { ok } = await call(secretKey, `/transaction/cancel/${encodeURIComponent(txRef)}`, {
    method: "PUT",
  });
  return ok;
}

/**
 * Check a webhook's signature against the business's webhook secret.
 * Accepts x-chapa-signature over the raw body (or its re-serialised JSON, as
 * in Chapa's own sample) or the chapa-signature header.
 */
export function verifyWebhookSignature(
  rawBody: string,
  headers: Headers,
  webhookSecret: string,
): boolean {
  const x = headers.get("x-chapa-signature");
  const c = headers.get("chapa-signature");
  if (x) {
    if (safeEqualHex(x, hmacSha256Hex(webhookSecret, rawBody))) return true;
    try {
      const reserialised = JSON.stringify(JSON.parse(rawBody));
      if (safeEqualHex(x, hmacSha256Hex(webhookSecret, reserialised))) return true;
    } catch {
      return false;
    }
  }
  if (c && safeEqualHex(c, hmacSha256Hex(webhookSecret, webhookSecret))) return true;
  return false;
}
