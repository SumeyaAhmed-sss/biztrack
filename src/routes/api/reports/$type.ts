import { createFileRoute } from "@tanstack/react-router";

import { isISODate } from "#/domain/dates";
import { logActivity } from "#/server/activity";
import { AppError } from "#/server/app-error";
import { logError } from "#/server/error-log";
import { streamOf } from "#/server/files";
import { renderReportPdf, reportFilename } from "#/server/pdf/report-pdf";
import { actorFromRequest, httpError } from "#/server/request-actor";
import { REPORT_TYPES, type ReportType } from "#/server/reports.schemas";
import { getReport } from "#/server/services/reports";

/**
 * PDF export: GET /api/reports/{pnl|expenses|revenue|products}?from=YYYY-MM-DD&to=YYYY-MM-DD
 * Note: PDFs use built-in Helvetica (Latin only); Ethiopic text would need an
 * embedded font such as Noto Sans Ethiopic.
 */
export const Route = createFileRoute("/api/reports/$type")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const actor = await actorFromRequest(request);
        if (!actor) return httpError(401, "Please sign in.");
        const type = params.type as ReportType;
        if (!REPORT_TYPES.includes(type)) return httpError(404, "Unknown report.");
        const url = new URL(request.url);
        const from = url.searchParams.get("from") ?? "";
        const to = url.searchParams.get("to") ?? "";
        if (!isISODate(from) || !isISODate(to)) return httpError(400, "Invalid date range.");

        try {
          const report = await getReport(actor, type, { from, to });
          const pdf = await renderReportPdf(report);
          await logActivity({ ...actor }, "report.exported", { type, from, to });
          return new Response(streamOf(pdf), {
            headers: {
              "Content-Type": "application/pdf",
              "Content-Length": String(pdf.byteLength),
              "Content-Disposition": `attachment; filename="${reportFilename(report)}"`,
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff",
            },
          });
        } catch (err) {
          if (err instanceof AppError) return httpError(err.status, err.message);
          await logError("api.reports", err);
          return httpError(500, "Could not generate the report.");
        }
      },
    },
  },
});
