import { createFileRoute } from "@tanstack/react-router";

import { AppError } from "#/server/app-error";
import { logError } from "#/server/error-log";
import { confirmPayment, handleWebhook } from "#/server/services/payments";

const json = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

/**
 * Chapa webhook (POST, signed) and callback_url (GET ?trx_ref=…).
 * Both end in confirmPayment(), which trusts only Chapa's verify API.
 * A 2xx stops Chapa's retries, so only real failures return 5xx.
 */
export const Route = createFileRoute("/api/webhooks/chapa")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const raw = await request.text();
        if (raw.length > 64 * 1024) return json(413, { error: "Payload too large" });
        try {
          return json(200, await handleWebhook(raw, request.headers));
        } catch (err) {
          if (err instanceof AppError && err.status < 500)
            return json(err.status, { error: err.message });
          await logError("api.webhooks.chapa", err);
          return json(500, { error: "Temporary error" });
        }
      },
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const txRef = url.searchParams.get("trx_ref") ?? url.searchParams.get("tx_ref");
        if (!txRef) return json(400, { error: "Missing trx_ref" });
        try {
          const r = await confirmPayment(txRef, "callback");
          return json(200, { status: r.status });
        } catch (err) {
          if (err instanceof AppError && err.status < 500)
            return json(err.status, { error: err.message });
          await logError("api.webhooks.chapa.callback", err);
          return json(500, { error: "Temporary error" });
        }
      },
    },
  },
});
