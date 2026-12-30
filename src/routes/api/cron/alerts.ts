import { createFileRoute } from "@tanstack/react-router";

import { runCron } from "#/server/cron";
import { logError } from "#/server/error-log";
import { runAlertJob } from "#/server/services/jobs";

/** Runs once a day (see vercel.json): settle missed online payments, mark overdue loans, email new alerts. */
export const Route = createFileRoute("/api/cron/alerts")({
  server: {
    handlers: {
      GET: ({ request }) =>
        runCron(request, "alerts", async () => {
          const summary = await runAlertJob();
          for (const f of summary.failed)
            await logError("cron.alerts", new Error(f.error), { businessId: f.businessId });
          return summary;
        }),
    },
  },
});
