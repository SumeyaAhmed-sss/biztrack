import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text } from "drizzle-orm/pg-core";

import { businessId, createdAt, date, money, timestamp, timestamps, userRef } from "./columns.ts";

export const products = pgTable(
  "products",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    name: text("name").notNull(),
    quantity: integer("quantity").notNull().default(0),
    costPrice: money("cost_price").notNull(),
    sellingPrice: money("selling_price").notNull(),
    lowStockThreshold: integer("low_stock_threshold").notNull().default(5),
    expiryDate: date("expiry_date"),
    lastSaleDate: timestamp("last_sale_date"),
    ...timestamps,
  },
  (t) => [
    index("products_business_name_idx").on(t.businessId, t.name),
    // Two sales racing for the last item: a last line of defence behind the row lock.
    check("products_quantity_nonneg", sql`quantity >= 0`),
  ],
);

export const STOCK_MOVEMENT_TYPES = ["in", "out"] as const;
export const STOCK_MOVEMENT_REASONS = [
  "purchase",
  "sale",
  "credit_sale",
  "adjustment",
  "return",
] as const;

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    productId: integer("product_id")
      .notNull()
      .references(() => products.id),
    type: text("type", { enum: STOCK_MOVEMENT_TYPES }).notNull(),
    quantity: integer("quantity").notNull(),
    /** Cost price per unit at the time of the movement. */
    unitCost: money("unit_cost"),
    reason: text("reason", { enum: STOCK_MOVEMENT_REASONS }).notNull(),
    note: text("note"),
    /** id of the revenue / credit sale that caused this movement, if any */
    refId: integer("ref_id"),
    createdBy: userRef("created_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("stock_movements_product_idx").on(t.productId, t.createdAt)],
);
