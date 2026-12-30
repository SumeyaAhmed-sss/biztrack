import { createFileRoute } from "@tanstack/react-router";

import { runCron } from "#/server/cron";
import { runScheduledBackup } from "#/server/services/backup";

/** Daily at 23:00 UTC (02:00 in Ethiopia): scheduled database backup and pruning. */
export const Route = createFileRoute("/api/cron/backup")({
  server: {
    handlers: { GET: ({ request }) => runCron(request, "backup", () => runScheduledBackup()) },
  },
});
