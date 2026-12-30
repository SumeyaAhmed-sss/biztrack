import { and, desc, eq, gte, lte, sql, sum } from "drizzle-orm";

import { db } from "#/db";
import {
  categories,
  expenses,
  products,
  revenues,
  stockMovements,
  supplierPayments,
  user,
} from "#/db/schema";

import { todayISO } from "#/domain/dates";

import { AppError } from "../app-error";
import type { ExpenseData, ListFilters, RevenueData } from "../transactions.schemas";
import { type Actor, notFound, requireOwner } from "./actor";
import { inventoryPurchaseCategoryId, requireCategory } from "./categories";

export const LIST_PAGE_SIZE = 50;

type Receipt = { path: string; mime: string };

// ---------------------------------------------------------------- expenses

export async function createExpense(actor: Actor, data: ExpenseData, receipt: Receipt | null) {
  requireOwner(actor);
  await requireCategory(actor.businessId, data.categoryId, "expense");
  const [row] = await db
    .insert(expenses)
    .values({
      businessId: actor.businessId,
      amount: data.amount,
      date: data.date,
      categoryId: data.categoryId,
      description: data.description,
      paymentMethod: data.paymentMethod,
      receiptPath: receipt?.path ?? null,
      receiptMime: receipt?.mime ?? null,
      createdBy: actor.id,
    })
    .returning({ id: expenses.id });
  return row.id;
}

async function getOwnExpense(businessId: number, id: number) {
  const [e] = await db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.businessId, businessId)));
  return e ?? notFound("Expense");
}

/** Payments to suppliers must match the supplier's balance, so they are managed there. */
const isSupplierPayment = async (expenseId: number) =>
  (await db.$count(supplierPayments, eq(supplierPayments.expenseId, expenseId))) > 0;

/**
 * Does an expense moved to `categoryId` still pay for stock? Only one made by Stock in
 * can, and only as an Inventory Purchase: anything else is an operating expense.
 */
async function paysForStock(businessId: number, expenseId: number, categoryId: number) {
  if (categoryId !== (await inventoryPurchaseCategoryId(businessId))) return false;
  const received = await db.$count(
    stockMovements,
    and(
      eq(stockMovements.businessId, businessId),
      eq(stockMovements.type, "in"),
      eq(stockMovements.reason, "purchase"),
      eq(stockMovements.refId, expenseId),
    ),
  );
  return received > 0;
}

/**
 * Update an expense. `receipt`: a new file replaces the old one, `"remove"`
 * clears it, `undefined` keeps it. Returns the old receipt path if it should
 * be deleted from disk.
 */
export async function updateExpense(
  actor: Actor,
  id: number,
  data: ExpenseData,
  receipt: Receipt | "remove" | undefined,
): Promise<{ obsoleteReceipt: string | null }> {
  requireOwner(actor);
  const existing = await getOwnExpense(actor.businessId, id);
  await requireCategory(actor.businessId, data.categoryId, "expense");
  const moneyChanged =
    data.amount !== existing.amount ||
    data.date !== existing.date ||
    data.categoryId !== existing.categoryId ||
    data.paymentMethod !== existing.paymentMethod;
  if (moneyChanged && (await isSupplierPayment(existing.id)))
    throw new AppError(
      "This is a payment to a supplier: only its description and receipt can be changed here.",
    );
  const isStockPurchase =
    data.categoryId === existing.categoryId
      ? existing.isStockPurchase
      : await paysForStock(actor.businessId, existing.id, data.categoryId);
  const receiptFields =
    receipt === "remove"
      ? { receiptPath: null, receiptMime: null }
      : receipt
        ? { receiptPath: receipt.path, receiptMime: receipt.mime }
        : {};
  await db
    .update(expenses)
    .set({
      amount: data.amount,
      date: data.date,
      categoryId: data.categoryId,
      description: data.description,
      paymentMethod: data.paymentMethod,
      isStockPurchase,
      ...receiptFields,
    })
    .where(eq(expenses.id, existing.id));
  return { obsoleteReceipt: receipt !== undefined ? existing.receiptPath : null };
}

export async function deleteExpense(actor: Actor, id: number) {
  requireOwner(actor);
  const existing = await getOwnExpense(actor.businessId, id);
  if (await isSupplierPayment(existing.id))
    throw new AppError(
      "This is a payment to a supplier. To undo it, cancel the purchase on the supplier's page.",
    );
  await db.delete(expenses).where(eq(expenses.id, existing.id));
  return existing;
}

export async function getExpenseReceipt(actor: Actor, id: number) {
  requireOwner(actor);
  const e = await getOwnExpense(actor.businessId, id);
  if (!e.receiptPath || !e.receiptMime) notFound("Receipt");
  return { path: e.receiptPath, mime: e.receiptMime, date: e.date, id: e.id };
}

function dateRange(table: typeof expenses | typeof revenues, f: ListFilters) {
  return [
    f.from ? gte(table.date, f.from) : undefined,
    f.to ? lte(table.date, f.to) : undefined,
    f.categoryId ? eq(table.categoryId, f.categoryId) : undefined,
  ];
}

export async function listExpenses(actor: Actor, f: ListFilters) {
  requireOwner(actor);
  const page = f.page ?? 1;
  const where = and(eq(expenses.businessId, actor.businessId), ...dateRange(expenses, f));
  const [rows, [totals]] = await Promise.all([
    db
      .select({
        id: expenses.id,
        amount: expenses.amount,
        date: expenses.date,
        categoryId: expenses.categoryId,
        categoryName: categories.name,
        description: expenses.description,
        paymentMethod: expenses.paymentMethod,
        hasReceipt: sql<boolean>`${expenses.receiptPath} is not null`.mapWith(Boolean),
        receiptMime: expenses.receiptMime,
        createdByName: user.name,
      })
      .from(expenses)
      .innerJoin(categories, eq(categories.id, expenses.categoryId))
      .leftJoin(user, eq(user.id, expenses.createdBy))
      .where(where)
      .orderBy(desc(expenses.date), desc(expenses.id))
      .limit(LIST_PAGE_SIZE + 1)
      .offset((page - 1) * LIST_PAGE_SIZE),
    db
      .select({
        total: sum(expenses.amount).mapWith(Number),
        n: sql<number>`count(*)`.mapWith(Number),
      })
      .from(expenses)
      .where(where),
  ]);
  return {
    items: rows.slice(0, LIST_PAGE_SIZE),
    hasMore: rows.length > LIST_PAGE_SIZE,
    total: totals?.total ?? 0,
    count: totals?.n ?? 0,
  };
}

// ---------------------------------------------------------------- revenues

/** Owner revenue entry (any date / revenue category). */
export async function createRevenue(actor: Actor, data: RevenueData) {
  requireOwner(actor);
  await requireCategory(actor.businessId, data.categoryId, "revenue");
  const [row] = await db
    .insert(revenues)
    .values({
      businessId: actor.businessId,
      amount: data.amount,
      date: data.date,
      categoryId: data.categoryId,
      source: data.source,
      description: data.description,
      paymentMethod: data.paymentMethod,
      createdBy: actor.id,
    })
    .returning({ id: revenues.id });
  return row.id;
}

async function getOwnRevenue(businessId: number, id: number) {
  const [r] = await db
    .select()
    .from(revenues)
    .where(and(eq(revenues.id, id), eq(revenues.businessId, businessId)));
  return r ?? notFound("Revenue entry");
}

/** Product and quantity of a sale can't be edited (delete and re-record instead). */
export async function updateRevenue(actor: Actor, id: number, data: RevenueData) {
  requireOwner(actor);
  const existing = await getOwnRevenue(actor.businessId, id);
  if (existing.creditSaleId)
    throw new AppError("This entry is a credit payment. Manage it from Customers.");
  if (existing.saleId)
    throw new AppError(`This entry is part of sale #${existing.saleId}. Manage it from Sales.`);
  await requireCategory(actor.businessId, data.categoryId, "revenue");
  await db
    .update(revenues)
    .set({
      amount: data.amount,
      date: data.date,
      categoryId: data.categoryId,
      source: data.source,
      description: data.description,
      paymentMethod: data.paymentMethod,
    })
    .where(eq(revenues.id, existing.id));
}

/** Delete a revenue entry; stock on older single-product sale entries is returned. */
export async function deleteRevenue(actor: Actor, id: number) {
  requireOwner(actor);
  const existing = await getOwnRevenue(actor.businessId, id);
  if (existing.creditSaleId)
    throw new AppError(
      "This entry is linked to a credit sale and can't be deleted. Manage it from Customers.",
    );
  if (existing.saleId)
    throw new AppError(
      `This entry is part of sale #${existing.saleId} and can't be deleted here. Manage it from Sales.`,
    );
  await db.transaction(async (tx) => {
    // the row can only be deleted once, so a double-click can't put the stock back twice
    const gone = await tx
      .delete(revenues)
      .where(eq(revenues.id, existing.id))
      .returning({ id: revenues.id });
    if (gone.length === 0) notFound("Revenue entry");
    if (!existing.productId || !existing.quantity) return;
    await tx
      .update(products)
      .set({ quantity: sql`${products.quantity} + ${existing.quantity}` })
      .where(and(eq(products.id, existing.productId), eq(products.businessId, actor.businessId)));
    await tx.insert(stockMovements).values({
      businessId: actor.businessId,
      productId: existing.productId,
      type: "in",
      quantity: existing.quantity,
      unitCost: Math.round(existing.cost / existing.quantity),
      reason: "adjustment",
      note: `Sale #${existing.id} deleted`,
      refId: existing.id,
      createdBy: actor.id,
    });
  });
  return existing;
}

const revenueColumns = {
  id: revenues.id,
  amount: revenues.amount,
  date: revenues.date,
  categoryId: revenues.categoryId,
  categoryName: categories.name,
  source: revenues.source,
  description: revenues.description,
  paymentMethod: revenues.paymentMethod,
  productId: revenues.productId,
  productName: products.name,
  quantity: revenues.quantity,
  creditSaleId: revenues.creditSaleId,
  saleId: revenues.saleId,
  createdByName: user.name,
  createdAt: revenues.createdAt,
};

export async function listRevenues(actor: Actor, f: ListFilters) {
  requireOwner(actor);
  const page = f.page ?? 1;
  const where = and(eq(revenues.businessId, actor.businessId), ...dateRange(revenues, f));
  const [rows, [totals]] = await Promise.all([
    db
      .select(revenueColumns)
      .from(revenues)
      .innerJoin(categories, eq(categories.id, revenues.categoryId))
      .leftJoin(products, eq(products.id, revenues.productId))
      .leftJoin(user, eq(user.id, revenues.createdBy))
      .where(where)
      .orderBy(desc(revenues.date), desc(revenues.id))
      .limit(LIST_PAGE_SIZE + 1)
      .offset((page - 1) * LIST_PAGE_SIZE),
    db
      .select({
        total: sum(revenues.amount).mapWith(Number),
        n: sql<number>`count(*)`.mapWith(Number),
      })
      .from(revenues)
      .where(where),
  ]);
  return {
    items: rows.slice(0, LIST_PAGE_SIZE),
    hasMore: rows.length > LIST_PAGE_SIZE,
    total: totals?.total ?? 0,
    count: totals?.n ?? 0,
  };
}

/** Products the sale form can pick from, plus low-stock warnings (read-only). */
export async function listSaleProducts(actor: Actor) {
  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      quantity: products.quantity,
      sellingPrice: products.sellingPrice,
      lowStockThreshold: products.lowStockThreshold,
      expiryDate: products.expiryDate,
    })
    .from(products)
    .where(eq(products.businessId, actor.businessId))
    .orderBy(products.name);
  const today = todayISO();
  return {
    products: rows
      .filter((p) => p.quantity > 0)
      .map((p) => ({ ...p, expired: p.expiryDate != null && p.expiryDate < today })),
    lowStock: rows.filter((p) => p.quantity <= p.lowStockThreshold),
  };
}
