import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, MailIcon, Share2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FormError } from "#/components/form-fields";
import { formatTime } from "#/lib/format";
import { PaymentStatusBadge } from "#/components/payments/payment-status-badge";
import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { useClearErrorOnClose } from "#/hooks/use-clear-error";
import { centsToInput, useMoney } from "#/hooks/use-money";
import { CREDIT_KEYS } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import {
  createPaymentLinkFn,
  emailPaymentLinkFn,
  getChapaStatusFn,
  listPaymentsFn,
} from "#/server/payments.functions";

export type LinkableLoan = {
  id: number;
  productName: string;
  quantity: number;
  remainingBalance: number;
};

export function PaymentLinkDialog({
  loan,
  customer,
  onOpenChange,
}: {
  loan: LinkableLoan | null;
  customer: { name: string; email: string | null };
  onOpenChange: (open: boolean) => void;
}) {
  const money = useMoney();
  const qc = useQueryClient();
  const open = loan != null;
  const [amount, setAmount] = useState("");
  const [created, setCreated] = useState<{
    id: number;
    checkoutUrl: string;
    amount: number;
  } | null>(null);

  const settings = useQuery({
    queryKey: ["chapa-status"],
    queryFn: () => getChapaStatusFn(),
    enabled: open,
  });
  const history = useQuery({
    queryKey: ["payments", "loan", loan?.id],
    queryFn: () => listPaymentsFn({ data: { creditSaleId: loan?.id } }),
    enabled: open,
  });

  useEffect(() => {
    if (loan) {
      setAmount(centsToInput(loan.remainingBalance));
      setCreated(null);
    }
  }, [loan]);

  const refresh = () =>
    Promise.all(
      [...CREDIT_KEYS, ["payments"]].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );

  const create = useMutation({
    mutationFn: () => createPaymentLinkFn({ data: { creditSaleId: loan?.id ?? 0, amount } }),
    onSuccess: async (r) => {
      setCreated(r);
      await refresh();
    },
  });
  useClearErrorOnClose(open, create);
  const email = useMutation({
    mutationFn: (id: number) => emailPaymentLinkFn({ data: { id } }),
    onSuccess: (r) => toast.success(`Payment link emailed to ${r.email}`),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const message = created
    ? `Hello ${customer.name}, please pay ${money(created.amount)} using this secure link: ${created.checkoutUrl}`
    : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Online payment link · {customer.name}</DialogTitle>
          <DialogDescription>
            {loan &&
              `${loan.quantity} × ${loan.productName}. ${money(loan.remainingBalance)} still owed. The loan updates automatically when Chapa confirms the payment.`}
          </DialogDescription>
        </DialogHeader>

        {settings.data && !settings.data.configured ? (
          <p className="rounded-md border p-3 text-sm">
            Online payments aren't set up yet. Ask the BizTrack admin to add the Chapa keys.
          </p>
        ) : created ? (
          <div className="flex flex-col gap-3">
            <Label htmlFor="pay-link">Link for {money(created.amount)}</Label>
            <Input
              id="pay-link"
              readOnly
              value={created.checkoutUrl}
              className="font-mono text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(message);
                    toast.success("Message with link copied — paste it in SMS or Telegram");
                  } catch {
                    toast.error("Couldn't copy — select the link and copy it manually.");
                  }
                }}
              >
                <CopyIcon /> Copy message
              </Button>
              {typeof navigator !== "undefined" && "share" in navigator && (
                <Button
                  variant="outline"
                  onClick={() => void navigator.share({ text: message }).catch(() => undefined)}
                >
                  <Share2Icon /> Share
                </Button>
              )}
              <Button
                variant="outline"
                disabled={!customer.email || email.isPending}
                title={customer.email ? undefined : "Add an email to this customer first"}
                onClick={() => email.mutate(created.id)}
              >
                <MailIcon /> Email {customer.email ?? "(no email)"}
              </Button>
            </div>
            {settings.data?.testMode && (
              <p className="text-xs text-muted-foreground">
                Test mode: pay with Chapa's test numbers (e.g. 0900123456) — no real money moves.
              </p>
            )}
          </div>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <FormError message={create.error ? errorMessage(create.error) : null} />
            <div className="grid gap-1.5">
              <Label htmlFor="pay-amount">Amount to request</Label>
              <Input
                id="pay-amount"
                inputMode="decimal"

                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Request the full balance or part of it.
              </p>
            </div>
            <Button type="submit" disabled={create.isPending || !settings.data}>
              {create.isPending ? "Creating link…" : "Create payment link"}
            </Button>
          </form>
        )}

        {history.data && history.data.length > 0 && (
          <div className="mt-2 border-t pt-3">
            <div className="mb-2 text-sm font-medium">Earlier links for this loan</div>
            <ul className="flex flex-col gap-2 text-sm">
              {history.data.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">
                    {formatTime(p.createdAt, "d MMM, HH:mm")} · {money(p.amount)}
                  </span>
                  <PaymentStatusBadge status={p.status} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
