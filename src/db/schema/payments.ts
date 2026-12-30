import { index, integer, jsonb, pgTable, text } from "drizzle-orm/pg-core";

import { businessId, money, timestamps } from "./columns.ts";
import { creditSales } from "./credit.ts";
import { sales } from "./sales.ts";

export const PAYMENT_STATUSES = ["pending", "success", "failed", "refunded"] as const;

/** Online (Chapa) payment log. */
export const payments = pgTable(
  "payments",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    txRef: text("tx_ref").notNull().unique(),
    chapaTxId: text("chapa_tx_id"),
    creditSaleId: integer("credit_sale_id").references(() => creditSales.id),
    /** Cashier cart sale paid by link (telebirr / e-birr). */
    saleId: integer("sale_id").references(() => sales.id),
    amount: money("amount").notNull(),
    currency: text("currency").notNull().default("ETB"),
    status: text("status", { enum: PAYMENT_STATUSES }).notNull().default("pending"),
    paymentMethod: text("payment_method"),
    checkoutUrl: text("checkout_url"),
    rawResponse: jsonb("raw_response"),
    ...timestamps,
  },
  (t) => [index("payments_business_idx").on(t.businessId, t.status)],
);
