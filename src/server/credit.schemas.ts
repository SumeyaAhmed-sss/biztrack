import { z } from "zod";

import { isISODate, todayISO } from "#/domain/dates";

import { FORM_PAYMENT_METHODS, amountSchema, dateSchema } from "./transactions.schemas";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters`)
    .optional()
    .transform((v) => (v ? v : null));

export const customerSchema = z.object({
  name: z.string().trim().min(2, "Enter the customer's name").max(255),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ]{9,15}$/, "Enter a valid phone number, e.g. 0911234567"),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Enter a valid email")
    .optional()
    .or(z.literal(""))
    .transform((v) => (v ? v : null)),
  address: optionalText(500),
});
export type CustomerInput = z.input<typeof customerSchema>;
export type CustomerData = z.output<typeof customerSchema>;

export const creditSaleSchema = z.object({
  customerId: z.coerce.number({ message: "Choose a customer" }).int().positive("Choose a customer"),
  productId: z.coerce.number({ message: "Choose a product" }).int().positive("Choose a product"),
  quantity: z.coerce
    .number({ message: "Enter the quantity" })
    .int("Whole numbers only")
    .positive("At least 1"),
  amount: amountSchema,
  dueDate: z
    .string()
    .refine(isISODate, "Pick a due date")
    .refine((v) => v >= todayISO(), "Due date can't be in the past"),
  note: optionalText(500),
});
export type CreditSaleInput = z.input<typeof creditSaleSchema>;
export type CreditSaleData = z.output<typeof creditSaleSchema>;

export const paymentSchema = z.object({
  creditSaleId: z.number().int().positive(),
  amount: amountSchema,
  method: z.enum(FORM_PAYMENT_METHODS),
  date: dateSchema,
});
export type PaymentInput = z.input<typeof paymentSchema>;
export type PaymentData = z.output<typeof paymentSchema>;

export const deleteLoanSchema = z.object({
  id: z.number().int().positive(),
  reason: z.string().trim().min(3, "Give a reason (at least 3 characters)").max(500),
  returnStock: z.boolean({ message: "Choose what happened to the goods" }),
});

export const CREDIT_STATUS_LABELS = {
  pending: "Unpaid",
  partial: "Partly paid",
  paid: "Paid",
  overdue: "Overdue",
  deleted: "Deleted",
} as const;
