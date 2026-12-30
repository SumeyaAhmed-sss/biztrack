import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  HandCoinsIcon,
  LandmarkIcon,
  PlusIcon,
  ShoppingBagIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { DashboardPending } from "#/components/loading";
import { CreditSaleDialog } from "#/components/credit/credit-dialogs";
import { EquityDialog } from "#/components/dashboard/equity-dialog";
import { FirstStepsCard } from "#/components/dashboard/first-steps-card";
import { RevenueExpenseChart } from "#/components/dashboard/revenue-expense-chart";
import { Metric, MetricStrip } from "#/components/metric";
import { ExpenseDialog } from "#/components/transactions/expense-dialog";
import { RevenueDialog } from "#/components/transactions/revenue-dialog";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "#/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "#/components/ui/tabs";
import { percentChange } from "#/domain/dashboard";
import type { Period } from "#/domain/finance";
import { useMoney } from "#/hooks/use-money";
import { alertLink } from "#/lib/alert-link";
import { categoriesQuery } from "#/lib/queries";
import { cn } from "cn";
import { errorMessage } from "#/lib/session";
import { getDashboardFn } from "#/server/dashboard.functions";
import { PERIODS } from "#/server/dashboard.schemas";
import { dismissStagnantFn } from "#/server/inventory.functions";
import type { DashboardAlert, DashboardData } from "#/server/services/dashboard";

const dashboardQuery = (period: Period) =>
  queryOptions({
    queryKey: ["dashboard", period],
    queryFn: () => getDashboardFn({ data: { period } }),
    // Spec: metrics update within 5 s of any transaction change (incl. cashier sales).
    refetchInterval: 5_000,
  });

export const Route = createFileRoute("/_app/_owner/dashboard")({
  validateSearch: z.object({ period: z.enum(PERIODS).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ period: search.period ?? "day" }),
  loader: async ({ context: { queryClient }, deps }) => {
    await queryClient.ensureQueryData(dashboardQuery(deps.period));
  },
  head: () => ({ meta: [{ title: "Home · BizTrack" }] }),
  pendingComponent: DashboardPending,
  component: DashboardPage,
});

const PERIOD_LABEL: Record<Period, { now: string; prev: string; chart: string }> = {
  day: { now: "Today", prev: "yesterday", chart: "Last 7 days" },
  week: { now: "This week", prev: "the same days last week", chart: "Last 8 weeks" },
  month: { now: "This month", prev: "the same days last month", chart: "Last 6 months" },
};

function DashboardPage() {
  const period = Route.useSearch().period ?? "day";
  const navigate = useNavigate({ from: Route.fullPath });
  const { data } = useSuspenseQuery(dashboardQuery(period));
  const { data: cats = [] } = useQuery(categoriesQuery());
  const money = useMoney();
  const [dialog, setDialog] = useState<"expense" | "revenue" | "equity" | "credit" | null>(null);
  const labels = PERIOD_LABEL[period];

  const options = (type: "expense" | "revenue") =>
    cats.filter((c) => c.type === type).map((c) => ({ value: String(c.id), label: c.name }));

  const rangeText =
    data.range.from === data.range.to
      ? format(parseISO(data.range.from), "EEEE d MMMM")
      : `${format(parseISO(data.range.from), "d MMM")} – ${format(parseISO(data.range.to), "d MMM yyyy")}`;

  return (
    <>
      <PageHeader
        title={labels.now}
        description={rangeText}
        actions={
          <>
            <Tabs
              value={period}
              onValueChange={(v) => navigate({ search: { period: v as Period } })}
            >
              <TabsList>
                <TabsTrigger value="day" className="px-3">
                  Day
                </TabsTrigger>
                <TabsTrigger value="week" className="px-3">
                  Week
                </TabsTrigger>
                <TabsTrigger value="month" className="px-3">
                  Month
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <PlusIcon /> Add
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={() => setDialog("expense")}>
                  <ArrowUpRightIcon /> Expense
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog("revenue")}>
                  <ArrowDownLeftIcon /> Revenue
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog("credit")}>
                  <HandCoinsIcon /> Credit sale
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setDialog("equity")}>
                  <LandmarkIcon /> Capital or withdrawal
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button asChild>
              <Link to="/sales">
                <ShoppingBagIcon /> Record sale
              </Link>
            </Button>
          </>
        }
      />

      <FirstStepsCard />

      <MetricStrip className="mb-6 max-xl:[&>*:last-child:nth-child(odd)]:col-span-2 xl:grid-cols-5">
        <Metric
          label="Revenue"
          value={money(data.totals.revenue)}
          hint={
            <Change
              value={percentChange(data.totals.revenue, data.previous.revenue)}
              prev={labels.prev}
            />
          }
        />
        <Metric
          label="Gross profit"
          value={money(data.totals.grossProfit)}
          tone={data.totals.grossProfit < 0 ? "negative" : undefined}
          hint={`After ${money(data.totals.cogs)} cost of goods sold`}
        />
        <Metric
          label="Expenses"
          value={money(data.totals.expenses)}
          hint={
            data.totals.stockPurchases > 0 ? (
              `${money(data.totals.stockPurchases)} spent on stock is not counted here`
            ) : (
              <Change
                value={percentChange(data.totals.expenses, data.previous.expenses)}
                prev={labels.prev}
              />
            )
          }
        />
        <Metric
          label={data.totals.profit < 0 ? "Net loss" : "Net profit"}
          value={money(data.totals.profit)}
          tone={data.totals.profit < 0 ? "negative" : undefined}
          hint={
            <Change
              value={percentChange(data.totals.profit, data.previous.profit)}
              prev={labels.prev}
            />
          }
        />
        <Metric
          label="Owner equity"
          value={money(data.equity.total)}
          hint="Capital plus profit to date"
        />
      </MetricStrip>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle>Revenue and costs</CardTitle>
            <CardDescription>{labels.chart}</CardDescription>
          </CardHeader>
          <CardContent>
            <RevenueExpenseChart data={data.series} />
          </CardContent>
        </Card>

        <AlertsCard alerts={data.alerts} />

        <TopProductsCard products={data.topProducts} period={labels.now} />

        <CreditCard credit={data.credit} />

        <Card className="gap-0 pb-0 xl:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle>Recent transactions</CardTitle>
            <CardAction>
              <Button asChild variant="ghost" size="sm" className="-my-1">
                <Link to="/transactions">View all</Link>
              </Button>
            </CardAction>
          </CardHeader>
          {data.recent.length === 0 ? (
            <p className="border-t px-5 py-8 text-center text-muted-foreground">
              Nothing recorded yet. Record a sale or add an expense and it shows up here.
            </p>
          ) : (
            <ul className="divide-y border-t">
              {data.recent.map((t) => (
                <li key={`${t.type}-${t.id}`} className="flex items-center gap-3 px-5 py-3">
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-lg",
                      t.type === "revenue"
                        ? "bg-success-soft text-success"
                        : "bg-secondary text-muted-foreground",
                    )}
                  >
                    {t.type === "revenue" ? (
                      <ArrowDownLeftIcon className="size-4" aria-label="Money in" />
                    ) : (
                      <ArrowUpRightIcon className="size-4" aria-label="Money out" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{t.category}</div>
                    {t.description && (
                      <div className="truncate text-sm text-muted-foreground">{t.description}</div>
                    )}
                  </div>
                  <div className="hidden w-20 text-sm text-muted-foreground sm:block">
                    {format(parseISO(t.date), "d MMM")}
                  </div>
                  <div
                    className={cn(
                      "figure w-32 text-right font-semibold",
                      t.type === "revenue" && "text-success",
                    )}
                  >
                    {t.type === "revenue" ? "+" : "−"}
                    {money(t.amount)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <ExpenseDialog
        open={dialog === "expense"}
        onOpenChange={(o) => !o && setDialog(null)}
        categories={options("expense")}
      />
      <RevenueDialog
        open={dialog === "revenue"}
        onOpenChange={(o) => !o && setDialog(null)}
        categories={options("revenue")}
      />
      <EquityDialog open={dialog === "equity"} onOpenChange={(o) => !o && setDialog(null)} />
      <CreditSaleDialog open={dialog === "credit"} onOpenChange={(o) => !o && setDialog(null)} />
    </>
  );
}

function Change({ value, prev }: { value: number | null; prev: string }) {
  if (value === null) return <>Nothing to compare for {prev}</>;
  if (Math.abs(value) < 0.5) return <>Same as {prev}</>;
  const up = value > 0;
  const Icon = up ? TrendingUpIcon : TrendingDownIcon;
  const pct = Math.abs(value) > 999 ? "999+" : Math.abs(value).toFixed(0);
  return (
    <span className="inline-flex items-center gap-1">
      <Icon className="size-3.5" aria-hidden />
      <span className="figure font-medium text-foreground">{pct}%</span> {up ? "up" : "down"} on{" "}
      {prev}
    </span>
  );
}

function TopProductsCard({
  products,
  period,
}: {
  products: DashboardData["topProducts"];
  period: string;
}) {
  const money = useMoney();
  const best = products[0]?.salesValue ?? 0;
  return (
    <Card className="gap-0 pb-0">
      <CardHeader className="pb-3">
        <CardTitle>Top selling products</CardTitle>
        <CardDescription>{period}, by sales value</CardDescription>
        <CardAction>
          <Button asChild variant="ghost" size="sm" className="-my-1">
            <Link to="/inventory">All products</Link>
          </Button>
        </CardAction>
      </CardHeader>
      {products.length === 0 ? (
        <p className="border-t px-5 py-8 text-center text-muted-foreground">
          No products sold in this period yet.
        </p>
      ) : (
        <ol className="divide-y border-t">
          {products.map((p, i) => (
            <li key={p.id} className="flex items-center gap-3 px-5 py-3">
              <span className="figure w-4 shrink-0 text-sm text-muted-foreground">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{p.name}</div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-secondary" aria-hidden>
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${best > 0 ? (p.salesValue / best) * 100 : 0}%` }}
                  />
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="figure font-semibold">{money(p.salesValue)}</div>
                <div className="text-xs text-muted-foreground">
                  {p.qtySold} sold · {p.inStock > 0 ? `${p.inStock} left` : "out of stock"}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function CreditCard({ credit }: { credit: DashboardData["credit"] }) {
  const money = useMoney();
  const rows = [
    { label: "Customers owe you", tab: undefined, ...credit.owedToYou },
    { label: "You owe suppliers", tab: "suppliers" as const, ...credit.youOwe },
  ];
  return (
    <Card className="gap-0 self-start pb-0">
      <CardHeader className="pb-3">
        <CardTitle>Credit</CardTitle>
      </CardHeader>
      <ul className="divide-y border-t">
        {rows.map((r) => (
          <li key={r.label}>
            <Link
              to="/contacts"
              search={{ tab: r.tab }}
              className="flex items-center justify-between gap-3 px-5 py-4 hover:bg-secondary/50"
            >
              <div>
                <div className="font-medium">{r.label}</div>
                <div
                  className={cn(
                    "text-sm",
                    r.overdue > 0 ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {r.overdue > 0 ? `${r.overdue} overdue` : "Nothing overdue"}
                </div>
              </div>
              <div className="figure font-semibold">{money(r.total)}</div>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const MAX_ALERTS = 5;

function AlertsCard({ alerts }: { alerts: DashboardAlert[] }) {
  const [showAll, setShowAll] = useState(false);
  const qc = useQueryClient();
  const dismiss = useMutation({
    mutationFn: (id: number) => dismissStagnantFn({ data: { id } }),
    onSuccess: async () => {
      toast.success("Hidden for 7 days");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["dashboard"] }),
        qc.invalidateQueries({ queryKey: ["stagnant"] }),
      ]);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const shown = showAll ? alerts : alerts.slice(0, MAX_ALERTS);
  return (
    <Card className="gap-0 pb-2">
      <CardHeader className="pb-3">
        <CardTitle>Needs attention</CardTitle>
        {alerts.length > 0 && (
          <CardAction>
            <Badge variant="neutral" className="figure">
              {alerts.length}
            </Badge>
          </CardAction>
        )}
      </CardHeader>
      {alerts.length === 0 ? (
        <div className="flex items-center gap-2 border-t px-5 py-6 text-sm text-muted-foreground">
          <CheckCircle2Icon className="size-4 text-success" /> Stock, credit and bills look fine.
        </div>
      ) : (
        <ul className="divide-y border-t">
          {shown.map((a) => (
            <li key={a.ref} className="flex gap-3 px-5 py-3 text-sm">
              <span
                className={cn(
                  "mt-1.5 size-2 shrink-0 rounded-full",
                  a.severity === "danger" ? "bg-destructive" : "bg-warning",
                )}
                role="img"
                aria-label={a.severity === "danger" ? "Urgent" : "Warning"}
              />
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  <Link {...alertLink(a)} className="underline-offset-4 hover:underline">
                    {a.title}
                  </Link>
                </div>
                <div className="text-muted-foreground">{a.detail}</div>
              </div>
              {a.dismissProductId != null && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="-my-1 -mr-2 shrink-0 text-muted-foreground"
                  aria-label={`Hide for 7 days: ${a.title}`}
                  title="Hide for 7 days"
                  disabled={dismiss.isPending}
                  onClick={() => a.dismissProductId != null && dismiss.mutate(a.dismissProductId)}
                >
                  <XIcon />
                </Button>
              )}
            </li>
          ))}
          {alerts.length > MAX_ALERTS && (
            <li className="px-3 pt-1">
              <Button
                variant="ghost"
                size="sm"
                className="w-full"
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll ? "Show fewer" : `Show ${alerts.length - MAX_ALERTS} more`}
              </Button>
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}
