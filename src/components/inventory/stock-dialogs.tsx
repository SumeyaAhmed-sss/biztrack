import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays, format, parseISO } from "date-fns";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import {
  CheckboxField,
  FormError,
  SelectField,
  TextField,
  TextareaField,
} from "#/components/form-fields";
import { formatTime } from "#/lib/format";
import { Badge } from "#/components/ui/badge";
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
import { toCents } from "#/domain/money";
import { useClearErrorOnClose } from "#/hooks/use-clear-error";
import { centsToInput, useMoney } from "#/hooks/use-money";
import {
  STOCK_KEYS,
  productHistoryQuery,
  productPurchasesQuery,
  suppliersQuery,
} from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { stockInFn, stockOutFn } from "#/server/inventory.functions";
import {
  NO_SUPPLIER,
  STOCK_OUT_LABELS,
  STOCK_OUT_REASONS,
  type StockInInput,
  type StockOutInput,
  stockInSchema,
  stockOutSchema,
} from "#/server/inventory.schemas";

export type StockProduct = { id: number; name: string; quantity: number; costPrice: number };

type DialogProps = {
  product: StockProduct | null;
  onOpenChange: (open: boolean) => void;
};

function useRefreshStock() {
  const qc = useQueryClient();
  return () => Promise.all(STOCK_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
}

export function StockInDialog({
  product,
  supplierId: fromSupplier,
  onOpenChange,
}: DialogProps & { /** Pre-selected supplier. */ supplierId?: number }) {
  const money = useMoney();
  const refresh = useRefreshStock();
  const { data: suppliers = [] } = useQuery({ ...suppliersQuery(), enabled: product != null });
  const form = useForm<StockInInput, unknown, z.output<typeof stockInSchema>>({
    resolver: zodResolver(stockInSchema),
  });

  useEffect(() => {
    if (product)
      form.reset({
        productId: product.id,
        quantity: "",
        unitCost: centsToInput(product.costPrice),
        date: todayISO(),
        recordExpense: true,
        supplierId: fromSupplier ? String(fromSupplier) : NO_SUPPLIER,
        payLater: false,
        dueDate: format(addDays(parseISO(todayISO()), 30), "yyyy-MM-dd"),
        note: "",
      });
  }, [product, fromSupplier, form]);

  const save = useMutation({
    mutationFn: (v: StockInInput) => stockInFn({ data: v }),
    onSuccess: async (r) => {
      toast.success(
        `${r.name}: stock is now ${r.quantity}${r.expenseId ? " · expense recorded" : ""}`,
      );
      onOpenChange(false);
      await refresh();
    },
  });
  useClearErrorOnClose(product != null, save);

  const [qty, unitCost, recordExpense, supplierId, payLater] = form.watch([
    "quantity",
    "unitCost",
    "recordExpense",
    "supplierId",
    "payLater",
  ]);
  const hasSupplier = Boolean(supplierId) && supplierId !== NO_SUPPLIER;
  const owed = hasSupplier && Boolean(payLater);
  // nobody to owe once the supplier is cleared
  useEffect(() => {
    if (!hasSupplier) form.setValue("payLater", false);
  }, [hasSupplier, form]);
  let total: number | null = null;
  try {
    const q = Number(qty);
    if (Number.isInteger(q) && q > 0 && unitCost) total = toCents(String(unitCost)) * q;
  } catch {
    total = null;
  }

  return (
    <Dialog open={product != null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Stock in · {product?.name}</DialogTitle>
          <DialogDescription>Currently {product?.quantity} in stock.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(() => save.mutate(form.getValues()))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={save.error ? errorMessage(save.error) : null} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="quantity"
                label="Quantity received"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                autoFocus
              />
              <TextField
                control={form.control}
                name="unitCost"
                label="Cost per item"
                inputMode="decimal"
              />
            </div>
            <TextField
              control={form.control}
              name="date"
              label="Date received"
              type="date"
              max={todayISO()}
            />
            <SelectField
              control={form.control}
              name="supplierId"
              label="Supplier (optional)"
              options={[
                { value: NO_SUPPLIER, label: "No supplier" },
                ...suppliers.map((s) => ({ value: String(s.id), label: s.name })),
              ]}
              description={
                suppliers.length === 0
                  ? "Add suppliers on the Customers & suppliers page."
                  : undefined
              }
            />
            {hasSupplier && (
              <CheckboxField
                control={form.control}
                name="payLater"
                label="Pay the supplier later"
                description={
                  total != null
                    ? `You will owe ${money(total)}. It becomes an expense when you pay.`
                    : "It becomes an expense when you pay."
                }
              />
            )}
            {owed ? (
              <TextField control={form.control} name="dueDate" label="Pay by" type="date" />
            ) : (
              <CheckboxField
                control={form.control}
                name="recordExpense"
                label="Record as an expense"
                description={
                  total != null
                    ? `Adds ${money(total)} to Inventory Purchase expenses.`
                    : "Adds quantity × cost to Inventory Purchase expenses."
                }
              />
            )}
            <TextareaField
              control={form.control}
              name="note"
              label="Note (optional)"
              placeholder="e.g. invoice number"
            />
            <Button type="submit" size="lg" disabled={save.isPending}>
              {save.isPending
                ? "Saving…"
                : recordExpense && !owed && total != null
                  ? `Receive stock · ${money(total)}`
                  : "Receive stock"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

const REASON_OPTIONS = STOCK_OUT_REASONS.map((r) => ({ value: r, label: STOCK_OUT_LABELS[r] }));

export function StockOutDialog({ product, onOpenChange }: DialogProps) {
  const money = useMoney();
  const refresh = useRefreshStock();
  const form = useForm<StockOutInput, unknown, z.output<typeof stockOutSchema>>({
    resolver: zodResolver(stockOutSchema),
  });

  useEffect(() => {
    if (product)
      form.reset({ productId: product.id, quantity: "", reason: "adjustment", note: "" });
  }, [product, form]);

  const [qty, reason, purchaseId] = form.watch(["quantity", "reason", "purchaseId"]);
  const { data: purchases = [] } = useQuery({
    ...productPurchasesQuery(product?.id ?? 0),
    enabled: product != null && reason === "return",
  });
  const purchase = purchases.find((p) => String(p.id) === purchaseId);
  // the newest purchase is the likeliest; the owner can pick another
  const newest = purchases[0]?.id;
  useEffect(() => {
    form.setValue("purchaseId", reason === "return" && newest ? String(newest) : undefined);
  }, [reason, newest, form]);

  const returnEffect = () => {
    if (!purchase) return "What you owe and what you paid stay the same.";
    const q = Number(qty);
    if (!Number.isInteger(q) || q <= 0) return "Lowers what you owe for this purchase.";
    if (q > purchase.quantity) return `Only ${purchase.quantity} came from this purchase.`;
    const value = Math.round((purchase.amount * q) / purchase.quantity);
    const owedLess = Math.min(value, purchase.remainingBalance);
    return [
      owedLess > 0 && `You will owe ${money(owedLess)} less.`,
      value > owedLess &&
        `${money(value - owedLess)} counts as money ${purchase.supplierName} gives back to you.`,
    ]
      .filter(Boolean)
      .join(" ");
  };

  const save = useMutation({
    mutationFn: (v: StockOutInput) => stockOutFn({ data: v }),
    onSuccess: async (r) => {
      toast.success(
        `${r.name}: stock is now ${r.quantity}${r.owedLess > 0 ? ` · you owe ${money(r.owedLess)} less` : ""}`,
      );
      onOpenChange(false);
      await refresh();
    },
  });
  useClearErrorOnClose(product != null, save);

  return (
    <Dialog open={product != null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Stock out · {product?.name}</DialogTitle>
          <DialogDescription>
            For stock that leaves without a sale. Record sales on the Sell page instead. Currently{" "}
            {product?.quantity} in stock.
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
              name="quantity"
              label="Quantity removed"
              type="number"
              inputMode="numeric"
              min={1}
              max={product?.quantity}
              step={1}
              autoFocus
            />
            <SelectField
              control={form.control}
              name="reason"
              label="Reason"
              options={REASON_OPTIONS}
            />
            {reason === "return" && purchases.length > 0 && (
              <SelectField
                control={form.control}
                name="purchaseId"
                label="From which purchase?"
                options={[
                  ...purchases.map((p) => ({
                    value: String(p.id),
                    label: `${p.supplierName} · ${p.quantity} on ${format(parseISO(p.date), "d MMM yyyy")}`,
                  })),
                  { value: NO_SUPPLIER, label: "Another supplier or purchase" },
                ]}
                description={returnEffect()}
              />
            )}
            <TextareaField control={form.control} name="note" label="Note (optional)" />
            <Button
              type="submit"
              size="lg"
              variant="destructive"

              disabled={save.isPending}
            >
              {save.isPending ? "Saving…" : "Remove stock"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** By direction and reason: "return" means one thing coming in and another going out. */
const MOVEMENT_LABELS: Record<string, string> = {
  "in:purchase": "Stock received",
  "in:return": "Put back into stock",
  "in:adjustment": "Put back into stock",
  "out:sale": "Sold",
  "out:credit_sale": "Sold on credit",
  "out:adjustment": "Damaged, expired or lost",
  "out:return": "Returned to supplier",
};

export function HistoryDialog({
  productId,
  onOpenChange,
}: {
  productId: number | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { data, isPending } = useQuery({
    ...productHistoryQuery(productId ?? 0),
    enabled: productId != null,
  });
  return (
    <Dialog open={productId != null} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Stock history{data ? ` · ${data.product.name}` : ""}</DialogTitle>
          <DialogDescription>
            {data ? `${data.product.quantity} in stock now.` : "Loading…"}
          </DialogDescription>
        </DialogHeader>
        {isPending ? null : data && data.movements.length === 0 ? (
          <p className="text-sm text-muted-foreground">No stock movements yet.</p>
        ) : (
          <ul className="divide-y text-sm">
            {data?.movements.map((m) => (
              <li key={m.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <div className="font-medium">
                    {MOVEMENT_LABELS[`${m.type}:${m.reason}`] ?? m.reason}
                  </div>
                  <div className="text-muted-foreground">
                    {formatTime(m.createdAt, "d MMM yyyy, HH:mm")}
                    {m.byName ? ` · ${m.byName}` : ""}
                    {m.note ? ` · ${m.note}` : ""}
                  </div>
                </div>
                <Badge variant={m.type === "in" ? "secondary" : "outline"} className="tabular-nums">
                  {m.type === "in" ? "+" : "−"}
                  {m.quantity}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
