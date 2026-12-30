import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { HandCoinsIcon, MoreHorizontalIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "#/components/app-shell";
import { ProfilePending } from "#/components/loading";
import { formatTime } from "#/lib/format";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { ContactCard, Stat } from "#/components/contacts/contact-card";
import { ContactDialog } from "#/components/contacts/contact-dialog";
import {
  CreditSaleDialog,
  DeleteLoanDialog,
  type PayableLoan,
  PaymentDialog,
} from "#/components/credit/credit-dialogs";
import { CreditStatusBadge } from "#/components/credit/credit-status-badge";
import { PaymentLinkDialog } from "#/components/payments/payment-link-dialog";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { useMoney } from "#/hooks/use-money";
import { CREDIT_KEYS, customerQuery } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { cn } from "cn";
import { deleteCustomerFn, undoPaymentFn } from "#/server/credit.functions";
import { PAYMENT_METHOD_LABELS } from "#/server/transactions.schemas";

export const Route = createFileRoute("/_app/_owner/customers/$customerId")({
  params: {
    parse: ({ customerId }) => {
      const id = Number(customerId);
      if (!Number.isInteger(id) || id <= 0) throw notFound();
      return { customerId: id };
    },
    stringify: ({ customerId }) => ({ customerId: String(customerId) }),
  },
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(customerQuery(params.customerId)),
  head: () => ({ meta: [{ title: "Customer · BizTrack" }] }),
  pendingComponent: ProfilePending,
  component: CustomerPage,
});

const RATING: Record<
  string,
  { label: string; variant: "neutral" | "success" | "warning" | "danger" }
> = {
  new: { label: "No history yet", variant: "neutral" },
  good: { label: "Pays on time", variant: "success" },
  watch: { label: "Sometimes late", variant: "warning" },
  risky: { label: "Has overdue debt", variant: "danger" },
};

function CustomerPage() {
  const { customerId } = Route.useParams();
  const { data } = useSuspenseQuery(customerQuery(customerId));
  const { customer, loans, behavior } = data;
  const money = useMoney();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [editing, setEditing] = useState(false);
  const [selling, setSelling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [paying, setPaying] = useState<PayableLoan | null>(null);
  const [deletingLoan, setDeletingLoan] = useState<PayableLoan | null>(null);
  const [undoing, setUndoing] = useState<{ id: number; amount: number } | null>(null);
  const [linking, setLinking] = useState<PayableLoan | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);

  const removeCustomer = useMutation({
    mutationFn: () => deleteCustomerFn({ data: { id: customer.id } }),
    onSuccess: async (r) => {
      toast.success(r.archived ? "Customer archived (history kept)" : "Customer deleted");
      await Promise.all(CREDIT_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
      await navigate({ to: "/contacts" });
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setDeleting(false);
    },
  });

  const undo = useMutation({
    mutationFn: (id: number) => undoPaymentFn({ data: { id } }),
    onSuccess: async (r) => {
      toast.success(`Payment undone. ${money(r.remainingBalance)} is owed again.`);
      await Promise.all(CREDIT_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setUndoing(null),
  });

  const visibleLoans = showDeleted ? loans : loans.filter((l) => l.status !== "deleted");
  const deletedCount = loans.length - loans.filter((l) => l.status !== "deleted").length;
  const rating = RATING[behavior.rating];

  return (
    <>
      <PageHeader
        back={{ to: "/contacts", label: "Customers" }}
        title={customer.name}
        description={`Customer since ${formatTime(customer.registeredAt, "d MMMM yyyy")}`}
        actions={
          <>
            <Button variant="outline" onClick={() => setEditing(true)}>
              <PencilIcon /> Edit
            </Button>
            <Button
              variant="outline"
              size="icon"
              onClick={() => setDeleting(true)}
              aria-label="Delete customer"
              title="Delete customer"
            >
              <Trash2Icon />
            </Button>
            <Button onClick={() => setSelling(true)}>
              <HandCoinsIcon /> New credit sale
            </Button>
          </>
        }
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <ContactCard contact={customer} />
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Credit summary</CardTitle>
            <CardAction>
              <Badge variant={rating.variant}>{rating.label}</Badge>
            </CardAction>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-4">
              <Stat label="Owes now" value={money(behavior.outstanding)} strong />
              <Stat label="Borrowed in total" value={money(behavior.totalBorrowed)} />
              <Stat label="Paid back" value={money(behavior.totalPaid)} />
              <Stat label="Loans" value={String(behavior.loans)} />
              <Stat label="Paid on time" value={String(behavior.paidOnTime)} />
              <Stat label="Paid late" value={String(behavior.paidLate)} />
              <Stat label="Overdue now" value={String(behavior.overdueNow)} />
            </dl>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Loans</CardTitle>
          {deletedCount > 0 && (
            <CardAction>
              <Button variant="ghost" size="sm" onClick={() => setShowDeleted((v) => !v)}>
                {showDeleted ? "Hide deleted" : `Show deleted (${deletedCount})`}
              </Button>
            </CardAction>
          )}
        </CardHeader>
        <CardContent>
          {visibleLoans.length === 0 ? (
            <p className="py-4 text-center text-muted-foreground">
              {deletedCount > 0 ? "No active loans." : "No loans yet."}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {visibleLoans.map((l) => {
                const open = l.status !== "paid" && l.status !== "deleted";
                return (
                  <li
                    key={l.id}
                    className={cn(
                      "rounded-lg border p-4",
                      l.dueFlag === "overdue" && "border-destructive/40",
                      l.dueFlag === "due_soon" && "border-warning/40",
                      l.status === "deleted" && "opacity-70",
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">
                            {l.quantity} × {l.productName}
                          </span>
                          <CreditStatusBadge status={l.status} />
                        </div>
                        <div className="mt-1 text-sm text-muted-foreground">
                          Taken {formatTime(l.createdAt, "d MMM yyyy")} · due{" "}
                          {format(parseISO(l.dueDate), "d MMM yyyy")}
                          {l.paidOn && ` · paid off ${format(parseISO(l.paidOn), "d MMM yyyy")}`}
                        </div>
                        {l.status === "deleted" && l.deletionReason && (
                          <div className="mt-1 text-sm">
                            Deleted{l.deletedAt ? ` ${formatTime(l.deletedAt, "d MMM yyyy")}` : ""}:{" "}
                            {l.deletionReason}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="text-right">
                          <div className="font-semibold tabular-nums">
                            {money(l.remainingBalance)}
                          </div>
                          <div className="text-xs text-muted-foreground">of {money(l.amount)}</div>
                        </div>
                        {open && (
                          <>
                            <Button size="sm" onClick={() => setPaying(l)}>
                              Record payment
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" aria-label="Loan actions">
                                  <MoreHorizontalIcon />
                                </Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onSelect={() => setLinking(l)}>
                                  Online payment link…
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  variant="destructive"
                                  onSelect={() => setDeletingLoan(l)}
                                >
                                  Delete loan…
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </>
                        )}
                      </div>
                    </div>
                    {l.payments.length > 0 && (
                      <ul className="mt-3 border-t pt-2 text-sm">
                        {l.payments.map((p) => (
                          <li key={p.id} className="flex items-center justify-between gap-2 py-1">
                            <span className="text-muted-foreground">
                              {format(parseISO(p.date), "d MMM yyyy")} ·{" "}
                              {PAYMENT_METHOD_LABELS[p.method]}
                              {p.byName ? ` · ${p.byName}` : ""}
                            </span>
                            <span className="flex items-center gap-1">
                              <span className="tabular-nums">+{money(p.amount)}</span>
                              {/* online payments are undone from Online payments, once refunded */}
                              {l.status !== "deleted" && !p.paymentId && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="text-muted-foreground"
                                  onClick={() => setUndoing(p)}
                                >
                                  Undo
                                </Button>
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <ContactDialog kind="customer" open={editing} onOpenChange={setEditing} contact={customer} />
      <CreditSaleDialog open={selling} onOpenChange={setSelling} customerId={customer.id} />
      <PaymentDialog
        loan={paying}
        customerName={customer.name}
        onOpenChange={(o) => !o && setPaying(null)}
      />
      <DeleteLoanDialog loan={deletingLoan} onOpenChange={(o) => !o && setDeletingLoan(null)} />
      <PaymentLinkDialog
        loan={linking}
        customer={{ name: customer.name, email: customer.email }}
        onOpenChange={(o) => !o && setLinking(null)}
      />
      <ConfirmDialog
        open={undoing != null}
        onOpenChange={(o) => !o && setUndoing(null)}
        title="Undo this payment?"
        description={
          undoing &&
          `${money(undoing.amount)} is removed from your revenue and ${customer.name} owes it again. Use this for payments entered by mistake.`
        }
        confirmLabel="Undo payment"
        pending={undo.isPending}
        onConfirm={() => undoing && undo.mutate(undoing.id)}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${customer.name}?`}
        description={
          behavior.loans > 0
            ? "Customers with credit history are archived: hidden from your list, but their loans stay on record. Customers who still owe money can't be removed."
            : "This customer has no credit history and will be removed."
        }
        pending={removeCustomer.isPending}
        onConfirm={() => removeCustomer.mutate()}
      />
    </>
  );
}
