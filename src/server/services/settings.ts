import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db";
import { systemSettings } from "#/db/schema";

/** Typed, validated system-wide settings stored as JSON rows in system_settings. */
const SCHEMAS = {
  smtp: z.object({
    host: z.string().trim().max(255),
    port: z.number().int().min(1).max(65535),
    user: z.string().trim().max(255),
    /** AES-GCM encrypted (see crypto.ts); empty = none */
    passEnc: z.string(),
    from: z.string().trim().max(255),
  }),
  backup: z.object({
    schedule: z.enum(["daily", "weekly", "monthly"]),
    retentionDays: z.number().int().min(7).max(365),
  }),
  /** Platform-wide Chapa merchant account used by every business. */
  chapa: z.object({
    publicKey: z.string(),
    /** AES-GCM encrypted; empty = not set */
    secretKeyEnc: z.string(),
    webhookSecretEnc: z.string(),
  }),
  /** Platform-wide textbee.dev SMS gateway. */
  sms: z.object({
    /** AES-GCM encrypted; empty = not set (SMS are only logged) */
    apiKeyEnc: z.string(),
    deviceId: z.string(),
  }),
  notifications: z.object({
    /** Global switch for alert emails (owners can still opt out individually). */
    emailAlertsEnabled: z.boolean(),
    /** Email alerts setting given to newly registered businesses. */
    emailAlertsDefault: z.boolean(),
  }),
} as const;

export type SettingKey = keyof typeof SCHEMAS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SCHEMAS)[K]>;

export const SETTING_DEFAULTS: { [K in SettingKey]: SettingValue<K> } = {
  smtp: { host: "", port: 587, user: "", passEnc: "", from: "" },
  backup: { schedule: "daily", retentionDays: 30 }, // NFR-30/31: daily at 02:00, keep 30 days
  chapa: { publicKey: "", secretKeyEnc: "", webhookSecretEnc: "" },
  sms: { apiKeyEnc: "", deviceId: "" },
  notifications: { emailAlertsEnabled: true, emailAlertsDefault: true },
};

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const [row] = await db.select().from(systemSettings).where(eq(systemSettings.key, key));
  const parsed = SCHEMAS[key].safeParse(row?.value);
  return (parsed.success ? parsed.data : SETTING_DEFAULTS[key]) as SettingValue<K>;
}

export async function setSetting<K extends SettingKey>(key: K, value: SettingValue<K>) {
  const v = SCHEMAS[key].parse(value);
  await db
    .insert(systemSettings)
    .values({ key, value: v })
    .onConflictDoUpdate({ target: systemSettings.key, set: { value: v } });
}
