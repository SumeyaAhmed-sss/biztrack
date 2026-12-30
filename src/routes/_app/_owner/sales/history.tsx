import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { FilteredTablePending } from "#/components/loading";
import { SalesTable } from "#/components/sales/sales-table";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select";
import { SALE_STATUSES, type SaleStatus } from "#/domain/sales";
import { isISODate } from "#/domain/dates";
import { useMoney } from "#/hooks/use-money";
import { MONEY_KEYS, salesHistoryQuery } from "#/lib/queries";

const searchSchema = z.object({
  from: z.string().refine(isISODate).optional().catch(undefined),
  to: z.string().refine(isISODate).optional().catch(undefined),
  status: z.enum(SALE_STATUSES).optional().catch(undefined),
  /** Show just this sale (links from Transactions and alerts). */
  sale: z.number().int().positive().optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
});

const filtersOf = (s: z.output<typeof searchSchema>) => ({
  id: s.sale,
  from: s.from,
  to: s.to,
  status: s.status,
  page: s.page ?? 1,
});

export const Route = createFileRoute("/_app/_owner/sales/history")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) =>
    context.queryClient.ensureQueryData(salesHistoryQuery(filtersOf(deps))),
  head: () => ({ meta: [{ title: "Sales history · BizTrack" }] }),
  pendingComponent: FilteredTablePending,
  component: SalesHistoryPage,
});

const ALL = "__all";
const STATUS_LABELS: Record<SaleStatus, string> = {
  paid: "Paid",
  pending: "Unpaid",
  cancelled: "Cancelled",
  refunded: "Voided",
};

function SalesHistoryPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data } = useSuspenseQuery(salesHistoryQuery(filtersOf(search)));
  const money = useMoney();
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all(MONEY_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
  const page = search.page ?? 1;
  const filtered = Boolean(search.from || search.to || search.status || search.sale);

  return (
    <>
      <PageHeader title="Sales history" description="Credit sales are on each customer's page." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {search.sale ? (
          <span className="text-sm text-muted-foreground">Showing sale #{search.sale} only.</span>
        ) : (
          <>
            <Input
              type="date"
              aria-label="From date"
              className="w-40"
              value={search.from ?? ""}
              onChange={(e) =>
                navigate({
                  search: (s) => ({ ...s, from: e.target.value || undefined, page: undefined }),
                })
              }
            />
            <span className="text-muted-foreground" aria-hidden>
              to
            </span>
            <Input
              type="date"
              aria-label="To date"
              className="w-40"
              value={search.to ?? ""}
              onChange={(e) =>
                navigate({
                  search: (s) => ({ ...s, to: e.target.value || undefined, page: undefined }),
                })
              }
            />
            <Select
              value={search.status ?? ALL}
              onValueChange={(v) =>
                navigate({
                  search: (s) => ({
                    ...s,
                    status: v === ALL ? undefined : (v as SaleStatus),
                    page: undefined,
                  }),
                })
              }
            >
              <SelectTrigger className="w-40" aria-label="Status">
                <SelectValue>
                  {search.status ? STATUS_LABELS[search.status] : "All statuses"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All statuses</SelectItem>
                {SALE_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}
        {filtered && (
          <Button variant="ghost" asChild>
            <Link to="/sales/history">{search.sale ? "Show all sales" : "Clear"}</Link>
          </Button>
        )}
      </div>

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-5 py-3 text-sm text-muted-foreground">
            <span>
              {data.count} {data.count === 1 ? "sale" : "sales"}
            </span>
            <span>
              Paid{" "}
              <strong className="figure ml-1 text-base font-semibold text-foreground">
                {money(data.total)}
              </strong>
            </span>
          </div>
          {data.sales.length === 0 ? (
            <p className="p-8 text-center text-muted-foreground">
              {filtered ? "No sales match these filters." : "No sales recorded yet."}
            </p>
          ) : (
            <SalesTable sales={data.sales} canVoid history onChanged={refresh} />
          )}
        </CardContent>
      </Card>

      {(page > 1 || data.hasMore) && (
        <div className="mt-4 flex justify-end gap-2">
          {page > 1 && (
            <Button variant="outline" asChild>
              <Link from={Route.fullPath} search={(s) => ({ ...s, page: page - 1 })}>
                Previous
              </Link>
            </Button>
          )}
          {data.hasMore && (
            <Button variant="outline" asChild>
              <Link from={Route.fullPath} search={(s) => ({ ...s, page: page + 1 })}>
                Next
              </Link>
            </Button>
          )}
        </div>
      )}
    </>
  );
}
