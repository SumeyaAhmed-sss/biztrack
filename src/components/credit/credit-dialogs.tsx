import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays, format, parseISO } from "date-fns";
import { useEffect, useState } from "react";
import { UserPlusIcon } from "lucide-react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { ContactDialog } from "#/components/contacts/contact-dialog";
import {
  FormError,
  type Option,
  SelectField,
  TextField,
  TextareaField,
} from "#/components/form-fields";
import { GoodsChoice } from "#/components/goods-choice";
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
import { CREDIT_KEYS, customersQuery, productsQuery } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { createCreditSaleFn, deleteLoanFn, recordPaymentFn } from "#/server/credit.functions";
import {
  type CreditSaleInput,
  type PaymentInput,
  creditSaleSchema,
  deleteLoanSchema,
  paymentSchema,
} from "#/server/credit.schemas";
import { FORM_PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from "#/server/transactions.schemas";

function useRefreshCredit() {
  const qc = useQueryClient();
  return () => Promise.all(CREDIT_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
}

const PAYMENT_OPTIONS: Option[] = FORM_PAYMENT_METHODS.map((m) => ({
  value: m,
  label: PAYMENT_METHOD_LABELS[m],
}));

// ---------------------------------------------------------------- credit sale

const DEFAULT_TERM_DAYS = 14;

export function CreditSaleDialog({
  open,
  onOpenChange,
  customerId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-select (and lock) the customer, e.g. from the customer page. */
  customerId?: number;
}) {
  const money = useMoney();
  const refresh = useRefreshCredit();
  const { data: customers = [] } = useQuery({ ...customersQuery(), enabled: open });
  const { data: products = [] } = useQuery({ ...productsQuery(), enabled: open });
  const [addingCustomer, setAddingCustomer] = useState(false);
  const inStock = products.filter((p) => p.quantity > 0);

  const form = useForm<CreditSaleInput, unknown, z.output<typeof creditSaleSchema>>({
    resolver: zodResolver(creditSaleSchema),
  });

  useEffect(() => {
    if (!open) return;
    form.reset({
      customerId: customerId ? String(customerId) : "",
      productId: "",
      quantity: "1",
      amount: "",
      dueDate: format(addDays(parseISO(todayISO()), DEFAULT_TERM_DAYS), "yyyy-MM-dd"),
      note: "",
    });
  }, [open, customerId, form]);

  const [productId, quantity] = form.watch(["productId", "quantity"]);
  useEffect(() => {
    const p = products.find((x) => String(x.id) === String(productId));
    const q = Number(quantity);
    if (p && Number.isInteger(q) && q > 0)
      form.setValue("amount", centsToInput(p.sellingPrice * q), { shouldValidate: true });
  }, [productId, quantity, products, form]);

  const save = useMutation({
    mutationFn: (v: CreditSaleInput) => createCreditSaleFn({ data: v }),
    onSuccess: async (r) => {
      toast.success(`Credit sale recorded: ${r.productName} to ${r.customerName}`);
      onOpenChange(false);
      await refresh();
    },
  });
  useClearErrorOnClose(open, save);

  const customerOptions: Option[] = customers.map((c) => ({
    value: String(c.id),
    label: c.outstanding > 0 ? `${c.name} (owes ${money(c.outstanding)})` : c.name,
  }));
  const productOptions: Option[] = inStock.map((p) => ({
    value: String(p.id),
    label: `${p.name} — ${money(p.sellingPrice)} (${p.quantity} left)`,
  }));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record credit sale</DialogTitle>
          <DialogDescription>
            Stock goes down immediately; money counts as revenue when it's paid.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(() => save.mutate(form.getValues()))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={save.error ? errorMessage(save.error) : null} />
            {!customerId && (
              <div className="grid gap-1.5">
                <SelectField
                  control={form.control}
                  name="customerId"
                  label="Customer"
                  options={customerOptions}
                  placeholder={customers.length ? "Choose a customer…" : "No customers yet"}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="justify-self-start"
                  onClick={() => setAddingCustomer(true)}
                >
                  <UserPlusIcon /> Add customer
                </Button>
              </div>
            )}
            <SelectField
              control={form.control}
              name="productId"
              label="Product"
              options={productOptions}
              placeholder={inStock.length ? "Choose a product…" : "No products in stock"}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="quantity"
                label="Quantity"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
              />
              <TextField
                control={form.control}
                name="amount"
                label="Total amount owed"
                inputMode="decimal"
              />
            </div>
            <TextField
              control={form.control}
              name="dueDate"
              label="Due date"
              type="date"
              min={todayISO()}
            />
            <TextareaField control={form.control} name="note" label="Note (optional)" />
            <Button type="submit" size="lg" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Record credit sale"}
            </Button>
          </form>
        </Form>
        {/* outside the form: submitting it must not submit the sale too */}
        <ContactDialog
          kind="customer"
          open={addingCustomer}
          onOpenChange={setAddingCustomer}
          onCreated={(id) => form.setValue("customerId", String(id), { shouldValidate: true })}
        />
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- payment

export type PayableLoan = {
  id: number;
  productName: string;
  quantity: number;
  amount: number;
  remainingBalance: number;
};

export function PaymentDialog({
  loan,
  customerName,
  onOpenChange,
}: {
  loan: PayableLoan | null;
  customerName: string;
  onOpenChange: (open: boolean) => void;
}) {
  const money = useMoney();
  const refresh = useRefreshCredit();
  const form = useForm<PaymentInput, unknown, z.output<typeof paymentSchema>>({
    resolver: zodResolver(paymentSchema),
  });
  useEffect(() => {
    if (loan)
      form.reset({
        creditSaleId: loan.id,
        amount: centsToInput(loan.remainingBalance),
        method: "cash",
        date: todayISO(),
      });
  }, [loan, form]);

  const save = useMutation({
    mutationFn: (v: PaymentInput) => recordPaymentFn({ data: v }),
    onSuccess: async (r) => {
      toast.success(
        r.remainingBalance === 0
          ? `${r.customerName} has fully paid this loan`
          : `Payment recorded. ${money(r.remainingBalance)} still owed.`,
      );
      onOpenChange(false);
      await refresh();
    },
  });
  useClearErrorOnClose(loan != null, save);

  return (
    <Dialog open={loan != null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record payment · {customerName}</DialogTitle>
          <DialogDescription>
            {loan &&
              `${loan.quantity} × ${loan.productName}. ${money(loan.remainingBalance)} of ${money(loan.amount)} still owed.`}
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
              label="Amount received"
              inputMode="decimal"
              description="Enter less than the full balance for a partial payment."
              autoFocus
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                control={form.control}
                name="method"
                label="Paid with"
                options={PAYMENT_OPTIONS}
              />
              <TextField
                control={form.control}
                name="date"
                label="Date received"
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

// ---------------------------------------------------------------- delete loan

type DeleteValues = z.input<typeof deleteLoanSchema>;

export function DeleteLoanDialog({
  loan,
  onOpenChange,
}: {
  loan: PayableLoan | null;
  onOpenChange: (open: boolean) => void;
}) {
  const money = useMoney();
  const refresh = useRefreshCredit();
  const partPaid = loan != null && loan.remainingBalance < loan.amount;
  const form = useForm<DeleteValues, unknown, z.output<typeof deleteLoanSchema>>({
    resolver: zodResolver(deleteLoanSchema),
  });
  useEffect(() => {
    if (loan) form.reset({ id: loan.id, reason: "", returnStock: undefined });
  }, [loan, form]);

  const remove = useMutation({
    mutationFn: (v: DeleteValues) => deleteLoanFn({ data: v }),
    onSuccess: async () => {
      toast.success("Loan deleted. The record is kept for audit.");
      onOpenChange(false);
      await refresh();
    },
  });
  useClearErrorOnClose(loan != null, remove);

  return (
    <Dialog open={loan != null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this loan?</DialogTitle>
          <DialogDescription>
            {loan &&
              `${loan.quantity} × ${loan.productName}, ${money(loan.remainingBalance)} still owed. `}
            The loan stops counting as debt but stays in the history with your reason.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit((v) => remove.mutate(v))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={remove.error ? errorMessage(remove.error) : null} />
            <GoodsChoice
              value={form.watch("returnStock")}
              onChange={(v) => form.setValue("returnStock", v, { shouldValidate: true })}
              error={form.formState.errors.returnStock?.message}
              options={[
                {
                  returnStock: true,
                  label: "The goods came back",
                  description: partPaid
                    ? "This loan has payments. Undo them on the customer's page first."
                    : loan
                      ? `Adds ${loan.quantity} ${loan.productName} back to stock.`
                      : "",
                  disabled: partPaid,
                },
                {
                  returnStock: false,
                  label: "The customer won't pay",
                  description:
                    "The unpaid cost of the goods is counted as a loss. Payments already received are kept.",
                },
              ]}
            />
            <TextareaField
              control={form.control}
              name="reason"
              label="Reason (required)"
              placeholder="e.g. Customer returned the goods, entered by mistake"
            />
            <Button
              type="submit"
              variant="destructive"

              disabled={remove.isPending}
            >
              {remove.isPending ? "Deleting…" : "Delete loan"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
