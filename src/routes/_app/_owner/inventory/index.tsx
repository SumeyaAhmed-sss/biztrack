import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { differenceInCalendarDays, format, formatDistanceToNowStrict, parseISO } from "date-fns";
import {
  HourglassIcon,
  MoreHorizontalIcon,
  OctagonAlertIcon,
  PackagePlusIcon,
  PlusIcon,
  SearchIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { InventoryPending } from "#/components/loading";
import { Metric, MetricStrip } from "#/components/metric";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { type EditableProduct, ProductDialog } from "#/components/inventory/product-dialog";
import {
  HistoryDialog,
  StockInDialog,
  StockOutDialog,
  type StockProduct,
} from "#/components/inventory/stock-dialogs";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { Input } from "#/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { todayISO } from "#/domain/dates";
import { useMoney } from "#/hooks/use-money";
import { STOCK_KEYS, productsQuery } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { deleteProductFn, listProductsFn } from "#/server/inventory.functions";

export const Route = createFileRoute("/_app/_owner/inventory/")({
  validateSearch: z.object({ q: z.string().max(100).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ q: search.q }),
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(productsQuery(deps.q)),
  head: () => ({ meta: [{ title: "Products · BizTrack" }] }),
  pendingComponent: InventoryPending,
  component: InventoryPage,
});

type Product = Awaited<ReturnType<typeof listProductsFn>>[number];

type StockFlag = "expired" | "out" | "low" | "expiring";

const EXPIRY_SOON_DAYS = 7;

/** Every condition that applies (a product can be low on stock AND expiring). */
function stockFlags(p: Product, today: string): StockFlag[] {
  const flags: StockFlag[] = [];
  const daysToExpiry = p.expiryDate
    ? differenceInCalendarDays(parseISO(p.expiryDate), parseISO(today))
    : null;
  if (p.quantity <= 0) flags.push("out");
  else if (p.quantity <= p.lowStockThreshold) flags.push("low");
  if (daysToExpiry != null && p.quantity > 0) {
    if (daysToExpiry < 0) flags.push("expired");
    else if (daysToExpiry <= EXPIRY_SOON_DAYS) flags.push("expiring");
  }
  return flags;
}

const isUrgent = (f: StockFlag) => f === "expired" || f === "out";

const FLAG_BADGE: Record<StockFlag, { label: string; variant: "danger" | "warning" }> = {
  expired: { label: "Expired", variant: "danger" },
  out: { label: "Out of stock", variant: "danger" },
  low: { label: "Low stock", variant: "warning" },
  expiring: { label: "Expires soon", variant: "warning" },
};

/** "12 days ago" up to ~3 months, then "4 months ago". */
function lastSaleText(d: Date) {
  const days = differenceInCalendarDays(parseISO(todayISO()), parseISO(todayISO(d)));
  if (days === 0) return "Today";
  if (days <= 90) return `${days} day${days === 1 ? "" : "s"} ago`;
  return formatDistanceToNowStrict(d, { addSuffix: true });
}

function InventoryPage() {
  const { q } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data: products } = useSuspenseQuery(productsQuery(q));
  const money = useMoney();
  const qc = useQueryClient();
  const today = todayISO();

  const [search, setSearch] = useState(q ?? "");
  useEffect(() => {
    const t = setTimeout(() => {
      const next = search.trim() || undefined;
      if (next !== q) void navigate({ search: { q: next }, replace: true });
    }, 250);
    return () => clearTimeout(t);
  }, [search, q, navigate]);

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<EditableProduct | null>(null);
  const [stockIn, setStockIn] = useState<StockProduct | null>(null);
  const [stockOut, setStockOut] = useState<StockProduct | null>(null);
  const [historyId, setHistoryId] = useState<number | null>(null);
  const [toDelete, setToDelete] = useState<Product | null>(null);

  const remove = useMutation({
    mutationFn: (id: number) => deleteProductFn({ data: { id } }),
    onSuccess: async () => {
      toast.success("Product deleted");
      setToDelete(null);
      await Promise.all(STOCK_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setToDelete(null);
    },
  });

  const flags = products.map((p) => stockFlags(p, today));
  const needsAttention = flags.filter((f) => f.length > 0).length;
  const stagnantCount = products.filter((p) => p.stagnant).length;
  const valueAtCost = products.reduce((s, p) => s + Math.max(p.quantity, 0) * p.costPrice, 0);
  const valueAtPrice = products.reduce((s, p) => s + Math.max(p.quantity, 0) * p.sellingPrice, 0);

  return (
    <>
      <PageHeader
        title="Products"
        actions={
          <Button onClick={() => setAdding(true)}>
            <PlusIcon /> Add product
          </Button>
        }
      />

      {!q && products.length > 0 && (
        <MetricStrip className="mb-6 lg:grid-cols-3">
          <Metric label="Stock value at cost" value={money(valueAtCost)} />
          <Metric label="Stock value at selling price" value={money(valueAtPrice)} />
          <Metric
            label="Need attention"
            value={
              <span className="figure">
                {needsAttention}
                <span className="text-base font-normal text-muted-foreground">
                  {" "}
                  of {products.length}
                </span>
              </span>
            }
            tone={needsAttention > 0 ? "warning" : undefined}
            action={
              stagnantCount > 0 ? (
                <Link
                  to="/inventory/stagnant"
                  className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                >
                  {stagnantCount} slow-moving
                </Link>
              ) : undefined
            }
          />
        </MetricStrip>
      )}

      <Card className="gap-0 py-0">
        <div className="border-b p-3">
          <div className="relative max-w-sm">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search products"
              aria-label="Search products by name"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <CardContent className="p-0">
          {products.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-8 text-center text-muted-foreground">
              {q ? (
                <p>No products match “{q}”.</p>
              ) : (
                <>
                  <p>No products yet. Add the items you sell to track stock.</p>
                  <Button onClick={() => setAdding(true)}>
                    <PackagePlusIcon /> Add your first product
                  </Button>
                </>
              )}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">In stock</TableHead>
                  <TableHead className="hidden text-right md:table-cell">Cost</TableHead>
                  <TableHead className="text-right">Price</TableHead>
                  <TableHead className="hidden lg:table-cell">Expiry</TableHead>
                  <TableHead className="hidden lg:table-cell">Last sale</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map((p, i) => {
                  const rowFlags = flags[i];
                  return (
                    <TableRow key={p.id}>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-2 font-medium">
                          {p.name}
                          {rowFlags.map((f) => (
                            <Badge key={f} variant={FLAG_BADGE[f].variant}>
                              {isUrgent(f) ? (
                                <OctagonAlertIcon className="size-3" aria-hidden />
                              ) : (
                                <TriangleAlertIcon className="size-3" aria-hidden />
                              )}
                              {FLAG_BADGE[f].label}
                            </Badge>
                          ))}
                          {p.stagnant && (
                            <Badge variant="outline" className="gap-1">
                              <HourglassIcon className="size-3" aria-hidden />
                              {p.stagnant.days}d unsold
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">
                        {p.quantity}
                      </TableCell>
                      <TableCell className="hidden text-right tabular-nums text-muted-foreground md:table-cell">
                        {money(p.costPrice)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {money(p.sellingPrice)}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap lg:table-cell">
                        {p.expiryDate ? format(parseISO(p.expiryDate), "d MMM yyyy") : "—"}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">
                        {p.lastSaleDate ? lastSaleText(p.lastSaleDate) : "Never"}
                      </TableCell>
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Actions for ${p.name}`}
                            >
                              <MoreHorizontalIcon />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setStockIn(p)}>
                              Stock in
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={p.quantity <= 0}
                              onSelect={() => setStockOut(p)}
                            >
                              Stock out
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setHistoryId(p.id)}>
                              History
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => setEditing(p)}>Edit</DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" onSelect={() => setToDelete(p)}>
                              Delete
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <ProductDialog open={adding} onOpenChange={setAdding} />
      <ProductDialog
        open={editing != null}
        onOpenChange={(o) => !o && setEditing(null)}
        product={editing}
      />
      <StockInDialog product={stockIn} onOpenChange={(o) => !o && setStockIn(null)} />
      <StockOutDialog product={stockOut} onOpenChange={(o) => !o && setStockOut(null)} />
      <HistoryDialog productId={historyId} onOpenChange={(o) => !o && setHistoryId(null)} />
      <ConfirmDialog
        open={toDelete != null}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={`Delete "${toDelete?.name}"?`}
        description="Only products that were never sold can be deleted. Its stock history is removed too."
        pending={remove.isPending}
        onConfirm={() => toDelete && remove.mutate(toDelete.id)}
      />
    </>
  );
}
