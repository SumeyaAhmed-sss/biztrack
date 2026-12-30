import { createFileRoute } from "@tanstack/react-router";
import { eq } from "drizzle-orm";

import { db } from "#/db";
import { businesses } from "#/db/schema";
import { logActivity } from "#/server/activity";
import { AppError } from "#/server/app-error";
import { logError } from "#/server/error-log";
import { streamOf } from "#/server/files";
import { buildReceiptBundle } from "#/server/pdf/receipt-bundle";
import { actorFromRequest, httpError } from "#/server/request-actor";
import { receiptsForBundle } from "#/server/services/receipts";

/** Merge selected receipts into one PDF: GET /api/receipts/bundle?ids=1,2,3 */
export const Route = createFileRoute("/api/receipts/bundle")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const actor = await actorFromRequest(request);
        if (!actor) return httpError(401, "Please sign in.");
        const raw = new URL(request.url).searchParams.get("ids") ?? "";
        const ids = raw
          .split(",")
          .map((v) => Number(v))
          .filter((n) => Number.isInteger(n) && n > 0);
        try {
          const items = await receiptsForBundle(actor, ids);
          const [b] = await db
            .select({ name: businesses.name, currency: businesses.currency })
            .from(businesses)
            .where(eq(businesses.id, actor.businessId));
          const pdf = await buildReceiptBundle(items, {
            businessName: b.name,
            currency: b.currency,
          });
          await logActivity({ ...actor }, "receipts.bundle_downloaded", { count: items.length });
          return new Response(streamOf(pdf), {
            headers: {
              "Content-Type": "application/pdf",
              "Content-Disposition": `attachment; filename="receipts-${items.length}.pdf"`,
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (err) {
          if (err instanceof AppError) return httpError(err.status, err.message);
          await logError("api.receipts.bundle", err);
          return httpError(500, "Could not build the receipts PDF.");
        }
      },
    },
  },
});
