import { z } from "zod";

/**
 * Server-only environment. Import this only from server code (server fns,
 * server routes, scripts) — never from components.
 *
 * On Vercel these come from the project's Environment Variables; locally from
 * .env.local.
 */
/** Preview deployments have no fixed address: use the one Vercel gave them. */
function defaultUrl() {
  const host = process.env.VERCEL_BRANCH_URL ?? process.env.VERCEL_URL;
  return host ? `https://${host}` : "http://localhost:3000";
}

const schema = z.object({
  /** Postgres connection string (Neon direct URL, the only database setting). */
  DATABASE_URL: z
    .string()
    .regex(/^postgres(ql)?:\/\//, "DATABASE_URL must be a postgres:// connection string"),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET must be at least 32 chars"),
  BETTER_AUTH_URL: z.string().url().default(defaultUrl),
  /** Extra origins allowed to call /api/auth (comma-separated), e.g. a LAN address. */
  TRUSTED_ORIGINS: z.string().optional(),
  APP_ENCRYPTION_KEY: z.string().min(32, "APP_ENCRYPTION_KEY must be a base64 32-byte key"),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default("BizTrack <no-reply@biztrack.local>"),
  /** Vercel Cron sends this as a bearer token; without it the cron routes refuse everyone. */
  CRON_SECRET: z
    .union([z.literal(""), z.string().min(16, "CRON_SECRET must be at least 16 characters")])
    .optional(),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment variables:\n${issues.join("\n")}`);
  }
  cached = parsed.data;
  return cached;
}
