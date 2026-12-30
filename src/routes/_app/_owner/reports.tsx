import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { DownloadIcon, LightbulbIcon } from "lucide-react";
import { type ReactNode, Suspense } from "react";
import { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { ReportsPending, ReportSkeleton } from "#/components/loading";
import { RevenueExpenseChart } from "#/components/dashboard/revenue-expense-chart";
import { Metric, MetricStrip } from "#/components/metric";
import { BreakdownTable, SortableTable } from "#/components/sortable-table";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select";
import { isISODate, todayISO } from "#/domain/dates";
import { RANGE_PRESETS, type RangePreset, presetRange } from "#/domain/reports";
import { cn } from "cn";
import { useMoney } from "#/hooks/use-money";
import { getReportFn } from "#/server/reports.functions";
import { REPORT_TITLES, REPORT_TYPES, type ReportType } from "#/server/reports.schemas";
import type { ReportOf } from "#/server/services/reports";

const reportQuery = (type: ReportType, from: string, to: string) =>
  queryOptions({
    queryKey: ["reports", type, from, to],
    queryFn: () => getReportFn({ data: { type, from, to } }),
  });

const search = z.object({
  type: z.enum(REPORT_TYPES).optional().catch(undefined),
  from: z.string().refine(isISODate).optional().catch(undefined),
  to: z.string().refine(isISODate).optional().catch(undefined),
});

function resolveRange(s: z.infer<typeof search>) {
  const def = presetRange("this_month", todayISO());
  const from = s.from ?? def.from;
  const to = s.to ?? def.to;
  return from <= to ? { from, to } : { from: to, to: from };
}

export const Route = createFileRoute("/_app/_owner/reports")({
  validateSearch: search,
  loaderDeps: ({ search: s }) => ({ type: s.type ?? "pnl", ...resolveRange(s) }),
  loader: ({ context, deps }) =>
    context.queryClient.ensureQueryData(reportQuery(deps.type, deps.from, deps.to)),
  head: () => ({ meta: [{ title: "Reports · BizTrack" }] }),
  pendingComponent: ReportsPending,
  component: ReportsPage,
});

function ReportsPage() {
  const s = Route.useSearch();
  const type = s.type ?? "pnl";
  const range = resolveRange(s);
  const navigate = useNavigate({ from: Route.fullPath });
  const today = todayISO();
  const activePreset = RANGE_PRESETS.find((p) => {
    const r = presetRange(p.value, today);
    return r.from === range.from && r.to === range.to;
  })?.value;

  const pdfHref = `/api/reports/${type}?from=${range.from}&to=${range.to}`;

  return (
    <>
      <PageHeader
        title="Reports"
        actions={
          <Button asChild>
            <a href={pdfHref} download>
              <DownloadIcon /> Export PDF
            </a>
          </Button>
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Select
          value={type}
          onValueChange={(v) => navigate({ search: (p) => ({ ...p, type: v as ReportType }) })}
        >
          <SelectTrigger className="w-56 font-medium" aria-label="Report">
            <SelectValue>{REPORT_TITLES[type]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {REPORT_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {REPORT_TITLES[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={activePreset ?? "custom"}
          onValueChange={(v) => {
            if (v === "custom") return;
            const r = presetRange(v as RangePreset, today);
            void navigate({ search: (p) => ({ ...p, from: r.from, to: r.to }) });
          }}
        >
          <SelectTrigger className="w-40" aria-label="Period">
            <SelectValue>
              {RANGE_PRESETS.find((p) => p.value === activePreset)?.label ?? "Custom dates"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {RANGE_PRESETS.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
              </SelectItem>
            ))}
            <SelectItem value="custom" disabled>
              Custom dates
            </SelectItem>
          </SelectContent>
        </Select>
        <Input
          id="from"
          type="date"
          aria-label="From"
          className="w-40"
          value={range.from}
          max={range.to}
          onChange={(e) =>
            isISODate(e.target.value) &&
            navigate({ search: (p) => ({ ...p, from: e.target.value, to: range.to }) })
          }
        />
        <span className="text-muted-foreground" aria-hidden>
          to
        </span>
        <Input
          id="to"
          type="date"
          aria-label="To"
          className="w-40"
          value={range.to}
          min={range.from}
          max={today}
          onChange={(e) =>
            isISODate(e.target.value) &&
            navigate({ search: (p) => ({ ...p, from: range.from, to: e.target.value }) })
          }
        />
      </div>

      <Suspense fallback={<ReportSkeleton />}>
        <ReportPreview type={type} from={range.from} to={range.to} />
      </Suspense>
    </>
  );
}

function ReportPreview({ type, from, to }: { type: ReportType; from: string; to: string }) {
  const { data } = useSuspenseQuery(reportQuery(type, from, to));
  return (
    <div className="flex flex-col gap-6">
      {data.type === "pnl" && <PnlPreview r={data} />}
      {data.type === "expenses" && <ExpensesPreview r={data} />}
      {data.type === "revenue" && <RevenuePreview r={data} />}
      {data.type === "products" && <ProductsPreview r={data} />}
    </div>
  );
}

function Tiles({ items }: { items: { label: string; value: string; negative?: boolean }[] }) {
  return (
    <MetricStrip className={items.length >= 4 ? "xl:grid-cols-4" : "lg:grid-cols-3"}>
      {items.map((t) => (
        <Metric
          key={t.label}
          label={t.label}
          value={t.value}
          tone={t.negative ? "negative" : undefined}
        />
      ))}
    </MetricStrip>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** Sales → gross profit → net profit, one line each; totals are bold with a rule above. */
function ProfitStatement({
  rows,
  money,
}: {
  rows: { label: string; value: number; total?: boolean }[];
  money: (cents: number) => string;
}) {
  return (
    <dl className="divide-y text-sm">
      {rows.map((r) => (
        <div
          key={r.label}
          className={cn(
            "flex items-baseline justify-between gap-4 py-2.5",
            r.total && "border-t-2 border-foreground/15 font-semibold",
          )}
        >
          <dt className={r.total ? undefined : "text-muted-foreground"}>{r.label}</dt>
          <dd className={cn("figure text-right", r.total && r.value < 0 && "text-destructive")}>
            {money(r.value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function PnlPreview({ r }: { r: ReportOf<"pnl"> }) {
  const money = useMoney();
  const d = r.data;
  return (
    <>
      <Tiles
        items={[
          { label: "Revenue", value: money(d.totals.revenue) },
          {
            label: "Gross profit",
            value: money(d.totals.grossProfit),
            negative: d.totals.grossProfit < 0,
          },
          {
            label: d.totals.profit < 0 ? "Net loss" : "Net profit",
            value: money(d.totals.profit),
            negative: d.totals.profit < 0,
          },
          { label: "Profit margin", value: d.totals.margin == null ? "—" : `${d.totals.margin}%` },
        ]}
      />
      <Section
        title="Profit statement"
        description={
          d.totals.stockPurchases > 0
            ? `${money(d.totals.stockPurchases)} paid for stock in this period is not an expense: it counts as cost of goods sold when the goods sell.`
            : undefined
        }
      >
        <ProfitStatement
          money={money}
          rows={[
            { label: "Sales", value: d.totals.revenue },
            { label: "Cost of goods sold", value: -d.totals.cogs },
            {
              label: `Gross profit${d.totals.grossMargin == null ? "" : ` (${d.totals.grossMargin}%)`}`,
              value: d.totals.grossProfit,
              total: true,
            },
            { label: "Operating expenses", value: -d.totals.expenses },
            { label: "Damaged, expired or lost stock", value: -d.totals.stockLosses },
            {
              label: d.totals.profit < 0 ? "Net loss" : "Net profit",
              value: d.totals.profit,
              total: true,
            },
          ]}
        />
      </Section>
      <Section title="Weekly trend" description="Costs include goods sold, expenses and losses.">
        <RevenueExpenseChart data={d.weekly} />
      </Section>
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Revenue by category">
          <BreakdownTable rows={d.revenueByCategory} money={money} labelHeader="Category" />
        </Section>
        <Section title="Operating expenses by category">
          <BreakdownTable rows={d.expensesByCategory} money={money} labelHeader="Category" />
        </Section>
      </div>
      <Section
        title="Owner equity"
        description={`${money(d.equity.opening)} at the start → ${money(d.equity.closing)} at the end`}
      >
        <SortableTable
          rows={d.equity.monthly}
          rowKey={(m) => m.key}
          cols={[
            { key: "m", label: "Month", render: (m) => m.label },
            {
              key: "o",
              label: "Opening",
              align: "right",
              className: "hidden md:table-cell",
              render: (m) => money(m.opening),
            },
            {
              key: "c",
              label: "Capital in",
              align: "right",
              className: "hidden sm:table-cell",
              render: (m) => money(m.contributions),
            },
            {
              key: "d",
              label: "Withdrawn",
              align: "right",
              className: "hidden sm:table-cell",
              render: (m) => money(m.drawings),
            },
            { key: "p", label: "Profit", align: "right", render: (m) => money(m.profit) },
            { key: "e", label: "Closing", align: "right", render: (m) => money(m.closing) },
          ]}
        />
      </Section>
      <Section title="Daily sales and costs" description="Costs include the cost of goods sold.">
        <SortableTable
          rows={d.daily}
          rowKey={(x) => x.date}
          empty="No transactions in this period."
          cols={[
            {
              key: "date",
              label: "Date",
              render: (x) => format(parseISO(x.date), "EEE d MMM yyyy"),
              sortValue: (x) => x.date,
            },
            {
              key: "rev",
              label: "Sales",
              align: "right",
              render: (x) => money(x.revenue),
              sortValue: (x) => x.revenue,
            },
            {
              key: "exp",
              label: "Costs",
              align: "right",
              render: (x) => money(x.expenses),
              sortValue: (x) => x.expenses,
            },
            {
              key: "pro",
              label: "Profit",
              align: "right",
              render: (x) => money(x.profit),
              sortValue: (x) => x.profit,
            },
          ]}
        />
      </Section>
    </>
  );
}

function ExpensesPreview({ r }: { r: ReportOf<"expenses"> }) {
  const money = useMoney();
  const d = r.data;
  return (
    <>
      <Tiles
        items={[
          { label: "Total spent", value: money(d.total) },
          { label: "Entries", value: String(d.count) },
          { label: "Categories used", value: String(d.byCategory.length) },
        ]}
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="By category">
          <BreakdownTable rows={d.byCategory} money={money} labelHeader="Category" />
        </Section>
        <Section title="By payment method">
          <BreakdownTable rows={d.byMethod} money={money} labelHeader="Method" />
        </Section>
      </div>
      <Section title="Largest expenses">
        <SortableTable
          rows={d.largest}
          rowKey={(x) => x.id}
          cols={[
            {
              key: "date",
              label: "Date",
              render: (x) => format(parseISO(x.date), "d MMM yyyy"),
              sortValue: (x) => x.date,
            },
            {
              key: "cat",
              label: "Category",
              render: (x) => x.category,
              sortValue: (x) => x.category,
            },
            {
              key: "desc",
              label: "Description",
              className: "hidden md:table-cell max-w-xs truncate",
              render: (x) => x.description,
            },
            {
              key: "amt",
              label: "Amount",
              align: "right",
              render: (x) => money(x.amount),
              sortValue: (x) => x.amount,
            },
          ]}
        />
      </Section>
    </>
  );
}

function RevenuePreview({ r }: { r: ReportOf<"revenue"> }) {
  const money = useMoney();
  const d = r.data;
  return (
    <>
      <Tiles
        items={[
          { label: "Total received", value: money(d.total) },
          { label: "Entries", value: String(d.count) },
          { label: "Sources", value: String(d.bySource.length) },
        ]}
      />
      <Section title="By source">
        <BreakdownTable rows={d.bySource} money={money} labelHeader="Source" />
      </Section>
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="By category">
          <BreakdownTable rows={d.byCategory} money={money} labelHeader="Category" />
        </Section>
        <Section title="By payment method">
          <BreakdownTable rows={d.byMethod} money={money} labelHeader="Method" />
        </Section>
      </div>
    </>
  );
}

function ProductsPreview({ r }: { r: ReportOf<"products"> }) {
  const money = useMoney();
  const d = r.data;
  return (
    <>
      <Tiles
        items={[
          { label: "Items sold", value: String(d.totalSold) },
          { label: "Sales value (cash + credit)", value: money(d.totalValue) },
          { label: "Products", value: String(d.productCount) },
        ]}
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Top sellers">
          <SortableTable
            rows={d.top}
            rowKey={(p) => p.id}
            empty="No product sales in this period."
            cols={[
              { key: "rank", label: "#", render: (p) => d.top.indexOf(p) + 1 },
              { key: "name", label: "Product", render: (p) => p.name, sortValue: (p) => p.name },
              {
                key: "val",
                label: "Sales value",
                align: "right",
                render: (p) => money(p.salesValue),
                sortValue: (p) => p.salesValue,
              },
              {
                key: "qty",
                label: "Qty sold",
                align: "right",
                render: (p) => p.qtySold,
                sortValue: (p) => p.qtySold,
              },
            ]}
          />
        </Section>
        <Section title="Slowest movers">
          <SortableTable
            rows={d.slow}
            rowKey={(p) => p.id}
            empty="No other products."
            cols={[
              { key: "name", label: "Product", render: (p) => p.name, sortValue: (p) => p.name },
              {
                key: "qty",
                label: "Qty sold",
                align: "right",
                render: (p) => p.qtySold,
                sortValue: (p) => p.qtySold,
              },
              {
                key: "days",
                label: "Days since sale",
                align: "right",
                render: (p) => (p.daysSinceLastSale == null ? "Never" : p.daysSinceLastSale),
                sortValue: (p) => p.daysSinceLastSale ?? Number.MAX_SAFE_INTEGER,
              },
              {
                key: "stock",
                label: "In stock",
                align: "right",
                className: "hidden sm:table-cell",
                render: (p) => p.inStock,
                sortValue: (p) => p.inStock,
              },
            ]}
          />
        </Section>
      </div>
      <Section title="Restocking suggestions">
        {d.suggestions.length === 0 ? (
          <p className="text-muted-foreground">Stock levels look fine for current sales.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {d.suggestions.map((x) => (
              <li key={x.name} className="flex gap-2 text-sm">
                <LightbulbIcon
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <span>
                  <strong className="font-medium">{x.name}:</strong> {x.text}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
