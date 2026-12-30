import { z } from "zod";

import { amountSchema, dateSchema } from "./transactions.schemas";

export const PERIODS = ["day", "week", "month"] as const;

export const equitySchema = z.object({
  type: z.enum(["contribution", "drawing"]),
  amount: amountSchema,
  date: dateSchema,
  note: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => v || null),
});
export type EquityInput = z.input<typeof equitySchema>;
