import { getDate, parseISO } from "date-fns";
import { and, asc, eq } from "drizzle-orm";

import { db } from "#/db";
import { categories, expenses, recurringExpenses } from "#/db/schema";
import type { PaymentMethod } from "#/db/schema/columns";
import { todayISO } from "#/domain/dates";
import { nextDueDate, recurringDue } from "#/domain/recurring";

import { AppError } from "../app-error";
import type { RecurringData } from "../recurring.schemas";
import { type Actor, notFound, requireOwner } from "./actor";
import { requireCategory } from "./categories";

export async function listRecurring(actor: Actor, today = todayISO()) {
  requireOwner(actor);
  const rows = await db
    .select({
      id: recurringExpenses.id,
      name: recurringExpenses.name,
      amount: recurringExpenses.amount,
      categoryId: recurringExpenses.categoryId,
      categoryName: categories.name,
      recurrence: recurringExpenses.recurrence,
      nextDueDate: recurringExpenses.nextDueDate,
      active: recurringExpenses.active,
    })
    .from(recurringExpenses)
    .innerJoin(categories, eq(categories.id, recurringExpenses.categoryId))
    .where(eq(recurringExpenses.businessId, actor.businessId))
    .orderBy(asc(recurringExpenses.nextDueDate));
  return rows
    .map((r) => ({ ...r, due: r.active ? recurringDue(r.nextDueDate, today) : null }))
    .sort((a, b) => Number(b.active) - Number(a.active));
}

async function getOwn(businessId: number, id: number) {
  const [r] = await db
    .select()
    .from(recurringExpenses)
    .where(and(eq(recurringExpenses.id, id), eq(recurringExpenses.businessId, businessId)));
  return r ?? notFound("Recurring expense");
}

const alreadyMoved = () =>
  new AppError("This bill was just recorded or skipped. Check its next due date.", 409);

function requireOccurrence(nextDueDate: string, seen: string | undefined) {
  if (seen && seen !== nextDueDate) throw alreadyMoved();
}

const anchorFor = (data: RecurringData) =>
  data.recurrence === "monthly" ? getDate(parseISO(data.nextDueDate)) : null;

export async function createRecurring(actor: Actor, data: RecurringData) {
  requireOwner(actor);
  await requireCategory(actor.businessId, data.categoryId, "expense");
  const [row] = await db
    .insert(recurringExpenses)
    .values({ ...data, anchorDay: anchorFor(data), businessId: actor.businessId })
    .returning({ id: recurringExpenses.id });
  return row.id;
}

export async function updateRecurring(actor: Actor, id: number, data: RecurringData) {
  requireOwner(actor);
  const r = await getOwn(actor.businessId, id);
  await requireCategory(actor.businessId, data.categoryId, "expense");
  // A bill for the 31st is due 28 Feb; editing its amount then must not move it to the 28th.
  const keepAnchor =
    data.recurrence === "monthly" &&
    r.recurrence === "monthly" &&
    data.nextDueDate === r.nextDueDate;
  await db
    .update(recurringExpenses)
    .set({ ...data, anchorDay: keepAnchor ? r.anchorDay : anchorFor(data) })
    .where(eq(recurringExpenses.id, r.id));
}

export async function setRecurringActive(actor: Actor, id: number, active: boolean) {
  requireOwner(actor);
  const r = await getOwn(actor.businessId, id);
  await db.update(recurringExpenses).set({ active }).where(eq(recurringExpenses.id, r.id));
  return r;
}

/** Past expenses keep their link only as a plain id, so deleting is always safe. */
export async function deleteRecurring(actor: Actor, id: number) {
  requireOwner(actor);
  const r = await getOwn(actor.businessId, id);
  await db.delete(recurringExpenses).where(eq(recurringExpenses.id, r.id));
  return r;
}

/**
 * "Record now": add this occurrence as an expense (dated its due date, or
 * today if that's in the future) and move on to the next due date.
 */
export async function recordRecurring(
  actor: Actor,
  id: number,
  today = todayISO(),
  /** `dueDate`: the occurrence the owner saw, so a double click can't record two. */
  opts: { dueDate?: string; amount?: number; paymentMethod?: PaymentMethod } = {},
) {
  requireOwner(actor);
  const r = await getOwn(actor.businessId, id);
  if (!r.active) throw new AppError("This recurring expense is paused.");
  requireOccurrence(r.nextDueDate, opts.dueDate);
  const date = r.nextDueDate <= today ? r.nextDueDate : today;
  const next = nextDueDate(r.nextDueDate, r.recurrence, r.anchorDay ?? undefined);
  return db.transaction(async (tx) => {
    // Moving the due date on only works once, so a double-click can't record
    // the same occurrence twice.
    const moved = await tx
      .update(recurringExpenses)
      .set({ nextDueDate: next })
      .where(and(eq(recurringExpenses.id, r.id), eq(recurringExpenses.nextDueDate, r.nextDueDate)))
      .returning({ id: recurringExpenses.id });
    if (moved.length === 0) throw alreadyMoved();
    const [e] = await tx
      .insert(expenses)
      .values({
        businessId: actor.businessId,
        amount: opts.amount ?? r.amount,
        date,
        categoryId: r.categoryId,
        description: r.name,
        paymentMethod: opts.paymentMethod ?? "cash",
        recurringExpenseId: r.id,
        createdBy: actor.id,
      })
      .returning({ id: expenses.id });
    return { expenseId: e.id, nextDueDate: next, name: r.name };
  });
}

/** Skip this occurrence (e.g. paid elsewhere) and move to the next due date. */
export async function skipRecurring(actor: Actor, id: number, dueDate?: string) {
  requireOwner(actor);
  const r = await getOwn(actor.businessId, id);
  requireOccurrence(r.nextDueDate, dueDate);
  const next = nextDueDate(r.nextDueDate, r.recurrence, r.anchorDay ?? undefined);
  const moved = await db
    .update(recurringExpenses)
    .set({ nextDueDate: next })
    .where(and(eq(recurringExpenses.id, r.id), eq(recurringExpenses.nextDueDate, r.nextDueDate)))
    .returning({ id: recurringExpenses.id });
  if (moved.length === 0) throw alreadyMoved();
  return { nextDueDate: next, name: r.name };
}
