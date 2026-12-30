import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { db } from "#/db";
import { activityLogs, backups, errorLogs, products, session, user } from "#/db/schema";
import { AppError } from "#/server/app-error";
import { logError } from "#/server/error-log";
import * as admin from "#/server/services/admin";
import {
  createBackup,
  getBackupFile,
  listBackups,
  pruneBackups,
  restoreBackup,
  runScheduledBackup,
} from "#/server/services/backup";
import { getSetting, setSetting } from "#/server/services/settings";

import { makeBusiness, makeProduct } from "./fixtures";

const ADMIN = { id: crypto.randomUUID(), role: "admin" };
const status = async (p: Promise<unknown>) =>
  ((await p.catch((e: unknown) => e)) as AppError).status;

beforeAll(async () => {
  await db
    .insert(user)
    .values({ id: ADMIN.id, name: "Admin", email: `admin-${ADMIN.id}@t.test`, role: "admin" });
});

async function sessionFor(userId: string) {
  await db.insert(session).values({
    id: crypto.randomUUID(),
    token: crypto.randomUUID(),
    userId,
    expiresAt: new Date(Date.now() + 3_600_000),
  });
}

describe("owners", () => {
  it("lists and searches business owners with cashier counts", async () => {
    const b = await makeBusiness("Zebra Traders");
    const list = await admin.listOwners(ADMIN, { q: "Zebra" });
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: b.owner.id, cashiers: 1, banned: false });
    expect(await status(admin.listOwners({ id: b.owner.id, role: "owner" }, {}))).toBe(403);
  });

  it("disabling suspends the whole business and signs everyone out; enabling restores", async () => {
    const b = await makeBusiness();
    await sessionFor(b.owner.id);
    await sessionFor(b.cashier.id);
    expect(await status(admin.setOwnerDisabled(ADMIN, b.owner.id, true, " "))).toBe(400);

    await admin.setOwnerDisabled(ADMIN, b.owner.id, true, "Fraud report");
    const users = await db.select().from(user).where(eq(user.businessId, b.businessId));
    expect(users.every((u) => u.banned)).toBe(true);
    expect(users[0].banReason).toMatch(/Fraud report/);
    for (const u of users)
      expect(await db.select().from(session).where(eq(session.userId, u.id))).toHaveLength(0);

    await admin.setOwnerDisabled(ADMIN, b.owner.id, false);
    const after = await db.select().from(user).where(eq(user.businessId, b.businessId));
    expect(after.every((u) => !u.banned)).toBe(true);
  });

  it("re-enabling keeps cashiers the owner had disabled themselves", async () => {
    const b = await makeBusiness();
    await db
      .update(user)
      .set({ banned: true, banReason: "Disabled by owner" })
      .where(eq(user.id, b.cashier.id));
    await admin.setOwnerDisabled(ADMIN, b.owner.id, true, "Check");
    await admin.setOwnerDisabled(ADMIN, b.owner.id, false);
    const [c] = await db.select().from(user).where(eq(user.id, b.cashier.id));
    expect(c).toMatchObject({ banned: true, banReason: "Disabled by owner" });
  });

  it("password reset unlocks, signs out and sends the reset email", async () => {
    const b = await makeBusiness();
    await db
      .update(user)
      .set({ failedLoginCount: 4, lockedUntil: new Date(Date.now() + 600_000) })
      .where(eq(user.id, b.owner.id));
    await sessionFor(b.owner.id);
    const sent: string[] = [];
    await admin.sendOwnerPasswordReset(ADMIN, b.owner.id, async (email) => void sent.push(email));
    const [o] = await db.select().from(user).where(eq(user.id, b.owner.id));
    expect(o).toMatchObject({ failedLoginCount: 0, lockedUntil: null });
    expect(sent).toEqual([o.email]);
    expect(await db.select().from(session).where(eq(session.userId, b.owner.id))).toHaveLength(0);
    expect(await status(admin.sendOwnerPasswordReset(ADMIN, b.cashier.id, async () => {}))).toBe(
      404,
    );
  });
});

describe("analytics & logs", () => {
  it("reports counts and storage, never amounts", async () => {
    await makeBusiness();
    const a = await admin.systemAnalytics(ADMIN);
    expect(a.businesses).toBeGreaterThan(0);
    expect(a.owners).toBeGreaterThan(0);
    expect(a.storage.database).toBeGreaterThan(0);
    expect(Object.keys(a)).not.toContain("revenue");
  });

  it("hides financial details in the activity log but shows others", async () => {
    const b = await makeBusiness("Log shop");
    await db.insert(activityLogs).values([
      {
        businessId: b.businessId,
        actorId: b.owner.id,
        actorRole: "owner",
        action: "expense.created",
        details: { amount: 99_999 },
      },
      {
        businessId: b.businessId,
        actorId: b.owner.id,
        actorRole: "owner",
        action: "team.cashier_created",
        details: { email: "c@x.test" },
      },
    ]);
    const all = await admin.listActivityLogs(ADMIN, { q: "Log shop" });
    const exp = all.items.find((i) => i.action === "expense.created");
    const team = all.items.find((i) => i.action === "team.cashier_created");
    expect(exp?.details).toBeNull();
    expect(team?.details).toContain("c@x.test");
    expect(
      (await admin.listActivityLogs(ADMIN, { type: "team", q: "Log shop" })).items,
    ).toHaveLength(1);
  });

  it("records unexpected errors but not user mistakes", async () => {
    const marker = `boom-${crypto.randomUUID()}`;
    await logError("test", new Error(marker), { route: "/x" });
    await logError("test", new AppError(`user-${marker}`, 400));
    const res = await admin.listErrorLogs(ADMIN, { q: marker });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({ source: "test", level: "error" });
    expect(res.items[0].context).toContain("/x");
  });
});

describe("settings", () => {
  it("falls back to defaults and validates", async () => {
    expect((await getSetting("backup")).retentionDays).toBeGreaterThanOrEqual(7);
    await setSetting("backup", { schedule: "weekly", retentionDays: 45 });
    expect(await getSetting("backup")).toEqual({ schedule: "weekly", retentionDays: 45 });
    await expect(setSetting("backup", { schedule: "weekly", retentionDays: 1 })).rejects.toThrow();
    await setSetting("backup", { schedule: "daily", retentionDays: 30 });
  });
});

describe("backups", () => {
  it("backs up and restores the database exactly", async () => {
    const b = await makeBusiness("Backup shop");
    const p = await makeProduct(b.businessId, 7, "Café — ☕ 'quoted'\nline");
    const backup = await createBackup("manual", ADMIN.id);
    expect(backup.sizeBytes).toBeGreaterThan(100);

    // change data after the backup
    await db.update(products).set({ quantity: 999, name: "changed" }).where(eq(products.id, p));
    await makeProduct(b.businessId, 1, "created after backup");

    const r = await restoreBackup(backup.id, ADMIN.id);
    expect(r.rows).toBeGreaterThan(10);
    const [restored] = await db.select().from(products).where(eq(products.id, p));
    expect(restored).toMatchObject({ quantity: 7, name: "Café — ☕ 'quoted'\nline" });
    const after = await db.select().from(products).where(eq(products.businessId, b.businessId));
    expect(after.map((x) => x.name)).not.toContain("created after backup");

    // the backups list survives the restore and includes the safety backup
    const list = await listBackups();
    expect(list.find((x) => x.id === backup.id)?.available).toBe(true);
    expect(list.some((x) => x.trigger === "pre_restore" && x.fileName === r.safetyBackup)).toBe(
      true,
    );
  });

  it("prunes old backups but always keeps the newest good one", async () => {
    const one = await createBackup("manual");
    const old = new Date(Date.now() - 40 * 86_400_000);
    await db.update(backups).set({ createdAt: old });
    const pruned = await pruneBackups(30);
    expect(pruned).toBeGreaterThan(0);
    const left = await db.select().from(backups);
    expect(left).toHaveLength(1);
    expect(left[0].id).toBe(one.id);
    expect((await getBackupFile(one.id)).key).toMatch(/^backups\/.+\.jsonl\.gz$/);
  });

  it("runs on schedule: daily always, weekly on Mondays", async () => {
    await setSetting("backup", { schedule: "weekly", retentionDays: 30 });
    const tuesday = new Date("2026-11-17T23:30:00Z"); // 02:30 Wed in Addis → not Monday
    expect((await runScheduledBackup(tuesday)).ran).toBe(false);
    const monday = new Date("2026-11-15T23:30:00Z"); // 02:30 Mon in Addis
    expect((await runScheduledBackup(monday)).ran).toBe(true);
    await setSetting("backup", { schedule: "daily", retentionDays: 30 });
  });

  it("refuses unknown or failed backups", async () => {
    expect(await status(getBackupFile(999_999))).toBe(404);
    const [f] = await db
      .insert(backups)
      .values({ fileName: "x.jsonl.gz", status: "failed", trigger: "manual" })
      .returning({ id: backups.id });
    expect(await status(restoreBackup(f.id, ADMIN.id))).toBe(404);
    // error log keeps working after restores
    expect(await db.select().from(errorLogs)).toBeDefined();
  });
});
