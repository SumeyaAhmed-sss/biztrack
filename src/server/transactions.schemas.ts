import { z } from "zod";

import { SALE_STATUSES } from "#/domain/sales";
import { isISODate, todayISO } from "#/domain/dates";
import { toCents } from "#/domain/money";

/** Payment methods offered in forms (spec: Cash, Telebirr, Bank Transfer). */
export const FORM_PAYMENT_METHODS = ["cash", "telebirr", "bank_transfer"] as const;
/** Cashier checkout: cash, or online — a Chapa payment link sent by SMS. */
export const SALE_PAYMENT_METHODS = ["cash", "chapa"] as const;
export type SalePaymentMethod = (typeof SALE_PAYMENT_METHODS)[number];
export const ONLINE_SALE_METHODS: readonly SalePaymentMethod[] = ["chapa"];
export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  telebirr: "Telebirr",
  bank_transfer: "Bank transfer",
  card: "Card",
  chapa: "Online payment",
};

const MAX_CENTS = 10_000_000_000; // 100 million

/** User-entered amount ("1,250.50") → integer cents, must be > 0 (TC-03). */
export const amountSchema = z
  .string()
  .trim()
  .superRefine((v, ctx) => {
    const raw = v.replaceAll(",", "");
    if (raw === "") return ctx.addIssue({ code: "custom", message: "Enter an amount" });
    if (raw.startsWith("-"))
      return ctx.addIssue({ code: "custom", message: "Amount must be more than zero" });
    if (!/^\d+(\.\d{1,2})?$/.test(raw))
      return ctx.addIssue({
        code: "custom",
        message: "Enter a valid amount, e.g. 150 or 150.50",
      });
    const cents = toCents(raw);
    if (cents <= 0) ctx.addIssue({ code: "custom", message: "Amount must be more than zero" });
    if (cents > MAX_CENTS) ctx.addIssue({ code: "custom", message: "Amount is too large" });
  })
  .transform((v) => toCents(v.replaceAll(",", "")));

export const dateSchema = z
  .string()
  .refine(isISODate, "Pick a valid date")
  .refine((v) => v <= todayISO(), "Date can't be in the future");

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep it under ${max} characters`)
    .optional()
    .transform((v) => (v ? v : null));

export const expenseSchema = z.object({
  amount: amountSchema,
  date: dateSchema,
  categoryId: z.coerce.number({ message: "Choose a category" }).int().positive("Choose a category"),
  description: optionalText(1000),
  paymentMethod: z.enum(FORM_PAYMENT_METHODS),
});
export type ExpenseInput = z.input<typeof expenseSchema>;
export type ExpenseData = z.output<typeof expenseSchema>;

export const revenueSchema = z.object({
  amount: amountSchema,
  date: dateSchema,
  categoryId: z.coerce.number({ message: "Choose a category" }).int().positive("Choose a category"),
  source: optionalText(255),
  description: optionalText(1000),
  paymentMethod: z.enum(FORM_PAYMENT_METHODS),
});
export type RevenueInput = z.input<typeof revenueSchema>;
export type RevenueData = z.output<typeof revenueSchema>;

/** Ethiopian mobile: 09…, 07…, +2519…, 2517… (spaces allowed). */
export const ET_MOBILE_RE = /^(\+?251|0)?[79]\d{8}$/;

/**
 * Drop what people type or paste around the digits: spaces, dashes, dots, brackets, and the
 * invisible characters that come along when a number is copied from contacts or a chat.
 */
const stripPhone = (v: string) => v.replace(/[\s\p{Cf}\p{Pd}().]/gu, "");

/** A typed-in mobile number, without its formatting. */
export const phoneSchema = z
  .string()
  .transform(stripPhone)
  .refine((v) => ET_MOBILE_RE.test(v), "Enter a valid mobile number, e.g. 0911 223344");

export const cartItemSchema = z.union([
  z.object({
    productId: z.number().int().positive(),
    quantity: z.number().int("Whole numbers only").positive("At least 1").max(100_000),
  }),
  z.object({
    productId: z.undefined().optional(),
    quantity: z.literal(1).default(1),
    amount: amountSchema,
    description: z.string().trim().min(1, "Describe the item").max(255),
  }),
]);

export const cartSaleSchema = z
  .object({
    items: z.array(cartItemSchema).min(1, "Add at least one item").max(100),
    paymentMethod: z.enum(SALE_PAYMENT_METHODS),
    /** One key per cart: a retried checkout is recorded once. */
    clientKey: z
      .string()
      .regex(/^[0-9a-f-]{32,36}$/)
      .optional(),
    customerPhone: z
      .string()
      .transform((v) => stripPhone(v) || undefined)
      .optional(),
  })
  .superRefine((v, ctx) => {
    if (!ONLINE_SALE_METHODS.includes(v.paymentMethod)) return;
    if (!v.customerPhone)
      ctx.addIssue({
        code: "custom",
        path: ["customerPhone"],
        message: "Enter the customer's phone",
      });
    else if (!ET_MOBILE_RE.test(v.customerPhone))
      ctx.addIssue({
        code: "custom",
        path: ["customerPhone"],
        message: "Enter a valid mobile number, e.g. 0911 223344",
      });
  });
export type CartSaleData = z.output<typeof cartSaleSchema>;

export const salesFiltersSchema = z.object({
  id: z.number().int().positive().optional(),
  from: z.string().refine(isISODate).optional(),
  to: z.string().refine(isISODate).optional(),
  status: z.enum(SALE_STATUSES).optional(),
  page: z.number().int().min(1).default(1),
});
export type SalesFilters = z.input<typeof salesFiltersSchema>;

export const voidSaleSchema = z.object({
  id: z.number().int().positive(),
  reason: z.string().trim().min(3, "Give a reason (at least 3 characters)").max(500),
  returnStock: z.boolean(),
});

export const categorySchema = z.object({
  name: z.string().trim().min(2, "Use at least 2 characters").max(100, "Name is too long"),
  type: z.enum(["expense", "revenue"]),
});

export const listFiltersSchema = z.object({
  from: z.string().refine(isISODate).optional(),
  to: z.string().refine(isISODate).optional(),
  categoryId: z.number().int().positive().optional(),
  page: z.number().int().min(1).default(1),
});
export type ListFilters = z.input<typeof listFiltersSchema>;

export const idSchema = z.object({ id: z.number().int().positive() });
