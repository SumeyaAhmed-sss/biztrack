import { index, integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

import {
  PAYMENT_METHODS,
  boolean,
  businessId,
  date,
  money,
  timestamps,
  userRef,
} from "./columns.ts";
import { creditSales } from "./credit.ts";
import { products } from "./inventory.ts";
import { sales } from "./sales.ts";

export const CATEGORY_TYPES = ["expense", "revenue"] as const;
export type CategoryType = (typeof CATEGORY_TYPES)[number];

export const PREDEFINED_CATEGORIES: { name: string; type: CategoryType }[] = [
  { name: "Rent", type: "expense" },
  { name: "Utilities", type: "expense" },
  { name: "Inventory Purchase", type: "expense" },
  { name: "Wages", type: "expense" },
  { name: "Transport", type: "expense" },
  { name: "Sales Income", type: "revenue" },
];

export const categories = pgTable(
  "categories",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    name: text("name").notNull(),
    type: text("type", { enum: CATEGORY_TYPES }).notNull(),
    isPredefined: boolean("is_predefined").notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex("categories_business_name_type_uq").on(t.businessId, t.name, t.type)],
);

export const expenses = pgTable(
  "expenses",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    amount: money("amount").notNull(),
    date: date("date").notNull(),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id),
    description: text("description"),
    paymentMethod: text("payment_method", { enum: PAYMENT_METHODS }).notNull().default("cash"),
    receiptPath: text("receipt_path"),
    receiptMime: text("receipt_mime"),
    recurringExpenseId: integer("recurring_expense_id"),
    /**
     * Paid for goods that went into tracked stock (stock-in). Not an operating
     * expense: the cost reaches profit as cost of goods sold when they sell.
     */
    isStockPurchase: boolean("is_stock_purchase").notNull().default(false),
    createdBy: userRef("created_by").notNull(),
    ...timestamps,
  },
  (t) => [index("expenses_business_date_idx").on(t.businessId, t.date)],
);

export const revenues = pgTable(
  "revenues",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    amount: money("amount").notNull(),
    date: date("date").notNull(),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id),
    source: text("source"),
    description: text("description"),
    paymentMethod: text("payment_method", { enum: PAYMENT_METHODS }).notNull().default("cash"),
    productId: integer("product_id").references(() => products.id),
    quantity: integer("quantity"),
    creditSaleId: integer("credit_sale_id").references(() => creditSales.id),
    saleId: integer("sale_id").references(() => sales.id),
    /** Cost of the goods this revenue paid for (cost of goods sold). */
    cost: money("cost").notNull().default(0),
    createdBy: userRef("created_by").notNull(),
    ...timestamps,
  },
  (t) => [
    index("revenues_business_date_idx").on(t.businessId, t.date),
    index("revenues_product_idx").on(t.productId),
  ],
);

export const RECURRENCE = ["weekly", "monthly"] as const;

export const recurringExpenses = pgTable("recurring_expenses", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  businessId: businessId(),
  name: text("name").notNull(),
  amount: money("amount").notNull(),
  categoryId: integer("category_id")
    .notNull()
    .references(() => categories.id),
  recurrence: text("recurrence", { enum: RECURRENCE }).notNull(),
  nextDueDate: date("next_due_date").notNull(),
  /** Day of month monthly bills fall on (keeps the 31st after short months). */
  anchorDay: integer("anchor_day"),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});
