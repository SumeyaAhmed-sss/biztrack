import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import {
  MoreHorizontalIcon,
  OctagonAlertIcon,
  PlusIcon,
  RepeatIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { FormError, SelectField, TextField } from "#/components/form-fields";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { Form } from "#/components/ui/form";
import { todayISO } from "#/domain/dates";
import { useClearErrorOnClose } from "#/hooks/use-clear-error";
import { centsToInput, useMoney } from "#/hooks/use-money";
import { MONEY_KEYS, categoriesQuery, recurringQuery } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { cn } from "cn";
import {
  deleteRecurringFn,
  listRecurringFn,
  recordRecurringFn,
  saveRecurringFn,
  setRecurringActiveFn,
  skipRecurringFn,
} from "#/server/notifications.functions";
import {
  RECURRENCE_LABELS,
  type RecordRecurringInput,
  type RecurringInput,
  recordRecurringSchema,
  recurringSchema,
} from "#/server/recurring.schemas";
import { FORM_PAYMENT_METHODS, PAYMENT_METHOD_LABELS } from "#/server/transactions.schemas";

export const Route = createFileRoute("/_app/_owner/recurring")({
  loader: ({ context }) => context.queryClient.ensureQueryData(recurringQuery()),
  head: () => ({ meta: [{ title: "Recurring bills · BizTrack" }] }),
  component: RecurringPage,
});

type Item = Awaited<ReturnType<typeof listRecurringFn>>[number];

function useRefresh() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [...MONEY_KEYS, ["recurring"]].map((queryKey) => qc.invalidateQueries({ queryKey })),
    );
}

function dueText(i: Item) {
  if (!i.active) return "Paused";
  if (!i.due) return `Next: ${format(parseISO(i.nextDueDate), "d MMM yyyy")}`;
  if (i.due.status === "overdue")
    return `Overdue by ${i.due.days} day${i.due.days === 1 ? "" : "s"}`;
  if (i.due.status === "due") return "Due today";
  return `Due in ${i.due.days} day${i.due.days === 1 ? "" : "s"}`;
}

function RecurringPage() {
  const { data } = useSuspenseQuery(recurringQuery());
  const money = useMoney();
  const refresh = useRefresh();
  const [editing, setEditing] = useState<Item | "new" | null>(null);
  const [recording, setRecording] = useState<Item | null>(null);
  const [toDelete, setToDelete] = useState<Item | null>(null);

  const act = useMutation({
    mutationFn: async ({ kind, item }: { kind: "skip" | "pause" | "resume"; item: Item }) => {
      switch (kind) {
        case "skip": {
          const r = await skipRecurringFn({
            data: { id: item.id, dueDate: item.nextDueDate },
          });
          return `Skipped. Next due ${format(parseISO(r.nextDueDate), "d MMM")}.`;
        }
        case "pause":
        case "resume":
          await setRecurringActiveFn({ data: { id: item.id, active: kind === "resume" } });
          return kind === "pause" ? "Reminders paused" : "Reminders resumed";
      }
    },
    onSuccess: async (msg) => {
      toast.success(msg);
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: (id: number) => deleteRecurringFn({ data: { id } }),
    onSuccess: async () => {
      toast.success("Recurring bill deleted");
      setToDelete(null);
      await refresh();
    },
  });

  const monthly = data
    .filter((i) => i.active)
    .reduce(
      (s, i) => s + (i.recurrence === "monthly" ? i.amount : Math.round((i.amount * 52) / 12)),
      0,
    );

  return (
    <>
      <PageHeader
        title="Recurring bills"
        description="You'll be reminded 3 days before each is due."
        actions={
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> Add recurring bill
          </Button>
        }
      />
      {data.length > 0 && (
        <p className="mb-4 text-sm">
          About <strong>{money(monthly)}</strong> per month in active recurring bills.
        </p>
      )}
      {data.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-8 text-center text-muted-foreground">
            <RepeatIcon className="size-8" aria-hidden />
            <p>No recurring bills yet. Add your rent or salaries to get reminders.</p>
            <Button onClick={() => setEditing("new")}>
              <PlusIcon /> Add recurring bill
            </Button>
          </CardContent>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.map((i) => (
            <li key={i.id}>
              <Card
                className={cn(
                  "py-4",
                  i.due?.status === "overdue" && "ring-1 ring-destructive/40",
                  (i.due?.status === "due" || i.due?.status === "upcoming") &&
                    "ring-1 ring-warning/40",
                  !i.active && "opacity-60",
                )}
              >
                <CardContent className="flex flex-wrap items-center gap-3 px-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      {i.name}
                      <Badge variant="neutral">{RECURRENCE_LABELS[i.recurrence]}</Badge>
                    </div>
                    <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                      {i.due?.status === "overdue" && (
                        <OctagonAlertIcon className="size-4 text-destructive" aria-hidden />
                      )}
                      {(i.due?.status === "due" || i.due?.status === "upcoming") && (
                        <TriangleAlertIcon className="size-4 text-warning" aria-hidden />
                      )}
                      {dueText(i)} · {i.categoryName}
                    </div>
                  </div>
                  <div className="text-right font-semibold tabular-nums">{money(i.amount)}</div>
                  {i.active && i.due && (
                    <Button size="sm" disabled={act.isPending} onClick={() => setRecording(i)}>
                      Record now
                    </Button>
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={`Actions for ${i.name}`}>
                        <MoreHorizontalIcon />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {i.active && (
                        <>
                          <DropdownMenuItem onSelect={() => setRecording(i)}>
                            Record as paid…
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => act.mutate({ kind: "skip", item: i })}>
                            Skip this one
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                        </>
                      )}
                      <DropdownMenuItem onSelect={() => setEditing(i)}>Edit</DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() =>
                          act.mutate({ kind: i.active ? "pause" : "resume", item: i })
                        }
                      >
                        {i.active ? "Pause reminders" : "Resume reminders"}
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" onSelect={() => setToDelete(i)}>
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <RecurringDialog
        item={editing === "new" ? null : editing}
        open={editing != null}
        onOpenChange={(o) => !o && setEditing(null)}
      />
      <RecordDialog item={recording} onOpenChange={(o) => !o && setRecording(null)} />
      <ConfirmDialog
        open={toDelete != null}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={`Delete "${toDelete?.name}"?`}
        description="Reminders stop. Expenses you already recorded are kept."
        pending={remove.isPending}
        onConfirm={() => toDelete && remove.mutate(toDelete.id)}
      />
    </>
  );
}

const PAYMENT_OPTIONS = FORM_PAYMENT_METHODS.map((m) => ({
  value: m,
  label: PAYMENT_METHOD_LABELS[m],
}));

/** What was actually paid this time: the amount can differ from the usual one. */
function RecordDialog({
  item,
  onOpenChange,
}: {
  item: Item | null;
  onOpenChange: (open: boolean) => void;
}) {
  const refresh = useRefresh();
  const form = useForm<RecordRecurringInput, unknown, z.output<typeof recordRecurringSchema>>({
    resolver: zodResolver(recordRecurringSchema),
  });
  useEffect(() => {
    if (item)
      form.reset({
        id: item.id,
        dueDate: item.nextDueDate,
        amount: centsToInput(item.amount),
        paymentMethod: "cash",
      });
  }, [item, form]);

  const record = useMutation({
    mutationFn: (v: RecordRecurringInput) => recordRecurringFn({ data: v }),
    onSuccess: async (r) => {
      toast.success(
        `${r.name} recorded as an expense. Next due ${format(parseISO(r.nextDueDate), "d MMM")}.`,
      );
      onOpenChange(false);
      await refresh();
    },
  });
  useClearErrorOnClose(item != null, record);

  return (
    <Dialog open={item != null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record {item?.name}</DialogTitle>
          <DialogDescription>
            {item && `Due ${format(parseISO(item.nextDueDate), "d MMM yyyy")}. `}
            This adds an expense and moves the bill to its next due date.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(() => record.mutate(form.getValues()))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={record.error ? errorMessage(record.error) : null} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="amount"
                label="Amount paid"
                inputMode="decimal"
              />
              <SelectField
                control={form.control}
                name="paymentMethod"
                label="Paid with"
                options={PAYMENT_OPTIONS}
              />
            </div>
            <Button type="submit" disabled={record.isPending}>
              {record.isPending ? "Saving…" : "Record expense"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

const RECURRENCE_OPTIONS = (["monthly", "weekly"] as const).map((r) => ({
  value: r,
  label: RECURRENCE_LABELS[r],
}));

function RecurringDialog({
  item,
  open,
  onOpenChange,
}: {
  item: Item | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const refresh = useRefresh();
  const { data: cats = [] } = useQuery({ ...categoriesQuery("expense"), enabled: open });
  const form = useForm<RecurringInput, unknown, z.output<typeof recurringSchema>>({
    resolver: zodResolver(recurringSchema),
  });

  useEffect(() => {
    if (!open) return;
    form.reset(
      item
        ? {
            name: item.name,
            amount: centsToInput(item.amount),
            categoryId: String(item.categoryId),
            recurrence: item.recurrence,
            nextDueDate: item.nextDueDate,
          }
        : { name: "", amount: "", categoryId: "", recurrence: "monthly", nextDueDate: todayISO() },
    );
  }, [open, item, form]);

  const save = useMutation({
    mutationFn: (v: RecurringInput) =>
      saveRecurringFn({ data: { ...v, ...(item ? { id: item.id } : {}) } }),
    onSuccess: async () => {
      toast.success(item ? "Recurring bill updated" : "Recurring bill added");
      onOpenChange(false);
      await refresh();
    },
  });
  useClearErrorOnClose(open, save);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item ? "Edit recurring bill" : "Add recurring bill"}</DialogTitle>
          <DialogDescription>
            It isn't added to your expenses until you use “Record now”.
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
              name="name"
              label="Name"
              placeholder="e.g. Shop rent"
              autoFocus
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="amount"
                label="Amount"
                inputMode="decimal"
                placeholder="0.00"
              />
              <SelectField
                control={form.control}
                name="categoryId"
                label="Category"
                options={cats.map((c) => ({ value: String(c.id), label: c.name }))}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                control={form.control}
                name="recurrence"
                label="How often"
                options={RECURRENCE_OPTIONS}
              />
              <TextField control={form.control} name="nextDueDate" label="Next due" type="date" />
            </div>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
