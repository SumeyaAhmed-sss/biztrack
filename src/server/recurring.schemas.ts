import { z } from "zod";

import { isISODate } from "#/domain/dates";

import { FORM_PAYMENT_METHODS, amountSchema } from "./transactions.schemas";

export const RECURRENCE_LABELS = { weekly: "Every week", monthly: "Every month" } as const;

export const recurringSchema = z.object({
  name: z.string().trim().min(2, "Give it a name, e.g. Shop rent").max(255),
  amount: amountSchema,
  categoryId: z.coerce.number({ message: "Choose a category" }).int().positive("Choose a category"),
  recurrence: z.enum(["weekly", "monthly"]),
  nextDueDate: z.string().refine(isISODate, "Pick the next due date"),
});
/** `dueDate`: the occurrence shown to the owner, so a double click acts once. */
export const skipRecurringSchema = z.object({
  id: z.number().int().positive(),
  dueDate: z.string().refine(isISODate),
});
export const recordRecurringSchema = skipRecurringSchema.extend({
  amount: amountSchema,
  paymentMethod: z.enum(FORM_PAYMENT_METHODS),
});
export type RecordRecurringInput = z.input<typeof recordRecurringSchema>;

export type RecurringInput = z.input<typeof recurringSchema>;
export type RecurringData = z.output<typeof recurringSchema>;
