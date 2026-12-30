import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FormError } from "#/components/form-fields";
import { GoodsChoice } from "#/components/goods-choice";
import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import { Label } from "#/components/ui/label";
import { Textarea } from "#/components/ui/textarea";
import { useMoney } from "#/hooks/use-money";
import { MONEY_KEYS } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { voidSaleFn } from "#/server/sales.functions";

export type VoidableSale = { id: number; total: number; paymentMethod: string };

/** Owner undoes a paid sale: cash is given back, or an online payment was refunded in Chapa. */
export function VoidSaleDialog({
  sale,
  onOpenChange,
}: {
  sale: VoidableSale | null;
  onOpenChange: (open: boolean) => void;
}) {
  const money = useMoney();
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [goodsBack, setGoodsBack] = useState<boolean>();
  const [problem, setProblem] = useState<{ reason?: string; goods?: string }>({});
  const online = sale?.paymentMethod === "chapa";

  const voidSale = useMutation({
    mutationFn: (data: { id: number; reason: string; returnStock: boolean }) =>
      voidSaleFn({ data }),
    onSuccess: async () => {
      toast.success(online ? "Sale marked as refunded" : "Sale voided");
      onOpenChange(false);
      await Promise.all(
        [...MONEY_KEYS, ["payments"]].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
    },
  });
  const { reset } = voidSale;

  useEffect(() => {
    if (!sale) return;
    setReason("");
    setGoodsBack(undefined);
    setProblem({});
    reset();
  }, [sale, reset]);

  const submit = () => {
    if (!sale) return;
    const next = {
      reason: reason.trim().length < 3 ? "Give a reason (at least 3 characters)" : undefined,
      goods: goodsBack === undefined ? "Choose what happened to the goods" : undefined,
    };
    setProblem(next);
    if (next.reason || goodsBack === undefined) return;
    voidSale.mutate({ id: sale.id, reason: reason.trim(), returnStock: goodsBack });
  };

  return (
    <Dialog open={sale != null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {online ? "Refund" : "Void"} sale #{sale?.id}?
          </DialogTitle>
          <DialogDescription>
            {sale && `${money(sale.total)} is removed from your revenue on the day it was sold. `}
            {online
              ? "Refund the customer in your Chapa dashboard first. BizTrack doesn't send the money back."
              : "Give the customer their cash back."}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <FormError message={voidSale.error ? errorMessage(voidSale.error) : null} />
          <GoodsChoice
            value={goodsBack}
            onChange={setGoodsBack}
            error={problem.goods}
            options={[
              {
                returnStock: true,
                label: "They came back",
                description: "The items go back into stock.",
              },
              {
                returnStock: false,
                label: "They didn't come back, or can't be sold",
                description: "Their cost is counted as a stock loss.",
              },
            ]}
          />
          <div className="grid gap-1.5">
            <Label htmlFor="void-reason">Reason (required)</Label>
            <Textarea
              id="void-reason"
              rows={2}
              maxLength={500}
              placeholder="e.g. Wrong item scanned"
              aria-invalid={Boolean(problem.reason)}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            {problem.reason && <p className="text-sm text-destructive">{problem.reason}</p>}
          </div>
          <Button type="submit" variant="destructive" disabled={voidSale.isPending}>
            {voidSale.isPending ? "Working…" : online ? "Mark as refunded" : "Void sale"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
