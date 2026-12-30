import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import { FormError, SelectField, TextField, TextareaField } from "#/components/form-fields";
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
import { errorMessage } from "#/lib/session";
import { addEquityEntryFn } from "#/server/dashboard.functions";
import { type EquityInput, equitySchema } from "#/server/dashboard.schemas";

const TYPE_OPTIONS = [
  { value: "contribution", label: "Capital added (money I put in)" },
  { value: "drawing", label: "Withdrawal (money I took out)" },
];

const empty = (): EquityInput => ({ type: "contribution", amount: "", date: todayISO(), note: "" });

/** Record owner capital contributions / withdrawals (affects owner equity only). */
export function EquityDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const form = useForm<EquityInput, unknown, z.output<typeof equitySchema>>({
    resolver: zodResolver(equitySchema),
    defaultValues: empty(),
  });
  useEffect(() => {
    if (open) form.reset(empty());
  }, [open, form]);

  const save = useMutation({
    mutationFn: (v: EquityInput) => addEquityEntryFn({ data: v }),
    onSuccess: async () => {
      toast.success("Owner equity updated");
      onOpenChange(false);
      await Promise.all(
        [["equity"], ["dashboard"]].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
    },
  });
  useClearErrorOnClose(open, save);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record capital or withdrawal</DialogTitle>
          <DialogDescription>This changes owner equity, not profit.</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(() => save.mutate(form.getValues()))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={save.error ? errorMessage(save.error) : null} />
            <SelectField control={form.control} name="type" label="Type" options={TYPE_OPTIONS} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="amount"
                label="Amount"
                inputMode="decimal"
                placeholder="0.00"
              />
              <TextField
                control={form.control}
                name="date"
                label="Date"
                type="date"
                max={todayISO()}
              />
            </div>
            <TextareaField control={form.control} name="note" label="Note (optional)" />
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
