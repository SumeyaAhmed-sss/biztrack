/**
 * Scheduled jobs, called by Vercel Cron (see vercel.json) as
 * GET /api/cron/… with "Authorization: Bearer <CRON_SECRET>".
 * Vercel may deliver a run twice, so each job takes a lock and is safe to repeat.
 */
import { createHash, timingSafeEqual } from "node:crypto";

import { sql } from "drizzle-orm";

import { db } from "#/db";
import { env } from "#/env";

import { logError } from "./error-log";

const JOB_LOCKS = { alerts: 7001, backup: 7002 } as const;
export type CronJob = keyof typeof JOB_LOCKS;

const json = (status: number, data: unknown) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

const digest = (s: string) => createHash("sha256").update(s).digest();

function authorized(request: Request): boolean {
  const secret = env().CRON_SECRET;
  const given = request.headers.get("authorization");
  // without a secret configured, nobody may run the jobs
  return !!secret && !!given && timingSafeEqual(digest(given), digest(`Bearer ${secret}`));
}

/** Run `job` unless the same job is already running somewhere else. */
export async function exclusively<T>(
  name: CronJob,
  job: () => Promise<T>,
): Promise<{ skipped: true } | { skipped: false; result: T }> {
  // The lock belongs to this transaction: it's released even if the function dies.
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(${JOB_LOCKS[name]}) as locked`,
    );
    if (!rows[0]?.locked) return { skipped: true };
    return { skipped: false, result: await job() };
  });
}

export async function runCron(request: Request, name: CronJob, job: () => Promise<unknown>) {
  if (!authorized(request)) return json(401, { error: "Unauthorized" });
  try {
    const r = await exclusively(name, job);
    console.info(`[cron] ${name}: ${JSON.stringify(r)}`);
    return json(200, { ok: true, skipped: r.skipped });
  } catch (err) {
    console.error(`[cron] ${name} failed`, err);
    await logError(`cron.${name}`, err);
    return json(500, { error: "Job failed" });
  }
}
