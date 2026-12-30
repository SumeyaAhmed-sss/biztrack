import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "#/components/app-shell";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { EquityDialog } from "#/components/dashboard/equity-dialog";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { useMoney } from "#/hooks/use-money";
import { equityQuery } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { type listEquityFn, deleteEquityEntryFn } from "#/server/dashboard.functions";

export const Route = createFileRoute("/_app/_owner/equity")({
  loader: ({ context }) => context.queryClient.ensureQueryData(equityQuery()),
  head: () => ({ meta: [{ title: "Capital & withdrawals · BizTrack" }] }),
  component: EquityPage,
});

type Entry = Awaited<ReturnType<typeof listEquityFn>>[number];

function EquityPage() {
  const { data } = useSuspenseQuery(equityQuery());
  const money = useMoney();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [toDelete, setToDelete] = useState<Entry | null>(null);

  const remove = useMutation({
    mutationFn: (id: number) => deleteEquityEntryFn({ data: { id } }),
    onSuccess: async () => {
      toast.success("Entry deleted");
      await Promise.all(
        [["equity"], ["dashboard"]].map((queryKey) => qc.invalidateQueries({ queryKey })),
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setToDelete(null),
  });

  return (
    <>
      <PageHeader
        title="Capital & withdrawals"
        actions={
          <Button onClick={() => setAdding(true)}>
            <PlusIcon /> Add entry
          </Button>
        }
      />
      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {data.length === 0 ? (
            <p className="p-8 text-center text-muted-foreground">
              No entries yet. Start with the money you opened the business with.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="hidden sm:table-cell">Note</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell className="whitespace-nowrap">
                      {format(parseISO(e.date), "d MMM yyyy")}
                    </TableCell>
                    <TableCell>
                      <Badge variant={e.type === "contribution" ? "success" : "neutral"}>
                        {e.type === "contribution" ? "Capital added" : "Withdrawal"}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden max-w-xs truncate text-muted-foreground sm:table-cell">
                      {e.note}
                    </TableCell>
                    <TableCell className="figure text-right font-medium">
                      {e.type === "drawing" ? "−" : ""}
                      {money(e.amount)}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Delete entry"
                        onClick={() => setToDelete(e)}
                      >
                        <Trash2Icon />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <EquityDialog open={adding} onOpenChange={setAdding} />
      <ConfirmDialog
        open={toDelete != null}
        onOpenChange={(o) => !o && setToDelete(null)}
        title="Delete this entry?"
        description={
          toDelete &&
          `${money(toDelete.amount)} on ${format(parseISO(toDelete.date), "d MMM yyyy")}. Your owner equity will be recalculated. This can't be undone.`
        }
        pending={remove.isPending}
        onConfirm={() => toDelete && remove.mutate(toDelete.id)}
      />
    </>
  );
}
