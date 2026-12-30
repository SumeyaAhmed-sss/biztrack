import { AppError } from "../app-error";
import { decryptSecret, encryptSecret, maskKey } from "../crypto";
import { type SmsCredentials, sendSms } from "../textbee";
import { getSetting, setSetting } from "./settings";

/**
 * One textbee.dev account (one Android phone) for the whole platform,
 * managed by the admin. null = not set up: SMS are only logged.
 */
export async function smsCredentials(): Promise<SmsCredentials | null> {
  const s = await getSetting("sms");
  if (!s.apiKeyEnc) return null;
  return { apiKey: decryptSecret(s.apiKeyEnc), deviceId: s.deviceId || null };
}

export async function getSmsSettings() {
  const creds = await smsCredentials();
  return {
    configured: Boolean(creds),
    apiKeyMasked: creds ? maskKey(creds.apiKey) : null,
    deviceId: creds?.deviceId ?? "",
  };
}

export async function saveSmsSettings(input: { apiKey?: string; deviceId?: string }) {
  const apiKey = input.apiKey?.trim();
  const deviceId = input.deviceId?.trim() ?? "";
  if (apiKey !== undefined && apiKey !== "" && apiKey.length < 16)
    throw new AppError("That doesn't look like a textbee API key.");
  if (deviceId && !/^[A-Za-z0-9]{8,64}$/.test(deviceId))
    throw new AppError("The device ID should only contain letters and numbers.");
  const current = await getSetting("sms");
  if (!apiKey && !current.apiKeyEnc) throw new AppError("Enter the textbee API key.");
  await setSetting("sms", {
    apiKeyEnc: apiKey ? encryptSecret(apiKey) : current.apiKeyEnc,
    deviceId,
  });
}

export async function removeSmsSettings() {
  await setSetting("sms", { apiKeyEnc: "", deviceId: "" });
}

export async function sendTestSms(to: string) {
  const creds = await smsCredentials();
  if (!creds) throw new AppError("Save the textbee API key first.");
  await sendSms(creds, to, "BizTrack test message: SMS is working.");
}
