import { and, desc, eq, gte, inArray, isNotNull, lte, sql } from "drizzle-orm";

import { db } from "#/db";
import { categories, expenses } from "#/db/schema";

import { AppError } from "../app-error";
import { type Actor, requireOwner } from "./actor";

export const RECEIPTS_PAGE_SIZE = 48;
export const MAX_BUNDLE = 50;

export type ReceiptFilters = {
  from?: string;
  to?: string;
  categoryId?: number;
  page?: number;
};

const receiptColumns = {
  id: expenses.id,
  date: expenses.date,
  amount: expenses.amount,
  category: categories.name,
  description: expenses.description,
  mime: expenses.receiptMime,
};

/** Expenses that have a receipt attached, newest first. */
export async function listReceipts(actor: Actor, f: ReceiptFilters) {
  requireOwner(actor);
  const page = f.page ?? 1;
  const where = and(
    eq(expenses.businessId, actor.businessId),
    isNotNull(expenses.receiptPath),
    f.from ? gte(expenses.date, f.from) : undefined,
    f.to ? lte(expenses.date, f.to) : undefined,
    f.categoryId ? eq(expenses.categoryId, f.categoryId) : undefined,
  );
  const [rows, [{ n }]] = await Promise.all([
    db
      .select(receiptColumns)
      .from(expenses)
      .innerJoin(categories, eq(categories.id, expenses.categoryId))
      .where(where)
      .orderBy(desc(expenses.date), desc(expenses.id))
      .limit(RECEIPTS_PAGE_SIZE + 1)
      .offset((page - 1) * RECEIPTS_PAGE_SIZE),
    db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(expenses)
      .where(where),
  ]);
  return {
    items: rows.slice(0, RECEIPTS_PAGE_SIZE).map((r) => ({ ...r, mime: r.mime ?? "" })),
    hasMore: rows.length > RECEIPTS_PAGE_SIZE,
    count: n,
  };
}

/** Receipts to merge into one PDF; refuses ids from other businesses. */
export async function receiptsForBundle(actor: Actor, ids: number[]) {
  requireOwner(actor);
  const unique = [...new Set(ids)];
  if (unique.length === 0) throw new AppError("Select at least one receipt.");
  if (unique.length > MAX_BUNDLE)
    throw new AppError(`You can download up to ${MAX_BUNDLE} receipts at once.`);
  const rows = await db
    .select({ ...receiptColumns, path: expenses.receiptPath })
    .from(expenses)
    .innerJoin(categories, eq(categories.id, expenses.categoryId))
    .where(
      and(
        eq(expenses.businessId, actor.businessId),
        inArray(expenses.id, unique),
        isNotNull(expenses.receiptPath),
      ),
    )
    .orderBy(expenses.date, expenses.id);
  if (rows.length !== unique.length) throw new AppError("Some receipts were not found.", 404);
  return rows.map((r) => ({ ...r, path: r.path as string, mime: r.mime ?? "" }));
}
