import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import { CheckboxField, FormError, TextField } from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import { Form } from "#/components/ui/form";
import { toCents } from "#/domain/money";
import { useClearErrorOnClose } from "#/hooks/use-clear-error";
import { centsToInput, useMoney } from "#/hooks/use-money";
import { STOCK_KEYS } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { createProductFn, updateProductFn } from "#/server/inventory.functions";
import { type NewProductInput, newProductSchema } from "#/server/inventory.schemas";

export type EditableProduct = {
  id: number;
  name: string;
  quantity: number;
  costPrice: number;
  sellingPrice: number;
  lowStockThreshold: number;
  expiryDate: string | null;
};

const EMPTY: NewProductInput = {
  name: "",
  quantity: "0",
  costPrice: "",
  sellingPrice: "",
  lowStockThreshold: "5",
  expiryDate: "",
  countAsCapital: true,
};

/** The price is allowed to be below cost (clearance), but it is often a typo. */
function isBelowCost(cost: string, price: string) {
  try {
    return Boolean(cost && price) && toCents(price) < toCents(cost);
  } catch {
    return false;
  }
}

/** Value of the opening stock, or 0 while the form isn't filled in. */
function stockValue(quantity: unknown, cost: string) {
  const q = Number(quantity);
  if (!Number.isInteger(q) || q <= 0 || !cost) return 0;
  try {
    return toCents(cost) * q;
  } catch {
    return 0;
  }
}

/** Add a product (with opening stock) or edit an existing product's details. */
export function ProductDialog({
  open,
  onOpenChange,
  product,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product?: EditableProduct | null;
}) {
  const qc = useQueryClient();
  const form = useForm<NewProductInput, unknown, z.output<typeof newProductSchema>>({
    // When editing, `quantity` holds the current stock and is ignored on save.
    resolver: zodResolver(newProductSchema),
    defaultValues: EMPTY,
  });

  const money = useMoney();
  const belowCost = isBelowCost(...form.watch(["costPrice", "sellingPrice"]));
  const opening = product ? 0 : stockValue(...form.watch(["quantity", "costPrice"]));

  useEffect(() => {
    if (!open) return;
    form.reset(
      product
        ? {
            name: product.name,
            quantity: String(product.quantity),
            costPrice: centsToInput(product.costPrice),
            sellingPrice: centsToInput(product.sellingPrice),
            lowStockThreshold: String(product.lowStockThreshold),
            expiryDate: product.expiryDate ?? "",
          }
        : EMPTY,
    );
  }, [open, product, form]);

  const save = useMutation({
    mutationFn: async (v: NewProductInput) => {
      if (product) {
        const { quantity: _ignored, countAsCapital: _capital, ...details } = v;
        await updateProductFn({ data: { ...details, id: product.id } });
      } else {
        await createProductFn({ data: v });
      }
    },
    onSuccess: async () => {
      toast.success(product ? "Product updated" : "Product added");
      onOpenChange(false);
      await Promise.all(STOCK_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
  });
  useClearErrorOnClose(open, save);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        {...(!product && { "aria-describedby": undefined })}
        className="max-h-[90svh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{product ? "Edit product" : "Add product"}</DialogTitle>
          {product && (
            <DialogDescription>
              To change the quantity, use Stock in or Stock out.
            </DialogDescription>
          )}
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(() => save.mutate(form.getValues()))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={save.error ? errorMessage(save.error) : null} />
            <TextField control={form.control} name="name" label="Product name" autoFocus />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="costPrice"
                label="Cost price (each)"
                inputMode="decimal"
                placeholder="0.00"
              />
              <TextField
                control={form.control}
                name="sellingPrice"
                label="Selling price (each)"
                inputMode="decimal"
                placeholder="0.00"
              />
            </div>
            {belowCost && (
              <p
                role="status"
                className="rounded-md bg-warning-soft px-3 py-2 text-sm text-warning"
              >
                The selling price is below cost, so each sale makes a loss.
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {!product && (
                <TextField
                  control={form.control}
                  name="quantity"
                  label="Opening stock"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                />
              )}
              <TextField
                control={form.control}
                name="lowStockThreshold"
                label="Warn when stock is at or below"
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
              />
            </div>
            {opening > 0 && (
              <CheckboxField
                control={form.control}
                name="countAsCapital"
                label="Count this stock as capital you put in"
                description={`Adds ${money(opening)} to owner equity. Untick it if you already recorded that money.`}
              />
            )}
            <TextField
              control={form.control}
              name="expiryDate"
              label="Expiry date (optional)"
              type="date"
              description="For perishable goods. You'll be warned 7 days before."
            />
            <Button type="submit" size="lg" disabled={save.isPending}>
              {save.isPending ? "Saving…" : product ? "Save changes" : "Add product"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
