import {
  bigint,
  boolean as pgBoolean,
  date as pgDate,
  integer,
  text,
  timestamp as pgTimestamp,
} from "drizzle-orm/pg-core";

import { businesses } from "./business.ts";

/**
 * Money is stored as integer cents (santim) to avoid floating-point errors.
 * bigint: a 32-bit integer would overflow at about 21 million birr.
 */
export const money = (name: string) => bigint(name, { mode: "number" });

export const businessId = () =>
  integer("business_id")
    .notNull()
    .references(() => businesses.id, { onDelete: "cascade" });

/** Better Auth user id (uuid). */
export const userRef = (name: string) => text(name);

/** UTC instant with millisecond precision (same as a JS Date). */
export const timestamp = (name: string) =>
  pgTimestamp(name, { withTimezone: true, precision: 3, mode: "date" });

export const boolean = (name: string) => pgBoolean(name);

/** Calendar date, read and written as a "YYYY-MM-DD" string. */
export const date = (name: string) => pgDate(name, { mode: "string" });

/** Default "now" both in JS inserts and in raw SQL inserts. */
export const createdAt = (name = "created_at") =>
  timestamp(name)
    .notNull()
    .defaultNow()
    .$defaultFn(() => new Date());

export const updatedAt = (name = "updated_at") =>
  timestamp(name)
    .notNull()
    .defaultNow()
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date());

export const timestamps = {
  createdAt: createdAt(),
  updatedAt: updatedAt(),
};

export const PAYMENT_METHODS = ["cash", "telebirr", "bank_transfer", "card", "chapa"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
