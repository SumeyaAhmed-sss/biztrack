/**
 * Transactional email over SMTP with Nodemailer. Port 25 is blocked on Vercel:
 * use 587 (STARTTLS) or 465 (TLS).
 */
import nodemailer from "nodemailer";

import { env } from "#/env";

import { decryptSecret } from "./crypto";
import { getSetting } from "./services/settings";

export type Mail = { to: string; subject: string; text: string; html?: string };

/** Without SMTP (dev/tests) mails are kept here (last 50) as well as logged. */
export const devOutbox: Mail[] = [];

type MailConfig = {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  source: "admin" | "env";
};

const CACHE_MS = 60_000;
let cached: { at: number; config: MailConfig | null } | null = null;

/** SMTP settings from the admin panel take priority over .env. */
async function mailConfig(): Promise<MailConfig | null> {
  try {
    const s = await getSetting("smtp");
    if (s.host) {
      return {
        host: s.host,
        port: s.port,
        user: s.user,
        pass: s.passEnc ? decryptSecret(s.passEnc) : "",
        from: s.from || env().SMTP_FROM,
        source: "admin",
      };
    }
  } catch (err) {
    console.error("[mail] could not read SMTP settings, falling back to .env", err);
  }
  const e = env();
  if (!e.SMTP_HOST) return null;
  return {
    host: e.SMTP_HOST,
    port: e.SMTP_PORT,
    user: e.SMTP_USER ?? "",
    pass: e.SMTP_PASS ?? "",
    from: e.SMTP_FROM,
    source: "env",
  };
}

async function transport() {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached;
  cached = { at: Date.now(), config: await mailConfig() };
  return cached;
}

async function smtpSend(config: MailConfig, mail: Mail) {
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
    // never send a password in clear text to a remote server
    requireTLS: config.port !== 465 && !!config.user,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 15_000,
  });
  try {
    await transporter.sendMail({ from: config.from, ...mail });
  } finally {
    transporter.close();
  }
}

/** Call after SMTP settings change. */
export function resetMailer() {
  cached = null;
}

/**
 * Send a transactional email. Without SMTP configured (local dev) the email
 * is printed to the server console instead.
 */
export async function sendMail(mail: Mail): Promise<void> {
  const { config } = await transport();
  if (!config) {
    devOutbox.push(mail);
    if (devOutbox.length > 50) devOutbox.shift();
    console.info(
      `\n[mail:dev] To: ${mail.to}\n[mail:dev] Subject: ${mail.subject}\n${mail.text}\n`,
    );
    return;
  }
  await smtpSend(config, mail);
}

/** Admin "send test email": surfaces SMTP errors instead of swallowing them. */
export async function sendTestMail(to: string): Promise<{ via: "smtp" | "console" }> {
  resetMailer();
  const { config } = await transport();
  if (!config) {
    await sendMail({
      to,
      subject: "BizTrack test email",
      text: "SMTP is not configured; this was logged to the console.",
    });
    return { via: "console" };
  }
  await smtpSend(config, {
    to,
    subject: "BizTrack test email",
    text: "Your BizTrack email settings work.",
  });
  return { via: "smtp" };
}
