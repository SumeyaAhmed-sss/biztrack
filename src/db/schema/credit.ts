import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text } from "drizzle-orm/pg-core";

import {
  PAYMENT_METHODS,
  businessId,
  createdAt,
  date,
  money,
  timestamp,
  timestamps,
  userRef,
} from "./columns.ts";
import { products } from "./inventory.ts";

export const customers = pgTable(
  "customers",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    email: text("email"),
    address: text("address"),
    registeredAt: createdAt("registered_at"),
    /** Archived customers are hidden but their credit history is kept. */
    archivedAt: timestamp("archived_at"),
    ...timestamps,
  },
  (t) => [index("customers_business_name_idx").on(t.businessId, t.name)],
);

export const CREDIT_STATUSES = ["pending", "partial", "paid", "overdue", "deleted"] as const;
export type CreditStatus = (typeof CREDIT_STATUSES)[number];

export const creditSales = pgTable(
  "credit_sales",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    quantity: integer("quantity").notNull(),
    amount: money("amount").notNull(),
    remainingBalance: money("remaining_balance").notNull(),
    /** Cost of the goods given on credit; recognised pro rata as payments come in. */
    cost: money("cost").notNull().default(0),
    dueDate: date("due_date").notNull(),
    status: text("status", { enum: CREDIT_STATUSES }).notNull().default("pending"),
    deletionReason: text("deletion_reason"),
    deletedAt: timestamp("deleted_at"),
    deletedBy: userRef("deleted_by"),
    createdBy: userRef("created_by").notNull(),
    ...timestamps,
  },
  (t) => [
    index("credit_sales_status_due_idx").on(t.businessId, t.status, t.dueDate),
    index("credit_sales_customer_idx").on(t.customerId),
    // Concurrent payments can never take a loan below zero (rolls the transaction back).
    check("credit_sales_remaining_nonneg", sql`remaining_balance >= 0`),
  ],
);

export const creditPayments = pgTable(
  "credit_payments",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    creditSaleId: integer("credit_sale_id")
      .notNull()
      .references(() => creditSales.id),
    amount: money("amount").notNull(),
    /** Date the money was received (may be earlier than when it was entered). */
    date: date("date").notNull(),
    method: text("method", { enum: PAYMENT_METHODS }).notNull(),
    /** set when the payment came through Chapa */
    paymentId: integer("payment_id"),
    createdBy: userRef("created_by"),
    createdAt: createdAt(),
  },
  (t) => [index("credit_payments_sale_idx").on(t.creditSaleId)],
);
