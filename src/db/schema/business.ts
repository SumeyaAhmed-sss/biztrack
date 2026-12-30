import { sql } from "drizzle-orm";
import { boolean, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const businesses = pgTable("businesses", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  name: text("name").notNull(),
  currency: text("currency").notNull().default("ETB"),
  /** Owner receives alert digests by email. */
  emailAlerts: boolean("email_alerts").notNull().default(true),
  /** Alert types the owner turned off. Listing the "off" ones keeps new types on by default. */
  mutedAlerts: text("muted_alerts")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  createdAt: timestamp("created_at", { withTimezone: true, precision: 3, mode: "date" })
    .notNull()
    .defaultNow()
    .$defaultFn(() => new Date()),
  updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3, mode: "date" })
    .notNull()
    .defaultNow()
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),
});
