import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  MoreHorizontalIcon,
  PaperclipIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { FilteredTablePending } from "#/components/loading";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { type EditableExpense, ExpenseDialog } from "#/components/transactions/expense-dialog";
import { type EditableRevenue, RevenueDialog } from "#/components/transactions/revenue-dialog";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { Input } from "#/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "#/components/ui/tabs";
import { isISODate } from "#/domain/dates";
import { useMoney } from "#/hooks/use-money";
import { MONEY_KEYS, categoriesQuery, expensesQuery, revenuesQuery } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { deleteExpenseFn, deleteRevenueFn } from "#/server/transactions.functions";
import { PAYMENT_METHOD_LABELS } from "#/server/transactions.schemas";

const searchSchema = z.object({
  tab: z.enum(["expenses", "revenue"]).optional(),
  from: z.string().refine(isISODate).optional().catch(undefined),
  to: z.string().refine(isISODate).optional().catch(undefined),
  category: z.number().int().positive().optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
});

export const Route = createFileRoute("/_app/_owner/transactions")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: async ({ context: { queryClient }, deps }) => {
    const filters = {
      from: deps.from,
      to: deps.to,
      categoryId: deps.category,
      page: deps.page ?? 1,
    };
    await Promise.all([
      queryClient.ensureQueryData(categoriesQuery()),
      deps.tab === "revenue"
        ? queryClient.ensureQueryData(revenuesQuery(filters))
        : queryClient.ensureQueryData(expensesQuery(filters)),
    ]);
  },
  head: () => ({ meta: [{ title: "Transactions · BizTrack" }] }),
  pendingComponent: FilteredTablePending,
  component: TransactionsPage,
});

const ALL = "__all";

function TransactionsPage() {
  const search = Route.useSearch();
  const tab = search.tab ?? "expenses";
  const navigate = useNavigate({ from: Route.fullPath });
  const { data: allCategories } = useSuspenseQuery(categoriesQuery());
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [revenueOpen, setRevenueOpen] = useState(false);

  const optionsFor = (type: "expense" | "revenue") =>
    allCategories
      .filter((c) => c.type === type)
      .map((c) => ({ value: String(c.id), label: c.name }));

  const tabCategories = optionsFor(tab === "revenue" ? "revenue" : "expense");

  return (
    <>
      <PageHeader
        title="Transactions"
        actions={
          <>
            <Button variant="outline" onClick={() => setRevenueOpen(true)}>
              <ArrowDownLeftIcon /> Add revenue
            </Button>
            <Button onClick={() => setExpenseOpen(true)}>
              <ArrowUpRightIcon /> Add expense
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Tabs
          value={tab}
          onValueChange={(v) =>
            navigate({
              search: (s) => ({ ...s, tab: v as typeof tab, category: undefined, page: undefined }),
            })
          }
          className="mr-auto"
        >
          <TabsList>
            <TabsTrigger value="expenses" className="px-3">
              Expenses
            </TabsTrigger>
            <TabsTrigger value="revenue" className="px-3">
              Revenue
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Input
          id="from"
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
          id="to"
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
          value={search.category ? String(search.category) : ALL}
          onValueChange={(v) =>
            navigate({
              search: (s) => ({
                ...s,
                category: v === ALL ? undefined : Number(v),
                page: undefined,
              }),
            })
          }
        >
          <SelectTrigger className="w-48" aria-label="Category">
            <SelectValue>
              {tabCategories.find((c) => c.value === String(search.category))?.label ??
                "All categories"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All categories</SelectItem>
            {tabCategories.map((c) => (
              <SelectItem key={c.value} value={c.value}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {(search.from || search.to || search.category) && (
          <Button variant="ghost" asChild>
            <Link from={Route.fullPath} search={{ tab: search.tab }}>
              Clear
            </Link>
          </Button>
        )}
      </div>

      {tab === "revenue" ? (
        <RevenueTable categories={optionsFor("revenue")} />
      ) : (
        <ExpenseTable categories={optionsFor("expense")} />
      )}

      <ExpenseDialog
        open={expenseOpen}
        onOpenChange={setExpenseOpen}
        categories={optionsFor("expense")}
      />
      <RevenueDialog
        open={revenueOpen}
        onOpenChange={setRevenueOpen}
        categories={optionsFor("revenue")}
      />
    </>
  );
}

function useFilters() {
  const s = Route.useSearch();
  return { from: s.from, to: s.to, categoryId: s.category, page: s.page ?? 1 };
}

function Summary({ count, total, label }: { count: number; total: number; label: string }) {
  const money = useMoney();
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b px-5 py-3 text-sm">
      <span className="text-muted-foreground">
        {count} {count === 1 ? "entry" : "entries"}
      </span>
      <span className="text-muted-foreground">
        {label}{" "}
        <strong className="figure ml-1 text-base font-semibold text-foreground">
          {money(total)}
        </strong>
      </span>
    </div>
  );
}

function Pager({ hasMore }: { hasMore: boolean }) {
  const page = Route.useSearch().page ?? 1;
  if (page === 1 && !hasMore) return null;
  return (
    <div className="mt-4 flex justify-end gap-2">
      {page > 1 && (
        <Button variant="outline" asChild>
          <Link from={Route.fullPath} search={(s) => ({ ...s, page: page - 1 })}>
            Previous
          </Link>
        </Button>
      )}
      {hasMore && (
        <Button variant="outline" asChild>
          <Link from={Route.fullPath} search={(s) => ({ ...s, page: page + 1 })}>
            Next
          </Link>
        </Button>
      )}
    </div>
  );
}

const fmtDate = (d: string) => format(parseISO(d), "d MMM yyyy");

/** Full date on wide screens, "17 Nov" on phones so the amount column fits. */
function DateCell({ iso }: { iso: string }) {
  return (
    <>
      <span className="sm:hidden">{format(parseISO(iso), "d MMM")}</span>
      <span className="hidden sm:inline">{fmtDate(iso)}</span>
    </>
  );
}

function useDelete(fn: (id: number) => Promise<unknown>, what: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      toast.success(`${what} deleted`);
      await Promise.all(MONEY_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

function ExpenseTable({ categories }: { categories: { value: string; label: string }[] }) {
  const money = useMoney();
  const { data } = useSuspenseQuery(expensesQuery(useFilters()));
  const [editing, setEditing] = useState<EditableExpense | null>(null);
  const [toDelete, setToDelete] = useState<EditableExpense | null>(null);
  const remove = useDelete((id) => deleteExpenseFn({ data: { id } }), "Expense");

  return (
    <>
      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          <Summary count={data.count} total={data.total} label="Total spent" />
          {data.items.length === 0 ? (
            <p className="p-8 text-center text-muted-foreground">
              No expenses match these filters.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="hidden md:table-cell">Description</TableHead>
                  <TableHead className="hidden sm:table-cell">Paid with</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="whitespace-nowrap">
                      <DateCell iso={e.date} />
                    </TableCell>
                    <TableCell>
                      <span className="flex items-center gap-1.5">
                        {e.categoryName}
                        {e.hasReceipt && (
                          <a
                            href={`/api/receipts/${e.id}`}
                            target="_blank"
                            rel="noreferrer"
                            aria-label="View receipt"
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <PaperclipIcon className="size-3.5" />
                          </a>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="hidden max-w-xs truncate text-muted-foreground md:table-cell">
                      {e.description}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {PAYMENT_METHOD_LABELS[e.paymentMethod]}
                    </TableCell>
                    <TableCell className="figure text-right font-medium">
                      {money(e.amount)}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label="Actions">
                            <MoreHorizontalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setEditing(e)}>Edit</DropdownMenuItem>
                          {e.hasReceipt && (
                            <DropdownMenuItem asChild>
                              <a href={`/api/receipts/${e.id}?download`}>Download receipt</a>
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem variant="destructive" onSelect={() => setToDelete(e)}>
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <Pager hasMore={data.hasMore} />

      <ExpenseDialog
        open={editing != null}
        onOpenChange={(o) => !o && setEditing(null)}
        expense={editing}
        categories={categories}
      />
      <ConfirmDialog
        open={toDelete != null}
        onOpenChange={(o) => !o && setToDelete(null)}
        title="Delete this expense?"
        description={
          toDelete &&
          `${money(toDelete.amount)} on ${fmtDate(toDelete.date)}. Its receipt will be deleted too. This can't be undone.`
        }
        pending={remove.isPending}
        onConfirm={() =>
          toDelete && remove.mutate(toDelete.id, { onSuccess: () => setToDelete(null) })
        }
      />
    </>
  );
}

function RevenueTable({ categories }: { categories: { value: string; label: string }[] }) {
  const money = useMoney();
  const { data } = useSuspenseQuery(revenuesQuery(useFilters()));
  const [editing, setEditing] = useState<EditableRevenue | null>(null);
  const [toDelete, setToDelete] = useState<
    (EditableRevenue & { creditSaleId: number | null }) | null
  >(null);
  const remove = useDelete((id) => deleteRevenueFn({ data: { id } }), "Revenue entry");

  return (
    <>
      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          <Summary count={data.count} total={data.total} label="Total received" />
          {data.items.length === 0 ? (
            <p className="p-8 text-center text-muted-foreground">
              No revenue matches these filters.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="hidden md:table-cell">Details</TableHead>
                  <TableHead className="hidden lg:table-cell">Recorded by</TableHead>
                  <TableHead className="hidden sm:table-cell">Received by</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">
                      <DateCell iso={r.date} />
                    </TableCell>
                    <TableCell>
                      {r.categoryName}
                      {r.creditSaleId && (
                        <Badge variant="neutral" className="ml-2">
                          Credit
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="hidden max-w-xs truncate text-muted-foreground md:table-cell">
                      {[
                        r.productName && `${r.quantity} × ${r.productName}`,
                        r.source,
                        r.description,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground lg:table-cell">
                      {r.createdByName ?? "—"}
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {PAYMENT_METHOD_LABELS[r.paymentMethod]}
                    </TableCell>
                    <TableCell className="figure text-right font-medium">
                      {money(r.amount)}
                    </TableCell>
                    <TableCell>
                      {!r.creditSaleId && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label="Actions">
                              <MoreHorizontalIcon />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {r.saleId ? (
                              <DropdownMenuItem asChild>
                                <Link to="/sales/history" search={{ sale: r.saleId }}>
                                  View sale
                                </Link>
                              </DropdownMenuItem>
                            ) : (
                              <>
                                <DropdownMenuItem onSelect={() => setEditing(r)}>
                                  Edit
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  variant="destructive"
                                  onSelect={() => setToDelete(r)}
                                >
                                  Delete
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <Pager hasMore={data.hasMore} />

      <RevenueDialog
        open={editing != null}
        onOpenChange={(o) => !o && setEditing(null)}
        revenue={editing}
        categories={categories}
      />
      <ConfirmDialog
        open={toDelete != null}
        onOpenChange={(o) => !o && setToDelete(null)}
        title="Delete this revenue entry?"
        description={
          toDelete &&
          `${money(toDelete.amount)} on ${fmtDate(toDelete.date)}.${
            toDelete.productName
              ? ` ${toDelete.quantity} × ${toDelete.productName} will go back into stock.`
              : ""
          } This can't be undone.`
        }
        pending={remove.isPending}
        onConfirm={() =>
          toDelete && remove.mutate(toDelete.id, { onSuccess: () => setToDelete(null) })
        }
      />
    </>
  );
}
