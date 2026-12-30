import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import { FormError, SelectField, TextField } from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import { Form } from "#/components/ui/form";
import { todayISO } from "#/domain/dates";
import { useClearErrorOnClose } from "#/hooks/use-clear-error";
import { centsToInput, useMoney } from "#/hooks/use-money";
import { SUPPLIER_KEYS } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { paySupplierFn } from "#/server/supplier.functions";
import { type SupplierPaymentInput, supplierPaymentSchema } from "#/server/supplier.schemas";
import { FORM_PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from "#/server/transactions.schemas";

const METHODS = FORM_PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }));

export type Purchase = {
  id: number;
  productName: string;
  quantity: number;
  amount: number;
  remainingBalance: number;
};

/** Pay a supplier for goods taken on credit. */
export function SupplierPaymentDialog({
  purchase,
  supplierName,
  onOpenChange,
}: {
  purchase: Purchase | null;
  supplierName: string;
  onOpenChange: (open: boolean) => void;
}) {
  const money = useMoney();
  const qc = useQueryClient();
  const form = useForm<SupplierPaymentInput, unknown, z.output<typeof supplierPaymentSchema>>({
    resolver: zodResolver(supplierPaymentSchema),
  });
  useEffect(() => {
    if (purchase)
      form.reset({
        purchaseId: purchase.id,
        amount: centsToInput(purchase.remainingBalance),
        method: "cash",
        date: todayISO(),
      });
  }, [purchase, form]);

  const save = useMutation({
    mutationFn: (v: SupplierPaymentInput) => paySupplierFn({ data: v }),
    onSuccess: async (r) => {
      toast.success(
        r.remainingBalance === 0
          ? `${r.supplierName} is fully paid for this purchase`
          : `Payment recorded. You still owe ${money(r.remainingBalance)}.`,
      );
      onOpenChange(false);
      await Promise.all(SUPPLIER_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
  });
  useClearErrorOnClose(purchase != null, save);

  return (
    <Dialog open={purchase != null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pay {supplierName}</DialogTitle>
          <DialogDescription>
            {purchase &&
              `${purchase.quantity} × ${purchase.productName}. You owe ${money(purchase.remainingBalance)} of ${money(purchase.amount)}. `}
            The payment is added to your Inventory Purchase expenses.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(() => save.mutate(form.getValues()))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={save.error ? errorMessage(save.error) : null} />
            <TextField
              control={form.control}
              name="amount"
              label="Amount paid"
              inputMode="decimal"
              description="Enter less than the full balance for a partial payment."
              autoFocus
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                control={form.control}
                name="method"
                label="Paid with"
                options={METHODS}
              />
              <TextField
                control={form.control}
                name="date"
                label="Date paid"
                type="date"
                max={todayISO()}
              />
            </div>
            <Button type="submit" size="lg" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Record payment"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
