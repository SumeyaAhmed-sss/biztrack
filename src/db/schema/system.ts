import { index, integer, jsonb, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

import { businesses } from "./business.ts";
import { boolean, createdAt, timestamp, timestamps, updatedAt, userRef } from "./columns.ts";

export const ALERT_TYPES = [
  "low_stock",
  "stagnant_stock",
  "expiry",
  "credit_due",
  "credit_overdue",
  "supplier_due",
  "supplier_overdue",
  "unpaid_sale",
  "recurring_expense",
  "payment",
] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

export const alerts = pgTable(
  "alerts",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: integer("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    type: text("type", { enum: ALERT_TYPES }).notNull(),
    severity: text("severity", { enum: ["info", "warning", "danger"] })
      .notNull()
      .default("info"),
    message: text("message").notNull(),
    /** e.g. "product:12" — used to dedupe alerts per entity */
    entityRef: text("entity_ref").notNull(),
    isRead: boolean("is_read").notNull().default(false),
    dismissedAt: timestamp("dismissed_at"),
    /** stagnant alerts reappear after this time once dismissed */
    snoozeUntil: timestamp("snooze_until"),
    emailedAt: timestamp("emailed_at"),
    ...timestamps,
  },
  (t) => [uniqueIndex("alerts_dedupe_uq").on(t.businessId, t.type, t.entityRef)],
);

export const activityLogs = pgTable(
  "activity_logs",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    businessId: integer("business_id").references(() => businesses.id, { onDelete: "cascade" }),
    actorId: userRef("actor_id"),
    actorRole: text("actor_role"),
    action: text("action").notNull(),
    details: jsonb("details"),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [
    index("activity_logs_business_idx").on(t.businessId, t.createdAt),
    index("activity_logs_actor_idx").on(t.actorId),
  ],
);

export const errorLogs = pgTable(
  "error_logs",
  {
    id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
    level: text("level", { enum: ["error", "warn"] })
      .notNull()
      .default("error"),
    source: text("source"),
    message: text("message").notNull(),
    stack: text("stack"),
    context: jsonb("context"),
    createdAt: createdAt(),
  },
  (t) => [index("error_logs_created_idx").on(t.createdAt)],
);

export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: updatedAt(),
});

export const backups = pgTable("backups", {
  id: integer("id").primaryKey().generatedByDefaultAsIdentity(),
  fileName: text("file_name").notNull(),
  sizeBytes: integer("size_bytes"),
  status: text("status", { enum: ["running", "success", "failed"] }).notNull(),
  trigger: text("trigger", { enum: ["scheduled", "manual", "pre_restore"] }).notNull(),
  error: text("error"),
  createdBy: userRef("created_by"),
  createdAt: timestamps.createdAt,
});
