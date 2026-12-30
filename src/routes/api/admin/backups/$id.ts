import { createFileRoute } from "@tanstack/react-router";

import { auth } from "#/lib/auth";
import { logActivity } from "#/server/activity";
import { AppError } from "#/server/app-error";
import { httpError } from "#/server/request-actor";
import { openBackupFile } from "#/server/services/backup";

/** Admin-only backup download (for keeping an off-site copy). */
export const Route = createFileRoute("/api/admin/backups/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const s = await auth.api.getSession({ headers: request.headers });
        if (!s || s.user.banned || s.user.role !== "admin")
          return httpError(403, "Administrators only.");
        try {
          const b = await openBackupFile(Number(params.id));
          await logActivity(
            { id: s.user.id, role: "admin", businessId: null },
            "admin.backup_downloaded",
            {
              id: b.id,
            },
          );
          return new Response(b.body, {
            headers: {
              "Content-Type": "application/gzip",
              "Content-Length": String(b.size),
              "Content-Disposition": `attachment; filename="${b.fileName}"`,
              "Cache-Control": "no-store",
            },
          });
        } catch (err) {
          if (err instanceof AppError) return httpError(err.status, err.message);
          throw err;
        }
      },
    },
  },
});
