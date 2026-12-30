import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";

import { isISODate } from "#/domain/dates";
import { auth } from "#/lib/auth";

import { AppError } from "./app-error";
import { logActivity } from "./activity";
import { encryptSecret } from "./crypto";
import { resetMailer, sendTestMail } from "./mailer";
import { adminMiddleware } from "./middleware";
import * as admin from "./services/admin";
import { createBackup, listBackups, restoreBackup } from "./services/backup";
import { getChapaSettings, removeChapaKeys, saveChapaKeys } from "./services/payments";
import { getSetting, setSetting } from "./services/settings";
import { getSmsSettings, removeSmsSettings, saveSmsSettings, sendTestSms } from "./services/sms";
import { phoneSchema } from "./transactions.schemas";

const isoDate = z.string().refine(isISODate).optional();
const page = z.number().int().min(1).default(1);
const log = (
  user: { id: string; role: "owner" | "cashier" | "admin"; businessId: number | null },
  action: string,
  details?: Record<string, unknown>,
) => logActivity(user, `admin.${action}`, details);

// ---------------------------------------------------------------- overview & users

export const adminAnalyticsFn = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(({ context }) => admin.systemAnalytics(context.user));

export const adminListOwnersFn = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .validator(z.object({ q: z.string().trim().max(100).optional(), page }))
  .handler(({ data, context }) => admin.listOwners(context.user, data));

export const adminSetOwnerDisabledFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      id: z.string().max(64),
      disabled: z.boolean(),
      reason: z.string().max(400).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const o = await admin.setOwnerDisabled(context.user, data.id, data.disabled, data.reason);
    await log(context.user, data.disabled ? "owner_disabled" : "owner_enabled", {
      ownerId: o.id,
      email: o.email,
      businessId: o.businessId,
      reason: data.reason,
    });
  });

export const adminResetPasswordFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id: z.string().max(64) }))
  .handler(async ({ data, context }) => {
    const headers = getRequestHeaders();
    const o = await admin.sendOwnerPasswordReset(context.user, data.id, async (email) => {
      await auth.api.requestPasswordReset({
        body: { email, redirectTo: "/reset-password" },
        headers,
      });
    });
    await log(context.user, "password_reset_sent", { ownerId: o.id, email: o.email });
    return { email: o.email };
  });

// ---------------------------------------------------------------- logs

export const adminActivityLogsFn = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      from: isoDate,
      to: isoDate,
      type: z
        .string()
        .regex(/^[a-z_]+$/)
        .max(40)
        .optional(),
      q: z.string().trim().max(100).optional(),
      page,
    }),
  )
  .handler(({ data, context }) => admin.listActivityLogs(context.user, data));

export const adminErrorLogsFn = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      from: isoDate,
      to: isoDate,
      level: z.enum(["error", "warn"]).optional(),
      q: z.string().trim().max(100).optional(),
      page,
    }),
  )
  .handler(({ data, context }) => admin.listErrorLogs(context.user, data));

// ---------------------------------------------------------------- backups

export const adminListBackupsFn = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => {
    const [items, settings] = await Promise.all([listBackups(), getSetting("backup")]);
    return { items, settings };
  });

export const adminCreateBackupFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .handler(async ({ context }) => {
    const b = await createBackup("manual", context.user.id);
    await log(context.user, "backup_created", { id: b.id, file: b.fileName });
    return b;
  });

export const adminRestoreBackupFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id: z.number().int().positive(), confirm: z.literal("RESTORE") }))
  .handler(async ({ data, context }) => {
    await log(context.user, "restore_started", { backupId: data.id });
    const r = await restoreBackup(data.id, context.user.id);
    await log(context.user, "restore_completed", {
      backupId: data.id,
      safetyBackup: r.safetyBackup,
    });
    return r;
  });

export const adminSaveBackupSettingsFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      schedule: z.enum(["daily", "weekly", "monthly"]),
      retentionDays: z.number().int().min(7).max(365),
    }),
  )
  .handler(async ({ data, context }) => {
    await setSetting("backup", data);
    await log(context.user, "backup_settings_saved", data);
  });

// ---------------------------------------------------------------- system settings

export const adminGetSettingsFn = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => {
    const [smtp, notifications] = await Promise.all([
      getSetting("smtp"),
      getSetting("notifications"),
    ]);
    const { passEnc, ...rest } = smtp;
    return { smtp: { ...rest, hasPassword: Boolean(passEnc) }, notifications };
  });

export const adminSaveSmtpFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      host: z.string().trim().max(255),
      port: z.coerce.number().int().min(1).max(65535),
      user: z.string().trim().max(255),
      /** blank = keep saved password */
      password: z.string().max(255).optional(),
      from: z.string().trim().max(255),
      clearPassword: z.boolean().optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const current = await getSetting("smtp");
    const passEnc = data.clearPassword
      ? ""
      : data.password
        ? encryptSecret(data.password)
        : current.passEnc;
    await setSetting("smtp", {
      host: data.host,
      port: data.port,
      user: data.user,
      from: data.from,
      passEnc,
    });
    resetMailer();
    await log(context.user, "smtp_saved", { host: data.host, port: data.port, user: data.user });
  });

export const adminTestEmailFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ to: z.string().trim().email() }))
  .handler(async ({ data, context }) => {
    try {
      const r = await sendTestMail(data.to);
      await log(context.user, "test_email_sent", { to: data.to, via: r.via });
      return r;
    } catch (err) {
      throw new AppError(`Email failed: ${err instanceof Error ? err.message : String(err)}`, 502);
    }
  });

export const adminSaveNotificationsFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ emailAlertsEnabled: z.boolean(), emailAlertsDefault: z.boolean() }))
  .handler(async ({ data, context }) => {
    await setSetting("notifications", data);
    await log(context.user, "notification_defaults_saved", data);
  });

// ---------------------------------------------------------------- Chapa & SMS (platform-wide)

export const adminGetChapaFn = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(() => getChapaSettings());

export const adminSaveChapaFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      publicKey: z.string().max(200),
      secretKey: z.string().max(200).optional(),
      webhookSecret: z.string().max(200).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    await saveChapaKeys(data);
    // never log key material
    await log(context.user, "chapa_keys_saved", {
      secretChanged: Boolean(data.secretKey),
      webhookSecretChanged: Boolean(data.webhookSecret),
    });
  });

export const adminRemoveChapaFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .handler(async ({ context }) => {
    await removeChapaKeys();
    await log(context.user, "chapa_keys_removed");
  });

export const adminGetSmsFn = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(() => getSmsSettings());

export const adminSaveSmsFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({ apiKey: z.string().max(200).optional(), deviceId: z.string().max(64).optional() }),
  )
  .handler(async ({ data, context }) => {
    await saveSmsSettings(data);
    await log(context.user, "sms_settings_saved", { keyChanged: Boolean(data.apiKey) });
  });

export const adminRemoveSmsFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .handler(async ({ context }) => {
    await removeSmsSettings();
    await log(context.user, "sms_settings_removed");
  });

export const adminTestSmsFn = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ to: phoneSchema }))
  .handler(async ({ data, context }) => {
    await sendTestSms(data.to);
    await log(context.user, "test_sms_sent");
  });
