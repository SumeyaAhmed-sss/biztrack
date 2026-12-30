import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import {
  FormError,
  type Option,
  SelectField,
  TextField,
  TextareaField,
} from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "#/components/ui/dialog";
import { Form } from "#/components/ui/form";
import { todayISO } from "#/domain/dates";
import { useClearErrorOnClose } from "#/hooks/use-clear-error";
import { centsToInput } from "#/hooks/use-money";
import { MONEY_KEYS } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { createRevenueFn, updateRevenueFn } from "#/server/transactions.functions";
import {
  FORM_PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  type RevenueInput,
  revenueSchema,
} from "#/server/transactions.schemas";

export type EditableRevenue = {
  id: number;
  amount: number;
  date: string;
  categoryId: number;
  source: string | null;
  description: string | null;
  paymentMethod: string;
  productName: string | null;
  quantity: number | null;
};

const PAYMENT_OPTIONS: Option[] = FORM_PAYMENT_METHODS.map((m) => ({
  value: m,
  label: PAYMENT_METHOD_LABELS[m],
}));

function emptyValues(defaultCategory?: string): RevenueInput {
  return {
    amount: "",
    date: todayISO(),
    categoryId: defaultCategory ?? "",
    source: "",
    description: "",
    paymentMethod: "cash",
  };
}

export function RevenueDialog({
  open,
  onOpenChange,
  revenue,
  categories,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  revenue?: EditableRevenue | null;
  categories: Option[];
}) {
  const qc = useQueryClient();
  const form = useForm<RevenueInput, unknown, z.output<typeof revenueSchema>>({
    resolver: zodResolver(revenueSchema),
    defaultValues: emptyValues(),
  });

  useEffect(() => {
    if (!open) return;
    form.reset(
      revenue
        ? {
            amount: centsToInput(revenue.amount),
            date: revenue.date,
            categoryId: String(revenue.categoryId),
            source: revenue.source ?? "",
            description: revenue.description ?? "",
            paymentMethod: revenue.paymentMethod as RevenueInput["paymentMethod"],
          }
        : emptyValues(categories.length === 1 ? categories[0].value : undefined),
    );
  }, [open, revenue, categories, form]);

  const save = useMutation({
    mutationFn: async (values: RevenueInput) => {
      if (revenue) await updateRevenueFn({ data: { ...values, id: revenue.id } });
      else await createRevenueFn({ data: values });
    },
    onSuccess: async () => {
      toast.success(revenue ? "Revenue updated" : "Revenue added");
      onOpenChange(false);
      await Promise.all(MONEY_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
  });
  useClearErrorOnClose(open, save);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{revenue ? "Edit revenue" : "Add revenue"}</DialogTitle>
        </DialogHeader>
        {revenue?.productName && (
          <p className="rounded-md bg-muted px-3 py-2 text-sm">
            Sale of {revenue.quantity} × {revenue.productName}. To change the product or quantity,
            delete this sale and record it again.
          </p>
        )}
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
              label="Amount"
              inputMode="decimal"
              placeholder="0.00"
              autoFocus
            />
            <SelectField
              control={form.control}
              name="categoryId"
              label="Category"
              options={categories}
            />
            <TextField
              control={form.control}
              name="source"
              label="Source (optional)"
              placeholder="e.g. Shop sales, Delivery service"
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="date"
                label="Date"
                type="date"
                max={todayISO()}
              />
              <SelectField
                control={form.control}
                name="paymentMethod"
                label="Received by"
                options={PAYMENT_OPTIONS}
              />
            </div>
            <TextareaField
              control={form.control}
              name="description"
              label="Description (optional)"
            />
            <Button type="submit" size="lg" disabled={save.isPending}>
              {save.isPending ? "Saving…" : revenue ? "Save changes" : "Add revenue"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
