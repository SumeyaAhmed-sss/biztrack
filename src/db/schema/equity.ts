import { index, integer, pgTable, text } from "drizzle-orm/pg-core";

import { businessId, date, money, timestamps, userRef } from "./columns.ts";
import { products } from "./inventory.ts";

export const EQUITY_TYPES = ["contribution", "drawing"] as const;

/** Owner capital put into (contribution) or taken out of (drawing) the business. */
export const equityEntries = pgTable(
  "equity_entries",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: businessId(),
    type: text("type", { enum: EQUITY_TYPES }).notNull(),
    amount: money("amount").notNull(),
    date: date("date").notNull(),
    note: text("note"),
    /** Set for a product's opening stock: removed together with the product. */
    productId: integer("product_id").references(() => products.id, { onDelete: "cascade" }),
    createdBy: userRef("created_by").notNull(),
    ...timestamps,
  },
  (t) => [index("equity_business_date_idx").on(t.businessId, t.date)],
);
