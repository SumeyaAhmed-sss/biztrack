import { createServerFn } from "@tanstack/react-start";

import { logActivity } from "./activity";
import { AppError } from "./app-error";
import { actorOf, ownerMiddleware } from "./middleware";
import * as tx from "./services/transactions";
import { deleteReceipt, saveReceipt } from "./storage";
import {
  type ExpenseData,
  expenseSchema,
  idSchema,
  listFiltersSchema,
  revenueSchema,
} from "./transactions.schemas";

/**
 * Expense forms are sent as FormData: `payload` (JSON of the form values),
 * optional `receipt` file, optional `id` and `removeReceipt` for edits.
 */
type ExpenseForm = {
  id: number | null;
  data: ExpenseData;
  receipt: File | null;
  removeReceipt: boolean;
};

function parseExpenseForm(input: unknown): ExpenseForm {
  if (!(input instanceof FormData)) throw new AppError("Invalid form submission.");
  const raw = input.get("payload");
  if (typeof raw !== "string") throw new AppError("Invalid form submission.");
  const parsed = expenseSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new AppError(parsed.error.issues[0]?.message ?? "Invalid expense.");
  const file = input.get("receipt");
  const id = input.get("id");
  return {
    id: typeof id === "string" && /^\d+$/.test(id) ? Number(id) : null,
    data: parsed.data,
    receipt: file instanceof File && file.size > 0 ? file : null,
    removeReceipt: input.get("removeReceipt") === "true",
  };
}

// ---------------------------------------------------------------- expenses

export const listExpensesFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(listFiltersSchema)
  .handler(({ data, context }) => tx.listExpenses(actorOf(context), data));

export const saveExpenseFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(parseExpenseForm)
  .handler(async ({ data: form, context }) => {
    const actor = actorOf(context);
    const receipt = form.receipt ? await saveReceipt(actor.businessId, form.receipt) : null;
    try {
      if (form.id == null) {
        const id = await tx.createExpense(actor, form.data, receipt);
        await logActivity(context.user, "expense.created", {
          id,
          amount: form.data.amount,
          receipt: receipt != null,
        });
        return { id };
      }
      const { obsoleteReceipt } = await tx.updateExpense(
        actor,
        form.id,
        form.data,
        receipt ?? (form.removeReceipt ? "remove" : undefined),
      );
      await deleteReceipt(obsoleteReceipt);
      await logActivity(context.user, "expense.updated", {
        id: form.id,
        amount: form.data.amount,
      });
      return { id: form.id };
    } catch (err) {
      // don't leave orphan files behind when the DB write fails
      await deleteReceipt(receipt?.path);
      throw err;
    }
  });

export const deleteExpenseFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const e = await tx.deleteExpense(actorOf(context), data.id);
    await deleteReceipt(e.receiptPath);
    await logActivity(context.user, "expense.deleted", {
      id: e.id,
      amount: e.amount,
      date: e.date,
    });
  });

// ---------------------------------------------------------------- revenues

export const listRevenuesFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(listFiltersSchema)
  .handler(({ data, context }) => tx.listRevenues(actorOf(context), data));

export const createRevenueFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(revenueSchema)
  .handler(async ({ data, context }) => {
    const id = await tx.createRevenue(actorOf(context), data);
    await logActivity(context.user, "revenue.created", { id, amount: data.amount });
    return { id };
  });

export const updateRevenueFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(revenueSchema.extend(idSchema.shape))
  .handler(async ({ data, context }) => {
    const { id, ...values } = data;
    await tx.updateRevenue(actorOf(context), id, values);
    await logActivity(context.user, "revenue.updated", { id, amount: values.amount });
  });

export const deleteRevenueFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const r = await tx.deleteRevenue(actorOf(context), data.id);
    await logActivity(context.user, "revenue.deleted", {
      id: r.id,
      amount: r.amount,
      date: r.date,
    });
  });
