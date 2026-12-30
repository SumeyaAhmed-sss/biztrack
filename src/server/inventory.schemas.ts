import { z } from "zod";

import { isISODate } from "#/domain/dates";

import { amountSchema, dateSchema } from "./transactions.schemas";

const blankToUndefined = (v: unknown) => (v === "" || v == null ? undefined : v);

const wholeNumber = (label: string, min: number) =>
  z.coerce
    .number({ message: `Enter the ${label}` })
    .int("Whole numbers only")
    .min(min, min === 0 ? "Can't be negative" : `At least ${min}`)
    .max(1_000_000, "That's too many");

export const productSchema = z.object({
  name: z.string().trim().min(2, "Enter the product name").max(255, "Name is too long"),
  costPrice: amountSchema,
  sellingPrice: amountSchema,
  lowStockThreshold: wholeNumber("low-stock level", 0),
  expiryDate: z.preprocess(
    blankToUndefined,
    z.string().refine(isISODate, "Pick a valid date").optional(),
  ),
});
export type ProductData = z.output<typeof productSchema>;

/** New product = product details + opening stock. */
export const newProductSchema = productSchema.and(
  z.object({
    quantity: wholeNumber("opening stock", 0),
    /** Opening stock is recorded as owner capital unless this is false. */
    countAsCapital: z.boolean().optional(),
  }),
);
export type NewProductInput = z.input<typeof newProductSchema>;
export type NewProductData = z.output<typeof newProductSchema>;

/** Select value for "no supplier" / "no purchase" (a select option can't be empty). */
export const NO_SUPPLIER = "none";

export const stockInSchema = z
  .object({
    productId: z.number().int().positive(),
    quantity: wholeNumber("quantity", 1),
    unitCost: amountSchema,
    date: dateSchema,
    recordExpense: z.boolean(),
    supplierId: z.preprocess(
      (v) => (v === NO_SUPPLIER ? undefined : blankToUndefined(v)),
      z.coerce.number().int().positive().optional(),
    ),
    /** Goods taken on credit: owed to the supplier until `dueDate`. */
    payLater: z.boolean().optional(),
    dueDate: z.preprocess(
      blankToUndefined,
      z.string().refine(isISODate, "Pick a valid date").optional(),
    ),
    note: z
      .string()
      .trim()
      .max(500)
      .optional()
      .transform((v) => v || null),
  })
  .superRefine((v, ctx) => {
    if (!v.payLater) return;
    if (!v.supplierId)
      ctx.addIssue({ code: "custom", path: ["supplierId"], message: "Choose who you owe" });
    if (!v.dueDate) ctx.addIssue({ code: "custom", path: ["dueDate"], message: "Pick a due date" });
    else if (v.dueDate < v.date)
      ctx.addIssue({
        code: "custom",
        path: ["dueDate"],
        message: "Due date can't be before the goods arrived",
      });
  });
export type StockInInput = z.input<typeof stockInSchema>;
export type StockInData = z.output<typeof stockInSchema>;

export const STOCK_OUT_REASONS = ["adjustment", "return"] as const;
export const STOCK_OUT_LABELS: Record<(typeof STOCK_OUT_REASONS)[number], string> = {
  adjustment: "Damaged, expired or lost",
  return: "Returned to supplier",
};

export const stockOutSchema = z.object({
  productId: z.number().int().positive(),
  quantity: wholeNumber("quantity", 1),
  reason: z.enum(STOCK_OUT_REASONS),
  /** Returned goods: the purchase they came from. */
  purchaseId: z.preprocess(
    (v) => (v === NO_SUPPLIER ? undefined : blankToUndefined(v)),
    z.coerce.number().int().positive().optional(),
  ),
  note: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => v || null),
});
export type StockOutInput = z.input<typeof stockOutSchema>;
export type StockOutData = z.output<typeof stockOutSchema>;

export const productSearchSchema = z.object({ q: z.string().trim().max(100).optional() });
