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
import { expenses } from "./transactions.ts";

export const suppliers = pgTable(
  "suppliers",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    email: text("email"),
    address: text("address"),
    registeredAt: createdAt("registered_at"),
    /** Archived suppliers are hidden but their purchase history is kept. */
    archivedAt: timestamp("archived_at"),
    ...timestamps,
  },
  (t) => [index("suppliers_business_name_idx").on(t.businessId, t.name)],
);

/** Stock received from a supplier, paid on the spot or owed until `dueDate`. */
export const supplierPurchases = pgTable(
  "supplier_purchases",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    supplierId: integer("supplier_id")
      .notNull()
      .references(() => suppliers.id),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    quantity: integer("quantity").notNull(),
    amount: money("amount").notNull(),
    /** What you still owe the supplier for these goods. */
    remainingBalance: money("remaining_balance").notNull(),
    /** Date the goods were received. */
    date: date("date").notNull(),
    /** null = paid on the spot */
    dueDate: date("due_date"),
    note: text("note"),
    createdBy: userRef("created_by").notNull(),
    ...timestamps,
  },
  (t) => [
    index("supplier_purchases_supplier_idx").on(t.supplierId),
    index("supplier_purchases_business_due_idx").on(t.businessId, t.dueDate),
    check("supplier_purchases_remaining_nonneg", sql`remaining_balance >= 0`),
  ],
);

/** Money paid to a supplier. Each payment is also an Inventory Purchase expense. */
export const supplierPayments = pgTable(
  "supplier_payments",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    purchaseId: integer("purchase_id")
      .notNull()
      .references(() => supplierPurchases.id),
    expenseId: integer("expense_id")
      .notNull()
      .references(() => expenses.id),
    amount: money("amount").notNull(),
    date: date("date").notNull(),
    method: text("method", { enum: PAYMENT_METHODS }).notNull(),
    createdBy: userRef("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("supplier_payments_purchase_idx").on(t.purchaseId),
    index("supplier_payments_expense_idx").on(t.expenseId),
  ],
);
