import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { MoreHorizontalIcon, PackagePlusIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "#/components/app-shell";
import { ProfilePending } from "#/components/loading";
import { formatTime } from "#/lib/format";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { ContactCard, Stat } from "#/components/contacts/contact-card";
import { ContactDialog } from "#/components/contacts/contact-dialog";
import {
  type Purchase,
  SupplierPaymentDialog,
} from "#/components/contacts/supplier-payment-dialog";
import { StockInDialog, type StockProduct } from "#/components/inventory/stock-dialogs";
import { ProductPicker } from "#/components/product-picker";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { useMoney } from "#/hooks/use-money";
import { SUPPLIER_KEYS, productsQuery, supplierQuery } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { cn } from "cn";
import { cancelPurchaseFn, deleteSupplierFn } from "#/server/supplier.functions";
import { PAYMENT_METHOD_LABELS } from "#/server/transactions.schemas";

export const Route = createFileRoute("/_app/_owner/suppliers/$supplierId")({
  params: {
    parse: ({ supplierId }) => {
      const id = Number(supplierId);
      if (!Number.isInteger(id) || id <= 0) throw notFound();
      return { supplierId: id };
    },
    stringify: ({ supplierId }) => ({ supplierId: String(supplierId) }),
  },
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(supplierQuery(params.supplierId)),
  head: () => ({ meta: [{ title: "Supplier · BizTrack" }] }),
  pendingComponent: ProfilePending,
  component: SupplierPage,
});

function SupplierPage() {
  const { supplierId } = Route.useParams();
  const { data } = useSuspenseQuery(supplierQuery(supplierId));
  const { supplier, purchases, summary } = data;
  const money = useMoney();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all(SUPPLIER_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));

  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [receiving, setReceiving] = useState<StockProduct | null>(null);
  const { data: products = [] } = useQuery({ ...productsQuery(), enabled: choosing });
  const [paying, setPaying] = useState<Purchase | null>(null);
  const [cancelling, setCancelling] = useState<Purchase | null>(null);

  const remove = useMutation({
    mutationFn: () => deleteSupplierFn({ data: { id: supplier.id } }),
    onSuccess: async (r) => {
      toast.success(r.archived ? "Supplier archived (history kept)" : "Supplier deleted");
      // leave first: this page's supplier may no longer exist
      await navigate({ to: "/contacts", search: { tab: "suppliers" } });
      await refresh();
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setDeleting(false);
    },
  });
  const cancel = useMutation({
    mutationFn: (id: number) => cancelPurchaseFn({ data: { id } }),
    onSuccess: async () => {
      toast.success("Purchase cancelled and stock updated");
      setCancelling(null);
      await refresh();
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setCancelling(null);
    },
  });

  return (
    <>
      <PageHeader
        back={{ to: "/contacts", search: { tab: "suppliers" }, label: "Suppliers" }}
        title={supplier.name}
        description={`Supplier since ${formatTime(supplier.registeredAt, "d MMMM yyyy")}`}
        actions={
          <>
            <Button variant="outline" onClick={() => setEditing(true)}>
              <PencilIcon /> Edit
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() => setDeleting(true)}
              aria-label="Delete supplier"
              title="Delete supplier"
            >
              <Trash2Icon />
            </Button>
            <Button onClick={() => setChoosing(true)}>
              <PackagePlusIcon /> Receive stock
            </Button>
          </>
        }
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <ContactCard contact={supplier} />
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Purchase summary</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
              <Stat label="You owe now" value={money(summary.outstanding)} strong />
              <Stat label="Bought in total" value={money(summary.total)} />
              <Stat label="Paid" value={money(summary.paid)} />
              <Stat label="Purchases" value={String(purchases.length)} />
            </dl>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Purchases</CardTitle>
        </CardHeader>
        <CardContent>
          {purchases.length === 0 ? (
            <p className="py-4 text-center text-muted-foreground">
              No purchases yet. Choose Receive stock when {supplier.name} delivers.
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {purchases.map((p) => (
                <li
                  key={p.id}
                  className={cn(
                    "rounded-lg border p-4",
                    p.dueFlag === "overdue" && "border-destructive/40",
                    p.dueFlag === "due_soon" && "border-warning/40",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">
                          {p.quantity} × {p.productName}
                        </span>
                        <PurchaseBadge purchase={p} />
                      </div>
                      <div className="mt-1 text-sm text-muted-foreground">
                        Received {format(parseISO(p.date), "d MMM yyyy")}
                        {p.dueDate && ` · due ${format(parseISO(p.dueDate), "d MMM yyyy")}`}
                        {p.note && ` · ${p.note}`}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="text-right">
                        <div className="font-semibold tabular-nums">
                          {money(p.remainingBalance > 0 ? p.remainingBalance : p.amount)}
                        </div>
                        {p.remainingBalance > 0 && (
                          <div className="text-xs text-muted-foreground">
                            owed of {money(p.amount)}
                          </div>
                        )}
                      </div>
                      {p.remainingBalance > 0 && (
                        <Button size="sm" onClick={() => setPaying(p)}>
                          Record payment
                        </Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label="Purchase actions">
                            <MoreHorizontalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem variant="destructive" onSelect={() => setCancelling(p)}>
                            Cancel purchase…
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                  {p.payments.length > 0 && (
                    <ul className="mt-3 border-t pt-2 text-sm">
                      {p.payments.map((x) => (
                        <li key={x.id} className="flex justify-between gap-2 py-1">
                          <span className="text-muted-foreground">
                            {format(parseISO(x.date), "d MMM yyyy")} ·{" "}
                            {PAYMENT_METHOD_LABELS[x.method]}
                            {x.byName ? ` · ${x.byName}` : ""}
                          </span>
                          <span className="tabular-nums">−{money(x.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <ContactDialog kind="supplier" open={editing} onOpenChange={setEditing} contact={supplier} />
      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent className="overflow-visible">
          <DialogHeader>
            <DialogTitle>Receive stock from {supplier.name}</DialogTitle>
            <DialogDescription>
              A new product must first be added in{" "}
              <Link to="/inventory" className="underline underline-offset-4">
                Products
              </Link>
              .
            </DialogDescription>
          </DialogHeader>
          <ProductPicker
            autoFocus
            products={products.map((p) => ({
              id: p.id,
              name: p.name,
              hint: `${p.quantity} in stock`,
            }))}
            onPick={(id) => {
              setChoosing(false);
              setReceiving(products.find((p) => p.id === id) ?? null);
            }}
          />
        </DialogContent>
      </Dialog>
      <StockInDialog
        product={receiving}
        supplierId={supplier.id}
        onOpenChange={(o) => !o && setReceiving(null)}
      />
      <SupplierPaymentDialog
        purchase={paying}
        supplierName={supplier.name}
        onOpenChange={(o) => !o && setPaying(null)}
      />
      <ConfirmDialog
        open={cancelling != null}
        onOpenChange={(o) => !o && setCancelling(null)}
        title="Cancel this purchase?"
        description={
          cancelling
            ? `${cancelling.quantity} ${cancelling.productName} will be taken out of stock, and the purchase, its payments and their expenses will be removed. Use this when it was entered by mistake or everything was sent back.`
            : ""
        }
        confirmLabel="Cancel purchase"
        pending={cancel.isPending}
        onConfirm={() => cancelling && cancel.mutate(cancelling.id)}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${supplier.name}?`}
        description={
          purchases.length > 0
            ? "Suppliers with purchases are archived: hidden from your list, but their history stays on record. Suppliers you still owe can't be removed."
            : "This supplier has no purchases and will be removed."
        }
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}

function PurchaseBadge({
  purchase: p,
}: {
  purchase: Purchase & { dueFlag: "overdue" | "due_soon" | null };
}) {
  if (p.remainingBalance <= 0) return <Badge variant="success">Paid</Badge>;
  if (p.dueFlag === "overdue") return <Badge variant="danger">Overdue</Badge>;
  if (p.dueFlag === "due_soon") return <Badge variant="warning">Due soon</Badge>;
  return (
    <Badge variant="neutral">{p.remainingBalance < p.amount ? "Partly paid" : "Unpaid"}</Badge>
  );
}
