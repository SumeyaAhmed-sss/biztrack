import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileIcon, PaperclipIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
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
import { Label } from "#/components/ui/label";
import { todayISO } from "#/domain/dates";
import { MAX_RECEIPT_BYTES } from "#/domain/receipts";
import { useClearErrorOnClose } from "#/hooks/use-clear-error";
import { centsToInput } from "#/hooks/use-money";
import { MONEY_KEYS } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { saveExpenseFn } from "#/server/transactions.functions";
import {
  type ExpenseInput,
  FORM_PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  expenseSchema,
} from "#/server/transactions.schemas";

const ACCEPT = "image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf";

export type EditableExpense = {
  id: number;
  amount: number;
  date: string;
  categoryId: number;
  description: string | null;
  paymentMethod: string;
  hasReceipt: boolean;
};

const PAYMENT_OPTIONS: Option[] = FORM_PAYMENT_METHODS.map((m) => ({
  value: m,
  label: PAYMENT_METHOD_LABELS[m],
}));

function emptyValues(): ExpenseInput {
  return {
    amount: "",
    date: todayISO(),
    categoryId: "",
    description: "",
    paymentMethod: "cash",
  };
}

function toValues(e: EditableExpense): ExpenseInput {
  return {
    amount: centsToInput(e.amount),
    date: e.date,
    categoryId: String(e.categoryId),
    description: e.description ?? "",
    paymentMethod: e.paymentMethod as ExpenseInput["paymentMethod"],
  };
}

export function ExpenseDialog({
  open,
  onOpenChange,
  expense,
  categories,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expense?: EditableExpense | null;
  categories: Option[];
}) {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [removeReceipt, setRemoveReceipt] = useState(false);
  const form = useForm<ExpenseInput, unknown, z.output<typeof expenseSchema>>({
    resolver: zodResolver(expenseSchema),
    defaultValues: emptyValues(),
  });

  useEffect(() => {
    if (!open) return;
    form.reset(expense ? toValues(expense) : emptyValues());
    setFile(null);
    setFileError(null);
    setRemoveReceipt(false);
  }, [open, expense, form]);

  const save = useMutation({
    mutationFn: (values: ExpenseInput) => {
      const fd = new FormData();
      fd.set("payload", JSON.stringify(values));
      if (expense) fd.set("id", String(expense.id));
      if (file) fd.set("receipt", file);
      if (removeReceipt) fd.set("removeReceipt", "true");
      return saveExpenseFn({ data: fd });
    },
    onSuccess: async () => {
      toast.success(expense ? "Expense updated" : "Expense added");
      onOpenChange(false);
      await Promise.all(MONEY_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
  });
  useClearErrorOnClose(open, save);

  const pickFile = (f: File | undefined) => {
    setFileError(null);
    if (!f) return setFile(null);
    if (f.size > MAX_RECEIPT_BYTES)
      return setFileError("Receipt is too large. The maximum is 4 MB.");
    if (!/\.(jpe?g|png|pdf)$/i.test(f.name) && !ACCEPT.includes(f.type))
      return setFileError("Receipts must be JPG, PNG or PDF files.");
    setFile(f);
    setRemoveReceipt(false);
  };

  const categoryName = categories.find((c) => c.value === String(form.watch("categoryId")))?.label;
  const showExisting = expense?.hasReceipt && !removeReceipt && !file;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{expense ? "Edit expense" : "Add expense"}</DialogTitle>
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
            {!expense && categoryName === "Inventory Purchase" && (
              <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
                Buying goods to sell? Use{" "}
                <Link to="/inventory" className="font-medium underline underline-offset-4">
                  Stock in on the product
                </Link>{" "}
                instead. Goods entered here count as a cost now and again when you sell them.
              </p>
            )}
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
                label="Paid with"
                options={PAYMENT_OPTIONS}
              />
            </div>
            <TextareaField
              control={form.control}
              name="description"
              label="Description (optional)"
            />

            <div className="flex flex-col gap-2">
              <Label htmlFor="receipt">Receipt (optional)</Label>
              {showExisting ? (
                <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                  <a
                    href={`/api/receipts/${expense.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2 underline-offset-4 hover:underline"
                  >
                    <FileIcon className="size-4" /> Current receipt
                  </a>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setRemoveReceipt(true)}
                  >
                    Remove
                  </Button>
                </div>
              ) : file ? (
                <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <PaperclipIcon className="size-4 shrink-0" />
                    <span className="truncate">{file.name}</span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remove file"
                    onClick={() => setFile(null)}
                  >
                    <XIcon />
                  </Button>
                </div>
              ) : (
                <input
                  id="receipt"
                  type="file"
                  accept={ACCEPT}
                  onChange={(e) => pickFile(e.target.files?.[0])}
                  className="block w-full rounded-md border px-3 py-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-muted file:px-3 file:py-1.5 file:text-sm"
                />
              )}
              <p className="text-xs text-muted-foreground">JPG, PNG or PDF, up to 4 MB.</p>
              {fileError && <p className="text-sm text-destructive">{fileError}</p>}
            </div>

            <Button type="submit" size="lg" disabled={save.isPending}>
              {save.isPending ? "Saving…" : expense ? "Save changes" : "Add expense"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
