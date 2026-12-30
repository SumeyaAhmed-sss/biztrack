/**
 * Minimal textbee.dev client (https://textbee.dev/docs/sending-sms).
 * textbee turns an Android phone into an SMS gateway: messages go out from
 * the shop's own SIM.
 *   POST /api/v1/gateway/send-sms  (x-api-key)  { recipients[], message, deviceId? }
 *   → 200 { data: { success, smsBatchId, ... } }  (accepted, not yet delivered)
 */
import { AppError } from "./app-error";

export const TEXTBEE_API = "https://api.textbee.dev/api/v1";

/** Swappable for tests (no network). */
export const textbeeHttp = { fetch: (...args: Parameters<typeof fetch>) => fetch(...args) };

/** Without textbee keys (dev/demo) SMS are kept here (last 50) and logged. */
export const smsOutbox: { to: string; message: string; at: Date }[] = [];

/** Ethiopian mobile number → E.164 (+2519… / +2517…), or null if invalid. */
export function smsPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let d = phone.replace(/\D/g, "");
  if (d.startsWith("251")) d = d.slice(3);
  else if (d.startsWith("0")) d = d.slice(1);
  return /^[79]\d{8}$/.test(d) ? `+251${d}` : null;
}

export type SmsCredentials = { apiKey: string; deviceId?: string | null };

/** Send one SMS. Without credentials it is only logged (demo mode). */
export async function sendSms(
  creds: SmsCredentials | null,
  to: string,
  message: string,
): Promise<{ batchId: string | null; simulated: boolean }> {
  const phone = smsPhone(to);
  if (!phone) throw new AppError("Enter a valid Ethiopian mobile number, e.g. 0911 223344.");

  if (!creds) {
    console.info(`[sms] (not configured) to ${phone}: ${message}`);
    smsOutbox.unshift({ to: phone, message, at: new Date() });
    smsOutbox.length = Math.min(smsOutbox.length, 50);
    return { batchId: null, simulated: true };
  }

  let res: Response;
  try {
    res = await textbeeHttp.fetch(`${TEXTBEE_API}/gateway/send-sms`, {
      method: "POST",
      headers: { "x-api-key": creds.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        recipients: [phone],
        message,
        ...(creds.deviceId ? { deviceId: creds.deviceId } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("Couldn't reach textbee. Check your internet connection.", 502);
  }
  const text = await res.text();
  let body: {
    data?: { success?: boolean; smsBatchId?: string };
    error?: string;
    message?: string;
  } = {};
  try {
    body = JSON.parse(text) as typeof body;
  } catch {
    body = { error: text.slice(0, 200) };
  }
  if (!res.ok || body.data?.success === false) {
    const reason = body.error ?? body.message ?? `error ${res.status}`;
    if (res.status === 401)
      throw new AppError("textbee rejected the API key. Check Settings.", 502);
    if (res.status === 429) throw new AppError(`textbee limit reached: ${reason}`, 502);
    throw new AppError(`SMS not sent: ${reason}`, 502);
  }
  return { batchId: body.data?.smsBatchId ?? null, simulated: false };
}
