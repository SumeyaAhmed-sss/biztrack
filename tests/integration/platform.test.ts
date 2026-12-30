import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { backups, errorLogs } from "#/db/schema";
import { exclusively, runCron } from "#/server/cron";
import { diskStore, readAll, streamOf } from "#/server/files";
import { runScheduledBackup } from "#/server/services/backup";
import { setSetting } from "#/server/services/settings";
import { readReceipt, saveReceipt } from "#/server/storage";

const call = (authorization?: string) =>
  new Request("http://localhost/api/cron/alerts", {
    headers: authorization ? { authorization } : {},
  });
const GOOD = "Bearer test-cron-secret-123456";

describe("cron routes", () => {
  it("refuse calls without the right secret", async () => {
    let ran = 0;
    const job = async () => void ran++;
    for (const bad of [undefined, "Bearer wrong", "test-cron-secret-123456", "Bearer undefined"])
      expect((await runCron(call(bad), "alerts", job)).status).toBe(401);
    expect(ran).toBe(0);
    expect((await runCron(call(GOOD), "alerts", job)).status).toBe(200);
    expect(ran).toBe(1);
  });

  it("report and log a failed job without leaking the error", async () => {
    const r = await runCron(call(GOOD), "alerts", async () => {
      throw new Error("boom-cron");
    });
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain("boom-cron");
    expect(await db.$count(errorLogs, eq(errorLogs.message, "boom-cron"))).toBe(1);
  });

  it("run only once when the same job is delivered twice at the same time", async () => {
    let finish = () => {};
    let started = () => {};
    const running = new Promise<void>((r) => (started = r));
    const first = exclusively("alerts", () => {
      started();
      return new Promise<void>((r) => (finish = r));
    });
    await running;
    expect(await exclusively("alerts", async () => "again")).toEqual({ skipped: true });
    expect(await exclusively("backup", async () => "other job")).toMatchObject({ skipped: false });
    finish();
    expect(await first).toMatchObject({ skipped: false });
    expect(await exclusively("alerts", async () => "later")).toMatchObject({ result: "later" });
  });

  it("makes one scheduled backup even if the cron is delivered again", async () => {
    await setSetting("backup", { schedule: "daily", retentionDays: 30 });
    await db.delete(backups);
    expect((await runScheduledBackup()).ran).toBe(true);
    expect((await runScheduledBackup()).ran).toBe(false);
    expect(await db.$count(backups)).toBe(1);
  });
});

describe("file storage", () => {
  const dirs: string[] = [];
  afterAll(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));

  it("local folder: stores, lists, streams and deletes", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "biztrack-files-"));
    dirs.push(dir);
    const store = diskStore(dir);
    expect(await store.list("receipts/")).toEqual([]);
    const bytes = crypto.getRandomValues(new Uint8Array(50_000));
    await store.put("receipts/1/a.png", bytes, "image/png");
    await expect(store.put("receipts/1/a.png", bytes, "image/png")).rejects.toThrow();
    expect(await store.list("receipts/")).toEqual([{ key: "receipts/1/a.png", size: 50_000 }]);
    const f = await store.get("receipts/1/a.png");
    expect(await readAll(f!.body)).toEqual(bytes);
    await store.delete("receipts/1/a.png");
    await store.delete("receipts/1/a.png");
    expect(await store.get("receipts/1/a.png")).toBeNull();
  });

  it("streams files larger than one chunk unchanged, and empty ones", async () => {
    const bytes = new Uint8Array(1_000_003).map((_, i) => i % 251);
    expect(await readAll(streamOf(bytes))).toEqual(bytes);
    expect((await readAll(streamOf(new Uint8Array()))).byteLength).toBe(0);
  });

  it("receipts: round trip, and unsafe paths are refused", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const { path: stored } = await saveReceipt(7, new Blob([png]));
    expect(await readReceipt(stored)).toEqual(png);
    await expect(readReceipt("../backups/x.png")).rejects.toThrow(/Invalid/);
  });
});
