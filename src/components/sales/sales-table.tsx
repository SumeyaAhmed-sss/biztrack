import { useMutation } from "@tanstack/react-query";
import { MessageSquareWarningIcon, MoreHorizontalIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "#/components/confirm-dialog";
import { SaleStatusBadge } from "#/components/sales/sale-status-badge";
import { VoidSaleDialog } from "#/components/sales/void-sale-dialog";
import { Button } from "#/components/ui/button";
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
import { formatTime } from "#/lib/format";
import { errorMessage } from "#/lib/session";
import { cn } from "cn";
import {
  cancelSaleFn,
  checkSalePaymentFn,
  type getCashierPageFn,
  resendSaleSmsFn,
  switchSaleToCashFn,
} from "#/server/sales.functions";
import { PAYMENT_METHOD_LABELS } from "#/server/transactions.schemas";

export type SaleRow = Awaited<ReturnType<typeof getCashierPageFn>>["sales"][number];

/** Sales with what can be done about each: chase or cancel unpaid ones, void paid ones. */
export function SalesTable({
  sales,
  canVoid,
  history = false,
  onChanged,
}: {
  sales: SaleRow[];
  /** Only owners may undo a paid sale. */
  canVoid: boolean;
  /** Show full dates and who made the sale. */
  history?: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const money = useMoney();
  const [confirm, setConfirm] = useState<{ action: "cancel" | "cash"; sale: SaleRow } | null>(null);
  const [voiding, setVoiding] = useState<SaleRow | null>(null);

  const act = useMutation({
    mutationFn: async ({
      action,
      sale,
    }: {
      action: "resend" | "check" | "cancel" | "cash";
      sale: SaleRow;
    }) => {
      const data = { id: sale.id };
      if (action === "resend") return resendSaleSmsFn({ data });
      if (action === "check") return checkSalePaymentFn({ data });
      if (action === "cancel") return cancelSaleFn({ data });
      return switchSaleToCashFn({ data });
    },
    onSuccess: async (r, { action }) => {
      if (action === "resend") {
        const res = r as { smsSent: boolean; smsError: string | null };
        if (res.smsSent) toast.success("Payment SMS sent again");
        else toast.error(`SMS failed: ${res.smsError}`);
      } else if (action === "check") {
        const st = (r as { status: string }).status;
        toast.message(st === "paid" ? "Paid ✔" : "Not paid yet");
      } else {
        const done =
          action === "cancel" ? "Sale cancelled and stock returned" : "Recorded as a cash sale";
        if ((r as { unchecked: boolean }).unchecked)
          toast.warning(
            `${done}, but the online payment couldn't be checked. If the customer already paid online, it must be refunded in Chapa.`,
            { duration: 10_000 },
          );
        else toast.success(done);
      }
      setConfirm(null);
      await onChanged();
    },
    onError: (err) => {
      toast.error(errorMessage(err));
      setConfirm(null);
      void onChanged();
    },
  });

  const timePattern = (s: SaleRow) =>
    history ? "d MMM yyyy, HH:mm" : s.status === "pending" ? "d MMM HH:mm" : "HH:mm";

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{history ? "Date" : "Time"}</TableHead>
            <TableHead>Items</TableHead>
            {history && <TableHead className="hidden lg:table-cell">Sold by</TableHead>}
            <TableHead className="hidden sm:table-cell">Method</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Amount</TableHead>
            <TableHead className="w-10" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {sales.map((s) => (
            <TableRow
              key={s.id}
              className={cn((s.status === "cancelled" || s.status === "refunded") && "opacity-60")}
            >
              <TableCell className="text-muted-foreground sm:whitespace-nowrap">
                {formatTime(s.createdAt, timePattern(s))}
                {history && <span className="block text-xs">Sale #{s.id}</span>}
              </TableCell>
              <TableCell>
                <span className="line-clamp-2">
                  {s.items
                    .map((i) => (i.productId ? `${i.quantity} × ${i.description}` : i.description))
                    .join(", ")}
                </span>
                {s.status === "pending" && s.customerPhone && (
                  <span className="block text-xs text-muted-foreground">
                    SMS to {s.customerPhone}
                  </span>
                )}
                {s.status === "pending" && s.smsError && (
                  <span className="flex items-center gap-1 text-xs text-destructive">
                    <MessageSquareWarningIcon className="size-3" aria-hidden /> {s.smsError}
                  </span>
                )}
              </TableCell>
              {history && (
                <TableCell className="hidden text-muted-foreground lg:table-cell">
                  {s.createdByName ?? "—"}
                </TableCell>
              )}
              <TableCell className="hidden sm:table-cell">
                {PAYMENT_METHOD_LABELS[s.paymentMethod]}
              </TableCell>
              <TableCell>
                <SaleStatusBadge status={s.status} />
              </TableCell>
              <TableCell className="figure text-right font-medium">{money(s.total)}</TableCell>
              <TableCell>
                {(s.status === "pending" || (s.status === "paid" && canVoid)) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Actions for sale ${s.id}`}
                        disabled={act.isPending}
                      >
                        <MoreHorizontalIcon />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {s.status === "paid" ? (
                        <DropdownMenuItem variant="destructive" onSelect={() => setVoiding(s)}>
                          {s.paymentMethod === "chapa" ? "Mark as refunded…" : "Void sale…"}
                        </DropdownMenuItem>
                      ) : (
                        <>
                          <DropdownMenuItem
                            onSelect={() => act.mutate({ action: "check", sale: s })}
                          >
                            Check payment now
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => act.mutate({ action: "resend", sale: s })}
                          >
                            Resend SMS
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => setConfirm({ action: "cash", sale: s })}
                          >
                            Customer paid cash
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => setConfirm({ action: "cancel", sale: s })}
                          >
                            Cancel sale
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
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.action === "cash" ? "Record as cash?" : "Cancel this sale?"}
        description={
          confirm?.action === "cash"
            ? `The payment link is closed and ${money(confirm.sale.total)} is recorded as cash received.`
            : "The payment link is closed and the items go back into stock."
        }
        confirmLabel={confirm?.action === "cash" ? "Paid in cash" : "Cancel sale"}
        pending={act.isPending}
        onConfirm={() => confirm && act.mutate(confirm)}
      />
      <VoidSaleDialog sale={voiding} onOpenChange={(o) => !o && setVoiding(null)} />
    </>
  );
}
