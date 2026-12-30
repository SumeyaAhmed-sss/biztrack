import { queryOptions, useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { CreditCardIcon, MoreHorizontalIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "#/components/app-shell";
import { formatTime } from "#/lib/format";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { VoidSaleDialog, type VoidableSale } from "#/components/sales/void-sale-dialog";
import { PaymentStatusBadge } from "#/components/payments/payment-status-badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { useMoney } from "#/hooks/use-money";
import { CREDIT_KEYS } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import {
  cancelPaymentLinkFn,
  checkPaymentFn,
  emailPaymentLinkFn,
  listPaymentsFn,
  markRefundedFn,
} from "#/server/payments.functions";

const paymentsQuery = () =>
  queryOptions({
    queryKey: ["payments", "all"],
    queryFn: () => listPaymentsFn({ data: {} }),
    // pending links settle via webhook; keep the log fresh
    refetchInterval: 30_000,
  });

export const Route = createFileRoute("/_app/_owner/payments")({
  loader: ({ context }) => context.queryClient.ensureQueryData(paymentsQuery()),
  head: () => ({ meta: [{ title: "Online payments · BizTrack" }] }),
  component: PaymentsPage,
});

type Payment = Awaited<ReturnType<typeof listPaymentsFn>>[number];
type Action = "check" | "email" | "cancel" | "refund" | "refundExtra";
/** Actions that ask first. */
type Confirm = { action: "cancel" | "refund" | "refundExtra"; p: Payment };

/** Only part of the payment was too much: that part can go back on its own. */
const hasExtra = (p: Payment) => p.overpaidBy != null && p.overpaidBy < p.amount;

function confirmText({ action, p }: Confirm, money: (cents: number) => string) {
  const customer = p.customerName ?? "the customer";
  switch (action) {
    case "cancel":
      return {
        title: "Cancel this payment link?",
        description:
          "The customer won't be able to pay with this link. If they already paid, BizTrack records it instead.",
        label: "Cancel link",
      };
    case "refundExtra":
      return {
        title: `Extra ${money(p.overpaidBy ?? 0)} refunded?`,
        description: `Use this after sending ${money(p.overpaidBy ?? 0)} back to ${customer} in Chapa. The rest of the payment stays on the loan.`,
        label: "Extra refunded",
      };
    case "refund":
      return {
        title: "Mark the whole payment as refunded?",
        description:
          p.creditSaleId && p.overpaidBy !== p.amount
            ? `Use this after refunding all ${money(p.amount - (p.extraRefunded ?? 0))} in your Chapa dashboard. The payment is taken off the loan and out of your revenue, and ${customer} owes it again.`
            : "Use this after refunding the customer in your Chapa dashboard. This payment was never counted as revenue, so nothing else changes.",
        label: "Mark refunded",
      };
  }
}

function PaymentsPage() {
  const { data } = useSuspenseQuery(paymentsQuery());
  const money = useMoney();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const ask = confirm && confirmText(confirm, money);

  const [refundSale, setRefundSale] = useState<VoidableSale | null>(null);

  const act = useMutation({
    mutationFn: async ({ action, p }: { action: Action; p: Payment }) => {
      switch (action) {
        case "check": {
          const r = await checkPaymentFn({ data: { id: p.id } });
          return r.status === "success"
            ? "Paid and recorded"
            : r.status === "failed"
              ? "Chapa reports this payment failed"
              : "Not paid yet";
        }
        case "email": {
          const r = await emailPaymentLinkFn({ data: { id: p.id } });
          return `Link emailed to ${r.email}`;
        }
        case "cancel":
          return (await cancelPaymentLinkFn({ data: { id: p.id } })).unchecked
            ? "Link cancelled, but Chapa couldn't confirm whether it was paid. Check it in Chapa."
            : "Link cancelled";
        case "refund":
          await markRefundedFn({ data: { id: p.id } });
          return "Marked as refunded";
        case "refundExtra":
          await markRefundedFn({ data: { id: p.id, extraOnly: true } });
          return "Extra amount marked as refunded";
      }
    },
    onSuccess: async (msg) => {
      toast.success(msg);
      setConfirm(null);
      await Promise.all(
        [...CREDIT_KEYS, ["payments"]].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setConfirm(null);
    },
  });

  const paid = data
    .filter((p) => p.status === "success")
    .reduce((s, p) => s + p.amount - (p.extraRefunded ?? 0), 0);
  const pending = data.filter((p) => p.status === "pending");

  return (
    <>
      <PageHeader
        title="Online payments"
        description={
          data.length > 0 && (
            <>
              <strong className="text-foreground">{money(paid)}</strong> received · {pending.length}{" "}
              link{pending.length === 1 ? "" : "s"} waiting for payment
            </>
          )
        }
      />
      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {data.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-8 text-center text-muted-foreground">
              <CreditCardIcon className="size-8" aria-hidden />
              <p>
                No payment links yet. Open a customer's loan and choose <em>Online payment link</em>
                .
              </p>
              <Button asChild variant="outline" size="sm">
                <Link to="/contacts">Go to customers</Link>
              </Button>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Created</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Method</TableHead>
                  <TableHead className="hidden lg:table-cell">Chapa reference</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatTime(p.createdAt, "d MMM yyyy, HH:mm")}
                    </TableCell>
                    <TableCell>
                      {p.customerId ? (
                        <Link
                          to="/customers/$customerId"
                          params={{ customerId: p.customerId }}
                          className="font-medium underline-offset-4 hover:underline"
                        >
                          {p.customerName}
                        </Link>
                      ) : p.saleId ? (
                        <span className="text-muted-foreground">Shop sale #{p.saleId}</span>
                      ) : (
                        "—"
                      )}
                      {p.refundSale && p.status === "success" && (
                        <div className="mt-0.5 flex items-center gap-1 text-xs text-warning">
                          <TriangleAlertIcon className="size-3" aria-hidden />
                          Paid after the sale was cancelled — refund in Chapa
                        </div>
                      )}
                      {(p.overpaidBy || p.needsReview) && (
                        <div className="mt-0.5 flex items-center gap-1 text-xs text-warning">
                          <TriangleAlertIcon className="size-3" aria-hidden />
                          {p.needsReview
                            ? "Amount mismatch — check in Chapa"
                            : `Overpaid by ${money(p.overpaidBy ?? 0)} — refund in Chapa`}
                        </div>
                      )}
                      {p.extraRefunded && (
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          Extra {money(p.extraRefunded)} refunded
                        </div>
                      )}
                      {p.error && (
                        <div className="mt-0.5 text-xs text-muted-foreground">{p.error}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {money(p.amount)}
                    </TableCell>
                    <TableCell>
                      <PaymentStatusBadge status={p.status} />
                    </TableCell>
                    <TableCell className="hidden capitalize md:table-cell">
                      {p.paymentMethod ?? "—"}
                    </TableCell>
                    <TableCell className="hidden font-mono text-xs lg:table-cell">
                      {p.chapaTxId ?? p.txRef}
                    </TableCell>
                    <TableCell>
                      {(p.status === "pending" || p.status === "success") && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label="Payment actions">
                              <MoreHorizontalIcon />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {p.status === "pending" && (
                              <>
                                <DropdownMenuItem
                                  onSelect={() => act.mutate({ action: "check", p })}
                                >
                                  Check status now
                                </DropdownMenuItem>
                                {p.checkoutUrl && (
                                  <DropdownMenuItem
                                    onSelect={() =>
                                      void navigator.clipboard
                                        .writeText(p.checkoutUrl ?? "")
                                        .then(() => toast.success("Link copied"))
                                    }
                                  >
                                    Copy link
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem
                                  onSelect={() => act.mutate({ action: "email", p })}
                                >
                                  Email link to customer
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  variant="destructive"
                                  onSelect={() => setConfirm({ action: "cancel", p })}
                                >
                                  Cancel link
                                </DropdownMenuItem>
                              </>
                            )}
                            {p.status === "success" && hasExtra(p) && (
                              <DropdownMenuItem
                                onSelect={() => setConfirm({ action: "refundExtra", p })}
                              >
                                Extra {money(p.overpaidBy ?? 0)} refunded
                              </DropdownMenuItem>
                            )}
                            {p.status === "success" && (
                              <DropdownMenuItem
                                onSelect={() =>
                                  // a shop sale also needs to know where the goods went
                                  p.saleId && !p.refundSale
                                    ? setRefundSale({
                                        id: p.saleId,
                                        total: p.amount,
                                        paymentMethod: "chapa",
                                      })
                                    : setConfirm({ action: "refund", p })
                                }
                              >
                                {hasExtra(p) ? "Whole payment refunded" : "Mark as refunded"}
                              </DropdownMenuItem>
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

      <ConfirmDialog
        open={confirm != null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={ask?.title ?? ""}
        description={ask?.description}
        confirmLabel={ask?.label}
        pending={act.isPending}
        onConfirm={() => confirm && act.mutate({ action: confirm.action, p: confirm.p })}
      />
      <VoidSaleDialog sale={refundSale} onOpenChange={(o) => !o && setRefundSale(null)} />
    </>
  );
}
