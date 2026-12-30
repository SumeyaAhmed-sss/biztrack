import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { isISODate } from "#/domain/dates";

import { actorOf, ownerMiddleware } from "./middleware";
import { listReceipts } from "./services/receipts";
import { REPORT_TYPES } from "./reports.schemas";
import { getReport } from "./services/reports";

const isoDate = z.string().refine(isISODate, "Pick a valid date");

export const getReportFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(z.object({ type: z.enum(REPORT_TYPES), from: isoDate, to: isoDate }))
  .handler(({ data, context }) =>
    getReport(actorOf(context), data.type, { from: data.from, to: data.to }),
  );

export const listReceiptsFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(
    z.object({
      from: isoDate.optional(),
      to: isoDate.optional(),
      categoryId: z.number().int().positive().optional(),
      page: z.number().int().min(1).default(1),
    }),
  )
  .handler(({ data, context }) => listReceipts(actorOf(context), data));
