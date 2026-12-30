/**
 * Logical database backups for Postgres, stored privately under
 * `backups/<file>.jsonl.gz`: a header line, then one line per table chunk,
 * `{"table":"products","rows":[…]}`, with the rows as Postgres' own JSON.
 * Suitable for small-business data sizes. Neon's point-in-time restore is an
 * additional safety net.
 */
import { format, subDays, subHours } from "date-fns";
import { and, desc, eq, gt, lt, lte, ne, sql } from "drizzle-orm";

import { type Tx, db } from "#/db";
import { backups } from "#/db/schema";
import { APP_TIMEZONE } from "#/domain/dates";

import { AppError } from "../app-error";
import { files } from "../files";
import { logError } from "../error-log";
import { getSetting } from "./settings";

/** Not dumped/restored: the list of backups itself. */
const EXCLUDED_TABLES = new Set(["backups"]);
const PREFIX = "backups/";
const ROWS_PER_LINE = 500;
const FORMAT = "biztrack-postgres-1";

const keyOf = (fileName: string) => {
  if (!/^[\w.-]+\.jsonl\.gz$/.test(fileName)) throw new AppError("Invalid backup file.", 400);
  return PREFIX + fileName;
};

type Chunk = { table: string; rows: Record<string, unknown>[] };

/** Application tables, ordered so that referenced tables come before their children. */
async function tableNames(tx: Tx): Promise<string[]> {
  const tables = await tx.execute<{ name: string }>(
    sql`select tablename as name from pg_tables where schemaname = 'public' order by tablename`,
  );
  const links = await tx.execute<{ child: string; parent: string }>(sql`
    select c.relname as child, p.relname as parent
    from pg_constraint k
    join pg_class c on c.oid = k.conrelid
    join pg_class p on p.oid = k.confrelid
    where k.contype = 'f' and k.connamespace = 'public'::regnamespace and c.oid <> p.oid`);
  const left = new Set(tables.rows.map((r) => r.name).filter((t) => !EXCLUDED_TABLES.has(t)));
  const ordered: string[] = [];
  while (left.size) {
    const ready = [...left].filter(
      (t) => !links.rows.some((l) => l.child === t && left.has(l.parent)),
    );
    if (ready.length === 0) throw new Error("Tables reference each other in a circle.");
    for (const t of ready) {
      left.delete(t);
      ordered.push(t);
    }
  }
  return ordered;
}

/**
 * The dump as lines. All tables are read from one snapshot, so a sale recorded
 * during the backup is either completely in it or not at all.
 */
async function dumpLines(): Promise<string[]> {
  return db.transaction(
    async (tx) => {
      const lines = [JSON.stringify({ format: FORMAT, createdAt: new Date().toISOString() })];
      for (const table of await tableNames(tx)) {
        // rows stay text: Postgres' JSON goes into the file untouched
        const { rows } = await tx.execute<{ row: string }>(
          sql`select to_jsonb(t)::text as row from ${sql.identifier(table)} t`,
        );
        for (let i = 0; i < rows.length; i += ROWS_PER_LINE) {
          const chunk = rows.slice(i, i + ROWS_PER_LINE).map((r) => r.row);
          lines.push(`{"table":${JSON.stringify(table)},"rows":[${chunk.join(",")}]}`);
        }
      }
      return lines;
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}

async function gzip(text: string): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(body: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(
    body.pipeThrough(new DecompressionStream("gzip") as ReadableWritablePair),
  ).text();
}

export type BackupTrigger = "scheduled" | "manual" | "pre_restore";

/** Write a new gzipped backup file and record it. Never leaves a "running" row behind. */
export async function createBackup(trigger: BackupTrigger, createdBy: string | null = null) {
  const fileName = `biztrack-${format(new Date(), "yyyyMMdd-HHmmss")}-${trigger}-${Math.random().toString(36).slice(2, 6)}.jsonl.gz`;
  const [row] = await db
    .insert(backups)
    .values({ fileName, status: "running", trigger, createdBy })
    .returning({ id: backups.id });
  try {
    const body = await gzip(`${(await dumpLines()).join("\n")}\n`);
    await files().put(keyOf(fileName), body, "application/gzip");
    await db
      .update(backups)
      .set({ status: "success", sizeBytes: body.byteLength })
      .where(eq(backups.id, row.id));
    return { id: row.id, fileName, sizeBytes: body.byteLength };
  } catch (err) {
    await files()
      .delete(keyOf(fileName))
      .catch(() => {});
    const message = err instanceof Error ? err.message : String(err);
    await db
      .update(backups)
      .set({ status: "failed", error: message.slice(0, 2000) })
      .where(eq(backups.id, row.id));
    await logError("backup", err, { trigger, fileName });
    throw new AppError(`Backup failed: ${message}`, 500);
  }
}

/** Keys of all stored backup files. */
async function storedKeys(): Promise<Set<string>> {
  return new Set((await files().list(PREFIX)).map((f) => f.key));
}

export async function listBackups() {
  const [rows, keys] = await Promise.all([
    db.select().from(backups).orderBy(desc(backups.createdAt), desc(backups.id)).limit(200),
    storedKeys(),
  ]);
  return rows.map((r) => ({
    ...r,
    available: r.status === "success" && keys.has(PREFIX + r.fileName),
  }));
}

export async function getBackupFile(id: number) {
  const [b] = await db.select().from(backups).where(eq(backups.id, id));
  if (!b || b.status !== "success") throw new AppError("Backup not found.", 404);
  return { ...b, key: keyOf(b.fileName) };
}

/** Open a backup file for download. */
export async function openBackupFile(id: number) {
  const b = await getBackupFile(id);
  const obj = await files().get(b.key);
  if (!obj) throw new AppError("The backup file is missing from storage.", 404);
  return { ...b, body: obj.body, size: obj.size };
}

/** Table chunks of a backup file. */
async function readChunks(key: string): Promise<Chunk[]> {
  const obj = await files().get(key);
  if (!obj) throw new AppError("The backup file is missing from storage.", 404);
  const text = await gunzip(obj.body);
  const [header, ...lines] = text.split("\n").filter(Boolean);
  if ((JSON.parse(header ?? "{}") as { format?: string }).format !== FORMAT)
    throw new AppError("This backup was made by a different version and can't be restored.");
  return lines.map((l) => JSON.parse(l) as Chunk);
}

/** Insert a chunk; columns added to the table since the backup get their defaults. */
async function insertChunk(tx: Tx, { table, rows }: Chunk) {
  if (rows.length === 0) return;
  const name = sql.identifier(table);
  const columns = sql.join(
    Object.keys(rows[0]).map((c) => sql.identifier(c)),
    sql`, `,
  );
  await tx.execute(
    sql`insert into ${name} (${columns})
        select ${columns} from jsonb_populate_recordset(null::${name}, ${JSON.stringify(rows)}::jsonb)`,
  );
}

/** Continue the id counters after the highest restored id. */
async function resetIdCounters(tx: Tx, tables: string[]) {
  const { rows } = await tx.execute<{ name: string; col: string }>(
    sql`select table_name as name, column_name as col from information_schema.columns
        where table_schema = 'public' and is_identity = 'YES'`,
  );
  for (const { name, col } of rows) {
    if (!tables.includes(name)) continue;
    await tx.execute(
      sql`select setval(pg_get_serial_sequence(${`public.${name}`}, ${col}),
            (select coalesce(max(${sql.identifier(col)}), 0) + 1 from ${sql.identifier(name)}), false)`,
    );
  }
}

/**
 * Restore the database from a backup: wipe the app tables and re-insert the
 * backup's rows in ONE transaction, so a failure changes nothing. A safety
 * backup is taken first so the restore itself can be undone.
 */
export async function restoreBackup(id: number, adminId: string) {
  const target = await getBackupFile(id);
  const chunks = await readChunks(target.key);
  const safety = await createBackup("pre_restore", adminId);
  try {
    await db.transaction(async (tx) => {
      const tables = await tableNames(tx);
      const unknown = chunks.find((c) => !tables.includes(c.table));
      if (unknown) throw new Error(`unknown table ${unknown.table}`);
      await tx.execute(
        sql`truncate ${sql.join(
          tables.map((t) => sql.identifier(t)),
          sql`, `,
        )}`,
      );
      for (const t of tables) for (const c of chunks) if (c.table === t) await insertChunk(tx, c);
      await resetIdCounters(tx, tables);
    });
    return {
      restored: target.fileName,
      safetyBackup: safety.fileName,
      rows: chunks.reduce((n, c) => n + c.rows.length, 0),
    };
  } catch (err) {
    await logError("backup.restore", err, { backupId: id, safety: safety.fileName });
    throw new AppError(
      `Restore failed and nothing was changed (${err instanceof Error ? err.message : String(err)}).`,
      500,
    );
  }
}

/** Delete backups older than the retention period, always keeping the newest successful one. */
export async function pruneBackups(retentionDays: number, now = new Date()) {
  const [newest] = await db
    .select({ id: backups.id })
    .from(backups)
    .where(eq(backups.status, "success"))
    .orderBy(desc(backups.createdAt), desc(backups.id))
    .limit(1);
  const old = await db
    .select()
    .from(backups)
    .where(
      and(
        lt(backups.createdAt, subDays(now, retentionDays)),
        newest ? ne(backups.id, newest.id) : undefined,
      ),
    );
  for (const b of old) {
    await files().delete(keyOf(b.fileName));
    await db.delete(backups).where(eq(backups.id, b.id));
  }
  return old.length;
}

/** A scheduled backup already made for this run (Vercel can deliver a cron twice). */
async function alreadyBackedUp(now: Date) {
  return (
    (await db.$count(
      backups,
      and(
        eq(backups.trigger, "scheduled"),
        eq(backups.status, "success"),
        gt(backups.createdAt, subHours(now, 12)),
        lte(backups.createdAt, now),
      ),
    )) > 0
  );
}

/** Called by the cron job at 02:00 (Ethiopian time) every day. */
export async function runScheduledBackup(now = new Date()) {
  const { schedule, retentionDays } = await getSetting("backup");
  const local = new Date(now.toLocaleString("en-US", { timeZone: APP_TIMEZONE }));
  const scheduled =
    schedule === "daily" ||
    (schedule === "weekly" && local.getDay() === 1) ||
    (schedule === "monthly" && local.getDate() === 1);
  const due = scheduled && !(await alreadyBackedUp(now));
  const result = due ? await createBackup("scheduled") : null;
  const pruned = await pruneBackups(retentionDays, now);
  return { ran: due, backup: result, pruned };
}
