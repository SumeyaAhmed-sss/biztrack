import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import { FormError, TextField, TextareaField } from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "#/components/ui/dialog";
import { Form } from "#/components/ui/form";
import { useClearErrorOnClose } from "#/hooks/use-clear-error";
import { CREDIT_KEYS, SUPPLIER_KEYS } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { createCustomerFn, updateCustomerFn } from "#/server/credit.functions";
import { type CustomerInput, customerSchema } from "#/server/credit.schemas";
import { createSupplierFn, updateSupplierFn } from "#/server/supplier.functions";
import { supplierSchema } from "#/server/supplier.schemas";

export type ContactKind = "customer" | "supplier";

export type EditableContact = {
  id: number;
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
};

const KINDS = {
  customer: {
    noun: "customer",
    Noun: "Customer",
    nameLabel: "Full name",
    emailHint: "Used to send online payment links.",
    schema: customerSchema,
    create: createCustomerFn,
    update: updateCustomerFn,
    keys: CREDIT_KEYS,
  },
  supplier: {
    noun: "supplier",
    Noun: "Supplier",
    nameLabel: "Supplier name",
    emailHint: undefined,
    schema: supplierSchema,
    create: createSupplierFn,
    update: updateSupplierFn,
    keys: SUPPLIER_KEYS,
  },
} as const;

const EMPTY: CustomerInput = { name: "", phone: "", email: "", address: "" };

/** Add or edit a customer or a supplier: both have the same contact details. */
export function ContactDialog({
  kind,
  open,
  onOpenChange,
  contact,
  onCreated,
}: {
  kind: ContactKind;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contact?: EditableContact | null;
  onCreated?: (id: number) => void;
}) {
  const k = KINDS[kind];
  const qc = useQueryClient();
  const form = useForm<CustomerInput, unknown, z.output<typeof customerSchema>>({
    resolver: zodResolver(k.schema),
    defaultValues: EMPTY,
  });
  useEffect(() => {
    if (!open) return;
    form.reset(
      contact
        ? {
            name: contact.name,
            phone: contact.phone,
            email: contact.email ?? "",
            address: contact.address ?? "",
          }
        : EMPTY,
    );
  }, [open, contact, form]);

  const save = useMutation({
    mutationFn: async (v: CustomerInput) => {
      if (contact) {
        await k.update({ data: { ...v, id: contact.id } });
        return contact.id;
      }
      return (await k.create({ data: v })).id;
    },
    onSuccess: async (id) => {
      toast.success(`${k.Noun} ${contact ? "updated" : "added"}`);
      onOpenChange(false);
      await Promise.all(k.keys.map((queryKey) => qc.invalidateQueries({ queryKey })));
      if (!contact) onCreated?.(id);
    },
  });
  useClearErrorOnClose(open, save);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{`${contact ? "Edit" : "Add"} ${k.noun}`}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(() => save.mutate(form.getValues()))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={save.error ? errorMessage(save.error) : null} />
            <TextField control={form.control} name="name" label={k.nameLabel} autoFocus />
            <TextField
              control={form.control}
              name="phone"
              label="Phone number"
              type="tel"
              inputMode="tel"
              placeholder="0911234567"
            />
            <TextField
              control={form.control}
              name="email"
              label="Email (optional)"
              type="email"
              description={k.emailHint}
            />
            <TextareaField control={form.control} name="address" label="Address (optional)" />
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : contact ? "Save changes" : `Add ${k.noun}`}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
