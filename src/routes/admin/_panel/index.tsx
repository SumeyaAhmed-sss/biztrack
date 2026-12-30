import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { PageHeader } from "#/components/app-shell";
import { OverviewPending } from "#/components/loading";
import { Metric, MetricStrip } from "#/components/metric";
import { formatBytes } from "#/lib/format";
import { adminAnalyticsFn } from "#/server/admin.functions";

const analyticsQuery = () =>
  queryOptions({ queryKey: ["admin", "analytics"], queryFn: () => adminAnalyticsFn() });

export const Route = createFileRoute("/admin/_panel/")({
  loader: ({ context }) => context.queryClient.ensureQueryData(analyticsQuery()),
  head: () => ({ meta: [{ title: "Admin · BizTrack" }] }),
  pendingComponent: OverviewPending,
  component: AdminOverview,
});

function AdminOverview() {
  const { data: a } = useSuspenseQuery(analyticsQuery());
  const tiles: { label: string; value: string; note?: string; warn?: boolean }[] = [
    {
      label: "Businesses",
      value: String(a.businesses),
      note: `${a.newBusinesses30d} new in 30 days`,
    },
    {
      label: "Users",
      value: String(a.owners + a.cashiers),
      note: `${a.owners} owners · ${a.cashiers} cashiers`,
    },
    { label: "Active users", value: String(a.activeUsers30d), note: "Signed in within 30 days" },
    { label: "Disabled accounts", value: String(a.disabledUsers) },
    {
      label: "Transactions recorded",
      value: a.transactions.toLocaleString(),
      note: `${a.creditSales.toLocaleString()} credit sales`,
    },
    { label: "Errors (24 h)", value: String(a.errors24h), warn: a.errors24h > 0 },
    { label: "Database", value: formatBytes(a.storage.database) },
    { label: "Receipts on disk", value: formatBytes(a.storage.uploads) },
    { label: "Backups on disk", value: formatBytes(a.storage.backups) },
  ];
  return (
    <>
      <PageHeader
        title="System overview"
        description="Business finances are private and not shown to administrators."
      />
      <MetricStrip className="lg:grid-cols-3">
        {tiles.map((t) => (
          <Metric
            key={t.label}
            label={t.label}
            value={<span className="figure">{t.value}</span>}
            hint={t.note}
            tone={t.warn ? "negative" : undefined}
          />
        ))}
      </MetricStrip>
    </>
  );
}
