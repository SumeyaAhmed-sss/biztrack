import { createFileRoute } from "@tanstack/react-router";

import { AppError } from "#/server/app-error";
import { logError } from "#/server/error-log";
import { streamOf } from "#/server/files";
import { actorFromRequest, httpError } from "#/server/request-actor";
import { getExpenseReceipt } from "#/server/services/transactions";
import { readReceipt } from "#/server/storage";

const EXT: Record<string, string> = { "application/pdf": "pdf", "image/png": "png" };

/** Auth-checked receipt download: only the owner of the expense's business. */
export const Route = createFileRoute("/api/receipts/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const actor = await actorFromRequest(request);
        if (!actor) return httpError(401, "Please sign in.");
        const id = Number(params.id);
        if (!Number.isInteger(id) || id <= 0) return httpError(404, "Not found");

        try {
          const r = await getExpenseReceipt(actor, id);
          const body = await readReceipt(r.path);
          const download = new URL(request.url).searchParams.has("download");
          return new Response(streamOf(body), {
            headers: {
              "Content-Type": r.mime,
              "Content-Length": String(body.byteLength),
              "Content-Disposition": `${download ? "attachment" : "inline"}; filename="receipt-${r.id}-${r.date}.${EXT[r.mime] ?? "jpg"}"`,
              "Cache-Control": "private, max-age=300",
              "X-Content-Type-Options": "nosniff",
              "Content-Security-Policy":
                "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
            },
          });
        } catch (err) {
          if (err instanceof AppError) return httpError(err.status, err.message);
          await logError("api.receipts", err);
          return httpError(404, "Receipt unavailable");
        }
      },
    },
  },
});
