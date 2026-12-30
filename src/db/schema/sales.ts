import { index, integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

import { SALE_STATUSES } from "../../domain/sales.ts";
import {
  PAYMENT_METHODS,
  businessId,
  date,
  money,
  timestamp,
  timestamps,
  userRef,
} from "./columns.ts";
import { products } from "./inventory.ts";

/** One checkout at the cashier (a cart of one or more items). */
export const sales = pgTable(
  "sales",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    /** Local business day the sale was rung up (APP_TIMEZONE). */
    date: date("date").notNull(),
    total: money("total").notNull(),
    paymentMethod: text("payment_method", { enum: PAYMENT_METHODS }).notNull().default("cash"),
    status: text("status", { enum: SALE_STATUSES }).notNull().default("paid"),
    customerPhone: text("customer_phone"),
    /** Last SMS error (null when the last send worked). */
    smsError: text("sms_error"),
    smsSentAt: timestamp("sms_sent_at"),
    paidAt: timestamp("paid_at"),
    /** Sent by the till with each cart, so a retried checkout is recorded once. */
    clientKey: text("client_key"),
    createdBy: userRef("created_by").notNull(),
    ...timestamps,
  },
  (t) => [
    index("sales_business_date_idx").on(t.businessId, t.date),
    index("sales_business_status_idx").on(t.businessId, t.status),
    uniqueIndex("sales_business_client_key_idx").on(t.businessId, t.clientKey),
  ],
);

export const saleItems = pgTable(
  "sale_items",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    saleId: integer("sale_id")
      .notNull()
      .references(() => sales.id, { onDelete: "cascade" }),
    /** null = general item without stock */
    productId: integer("product_id").references(() => products.id),
    description: text("description"),
    quantity: integer("quantity").notNull(),
    unitPrice: money("unit_price").notNull(),
    /** Product cost price when the sale was rung up (0 for general items). */
    unitCost: money("unit_cost").notNull().default(0),
    lineTotal: money("line_total").notNull(),
  },
  (t) => [index("sale_items_sale_idx").on(t.saleId)],
);
