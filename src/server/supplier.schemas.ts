import { z } from "zod";

import { customerSchema } from "./credit.schemas";
import { FORM_PAYMENT_METHODS, amountSchema, dateSchema } from "./transactions.schemas";

/** Same contact details as a customer. */
export const supplierSchema = customerSchema.extend({
  name: z.string().trim().min(2, "Enter the supplier's name").max(255),
});
export type SupplierData = z.output<typeof supplierSchema>;

export const supplierPaymentSchema = z.object({
  purchaseId: z.number().int().positive(),
  amount: amountSchema,
  method: z.enum(FORM_PAYMENT_METHODS),
  date: dateSchema,
});
export type SupplierPaymentInput = z.input<typeof supplierPaymentSchema>;
export type SupplierPaymentData = z.output<typeof supplierPaymentSchema>;
