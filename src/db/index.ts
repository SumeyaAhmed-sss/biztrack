import { attachDatabasePool } from "@vercel/functions";
import { type NodePgDatabase, drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { env } from "#/env";

import * as schema from "./schema/index.ts";

export type Db = NodePgDatabase<typeof schema>;
/** The handle inside db.transaction(); pass it to helpers that must join the transaction. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const globalForDb = globalThis as unknown as { pgPool?: Pool };

// Reuse the pool across Vite HMR reloads in development. Pools connect lazily.
export const pool =
  globalForDb.pgPool ??
  new Pool({ connectionString: env().DATABASE_URL, max: 10, idleTimeoutMillis: 5_000 });
if (!globalForDb.pgPool) {
  // Without a listener, a dropped idle connection would crash the process.
  pool.on("error", (err) => console.error("[db] idle connection lost", err));
  // On Vercel: close idle connections before the function is suspended.
  attachDatabasePool(pool);
  if (process.env.NODE_ENV !== "production") globalForDb.pgPool = pool;
}

export const db: Db = drizzle(pool, { schema });
