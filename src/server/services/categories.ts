import { and, asc, count, eq, sql } from "drizzle-orm";

import { type Db, type Tx, db } from "#/db";
import { type CategoryType, categories, expenses, recurringExpenses, revenues } from "#/db/schema";

import { AppError } from "../app-error";
import { type Actor, notFound, requireOwner } from "./actor";

export async function listCategories(businessId: number, type?: CategoryType) {
  const expenseUse = db
    .select({ categoryId: expenses.categoryId, n: count().as("expense_uses") })
    .from(expenses)
    .where(eq(expenses.businessId, businessId))
    .groupBy(expenses.categoryId)
    .as("eu");
  const revenueUse = db
    .select({ categoryId: revenues.categoryId, n: count().as("revenue_uses") })
    .from(revenues)
    .where(eq(revenues.businessId, businessId))
    .groupBy(revenues.categoryId)
    .as("ru");
  const billUse = db
    .select({ categoryId: recurringExpenses.categoryId, n: count().as("bill_uses") })
    .from(recurringExpenses)
    .where(eq(recurringExpenses.businessId, businessId))
    .groupBy(recurringExpenses.categoryId)
    .as("bu");

  return db
    .select({
      id: categories.id,
      name: categories.name,
      type: categories.type,
      isPredefined: categories.isPredefined,
      usage: sql<number>`coalesce(${expenseUse.n}, 0) + coalesce(${revenueUse.n}, 0)`.mapWith(
        Number,
      ),
      /** Recurring bills in this category. */
      bills: sql<number>`coalesce(${billUse.n}, 0)`.mapWith(Number),
    })
    .from(categories)
    .leftJoin(expenseUse, eq(expenseUse.categoryId, categories.id))
    .leftJoin(revenueUse, eq(revenueUse.categoryId, categories.id))
    .leftJoin(billUse, eq(billUse.categoryId, categories.id))
    .where(and(eq(categories.businessId, businessId), type ? eq(categories.type, type) : undefined))
    .orderBy(asc(categories.type), asc(categories.isPredefined), asc(categories.name));
}

async function getOwnCategory(businessId: number, id: number) {
  const [c] = await db
    .select()
    .from(categories)
    .where(and(eq(categories.id, id), eq(categories.businessId, businessId)));
  return c ?? notFound("Category");
}

async function assertNameFree(
  businessId: number,
  name: string,
  type: CategoryType,
  exceptId?: number,
) {
  const [dup] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.businessId, businessId),
        eq(categories.type, type),
        sql`lower(${categories.name}) = ${name.toLowerCase()}`,
      ),
    );
  if (dup && dup.id !== exceptId)
    throw new AppError(`A ${type} category called "${name}" already exists.`);
}

export async function createCategory(actor: Actor, input: { name: string; type: CategoryType }) {
  requireOwner(actor);
  await assertNameFree(actor.businessId, input.name, input.type);
  const [row] = await db
    .insert(categories)
    .values({ businessId: actor.businessId, name: input.name, type: input.type })
    .returning({ id: categories.id });
  return row.id;
}

export async function renameCategory(actor: Actor, id: number, name: string) {
  requireOwner(actor);
  const c = await getOwnCategory(actor.businessId, id);
  if (c.isPredefined) throw new AppError("Built-in categories can't be renamed.");
  await assertNameFree(actor.businessId, name, c.type, c.id);
  await db.update(categories).set({ name }).where(eq(categories.id, c.id));
  return c;
}

export async function deleteCategory(actor: Actor, id: number) {
  requireOwner(actor);
  const c = await getOwnCategory(actor.businessId, id);
  if (c.isPredefined) throw new AppError("Built-in categories can't be deleted.");
  const table = c.type === "expense" ? expenses : revenues;
  const [{ n }] = await db.select({ n: count() }).from(table).where(eq(table.categoryId, c.id));
  if (n > 0)
    throw new AppError(
      `"${c.name}" is used by ${n} transaction${n === 1 ? "" : "s"}. Move them to another category first.`,
    );
  const bills = await db.$count(recurringExpenses, eq(recurringExpenses.categoryId, c.id));
  if (bills > 0)
    throw new AppError(
      `"${c.name}" is used by ${bills} recurring bill${bills === 1 ? "" : "s"}. Move them to another category first.`,
    );
  await db.delete(categories).where(eq(categories.id, c.id));
  return c;
}

/** Resolve a category the actor may use for a transaction of `type`. */
export async function requireCategory(businessId: number, id: number, type: CategoryType) {
  const c = await getOwnCategory(businessId, id);
  if (c.type !== type) throw new AppError(`Choose a ${type} category.`);
  return c;
}

/** The built-in "Sales Income" revenue category (used for quick sales). */
export async function salesIncomeCategoryId(
  businessId: number,
  exec: Db | Tx = db,
): Promise<number> {
  const [c] = await exec
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.businessId, businessId),
        eq(categories.type, "revenue"),
        eq(categories.isPredefined, true),
        eq(categories.name, "Sales Income"),
      ),
    );
  if (!c) throw new AppError("The Sales Income category is missing.", 500);
  return c.id;
}

/** Category of stock purchases and supplier payments. */
export async function inventoryPurchaseCategoryId(businessId: number) {
  const [c] = await db
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.businessId, businessId),
        eq(categories.type, "expense"),
        eq(categories.isPredefined, true),
        eq(categories.name, "Inventory Purchase"),
      ),
    );
  if (!c) throw new AppError("The Inventory Purchase category is missing.", 500);
  return c.id;
}
