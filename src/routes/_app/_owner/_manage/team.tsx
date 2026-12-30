import { zodResolver } from "@hookform/resolvers/zod";
import { queryOptions, useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { formatDistanceToNow } from "date-fns";
import { MoreHorizontalIcon, UserPlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import { TabIntro } from "#/components/app-shell";
import { TabPending } from "#/components/loading";
import { FormError, TextField } from "#/components/form-fields";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "#/components/ui/alert-dialog";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { Form } from "#/components/ui/form";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { errorMessage } from "#/lib/session";
import { createCashierSchema, resetCashierPasswordSchema } from "#/server/auth.schemas";
import {
  createCashierFn,
  deleteCashierFn,
  listCashiersFn,
  resetCashierPasswordFn,
  setCashierDisabledFn,
} from "#/server/team.functions";

const cashiersQuery = queryOptions({
  queryKey: ["team", "cashiers"],
  queryFn: () => listCashiersFn(),
});

export const Route = createFileRoute("/_app/_owner/_manage/team")({
  head: () => ({ meta: [{ title: "Cashiers · BizTrack" }] }),
  loader: ({ context }) => context.queryClient.ensureQueryData(cashiersQuery),
  pendingComponent: TabPending,
  component: TeamPage,
});

type Cashier = Awaited<ReturnType<typeof listCashiersFn>>[number];

function TeamPage() {
  const { data: cashiers } = useSuspenseQuery(cashiersQuery);
  const [toDelete, setToDelete] = useState<Cashier | null>(null);
  const [resetting, setResetting] = useState<Cashier | null>(null);
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["team"] });

  const toggle = useMutation({
    mutationFn: (c: Cashier) => setCashierDisabledFn({ data: { id: c.id, disabled: !c.banned } }),
    onSuccess: (_, c) => {
      toast.success(c.banned ? `${c.name} can sign in again` : `${c.name} has been disabled`);
      return refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: (c: Cashier) => deleteCashierFn({ data: { id: c.id } }),
    onSuccess: (_, c) => {
      toast.success(`${c.name} was deleted`);
      setToDelete(null);
      return refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <TabIntro
        description="Cashiers can only record sales. They can't see reports, expenses, stock or credit."
        actions={<AddCashierDialog onCreated={refresh} />}
      />
      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {cashiers.length === 0 ? (
            <p className="p-6 text-center text-muted-foreground">
              No cashiers yet. Add one to let staff record sales.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead className="hidden sm:table-cell">Email</TableHead>
                  <TableHead className="hidden md:table-cell">Last active</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {cashiers.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <div className="font-medium">{c.name}</div>
                      <div className="text-xs text-muted-foreground sm:hidden">{c.email}</div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{c.email}</TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">
                      {c.lastActiveAt
                        ? formatDistanceToNow(c.lastActiveAt, { addSuffix: true })
                        : "Never"}
                    </TableCell>
                    <TableCell>
                      {c.banned ? (
                        <Badge variant="destructive">Disabled</Badge>
                      ) : (
                        <Badge variant="secondary">Active</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={`Actions for ${c.name}`}>
                            <MoreHorizontalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setResetting(c)}>
                            Reset password…
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => toggle.mutate(c)}>
                            {c.banned ? "Enable" : "Disable"}
                          </DropdownMenuItem>
                          <DropdownMenuItem variant="destructive" onSelect={() => setToDelete(c)}>
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <ResetPasswordDialog cashier={resetting} onOpenChange={(o) => !o && setResetting(null)} />
      <AlertDialog open={toDelete != null} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {toDelete?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              They will no longer be able to sign in. Sales they recorded and their activity log are
              kept.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-white hover:bg-destructive/90"
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (toDelete) remove.mutate(toDelete);
              }}
            >
              Delete cashier
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

type ResetValues = z.input<typeof resetCashierPasswordSchema>;

function ResetPasswordDialog({
  cashier,
  onOpenChange,
}: {
  cashier: Cashier | null;
  onOpenChange: (open: boolean) => void;
}) {
  const form = useForm<ResetValues>({
    resolver: zodResolver(resetCashierPasswordSchema),
    defaultValues: { id: "", password: "" },
  });
  const save = useMutation({
    mutationFn: (v: ResetValues) => resetCashierPasswordFn({ data: v }),
    onSuccess: () => {
      toast.success(`New password set for ${cashier?.name}`);
      onOpenChange(false);
    },
  });
  const { reset } = save;
  useEffect(() => {
    if (!cashier) return;
    form.reset({ id: cashier.id, password: "" });
    reset();
  }, [cashier, form, reset]);

  return (
    <Dialog open={cashier != null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reset password for {cashier?.name}</DialogTitle>
          <DialogDescription>
            They are signed out everywhere and must sign in with the new password.
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={save.error ? errorMessage(save.error) : null} />
            <TextField
              control={form.control}
              name="password"
              label="New password"
              type="password"
              autoComplete="new-password"
              description="At least 8 characters. Tell it to your cashier yourself."
            />
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Set new password"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

type CashierValues = z.input<typeof createCashierSchema>;

function AddCashierDialog({ onCreated }: { onCreated: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const form = useForm<CashierValues>({
    resolver: zodResolver(createCashierSchema),
    defaultValues: { name: "", email: "", phone: "", password: "" },
  });
  const create = useMutation({
    mutationFn: (v: CashierValues) => createCashierFn({ data: v }),
    onSuccess: async () => {
      toast.success("Cashier account created");
      setOpen(false);
      form.reset();
      await onCreated();
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) create.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <UserPlusIcon /> Add cashier
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Add cashier</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit((v) => create.mutate(v))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={create.error ? errorMessage(create.error) : null} />
            <TextField control={form.control} name="name" label="Full name" autoFocus />
            <TextField control={form.control} name="email" label="Email" type="email" />
            <TextField control={form.control} name="phone" label="Phone (optional)" type="tel" />
            <TextField
              control={form.control}
              name="password"
              label="Temporary password"
              type="password"
              autoComplete="new-password"
              description="At least 8 characters. They can change it in Settings."
            />
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? "Creating…" : "Create cashier"}
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
