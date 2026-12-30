import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { format } from "date-fns";
import {
  ArrowLeftIcon,
  BellOffIcon,
  CheckCircle2Icon,
  OctagonAlertIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { toast } from "sonner";

import { PageHeader } from "#/components/app-shell";
import { formatTime } from "#/lib/format";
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
import { stagnantQuery } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { dismissStagnantFn } from "#/server/inventory.functions";

export const Route = createFileRoute("/_app/_owner/inventory/stagnant")({
  loader: ({ context }) => context.queryClient.ensureQueryData(stagnantQuery()),
  head: () => ({ meta: [{ title: "Slow-moving stock · BizTrack" }] }),
  component: StagnantPage,
});

function StagnantPage() {
  const { data } = useSuspenseQuery(stagnantQuery());
  const money = useMoney();
  const qc = useQueryClient();

  const dismiss = useMutation({
    mutationFn: (id: number) => dismissStagnantFn({ data: { id } }),
    onSuccess: async (r) => {
      toast.success(`${r.name}: alert hidden until ${format(r.snoozeUntil, "d MMM")}`);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["stagnant"] }),
        qc.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const tiedUp = data.reduce((s, p) => s + p.quantity * p.costPrice, 0);

  return (
    <>
      <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
        <Link to="/inventory">
          <ArrowLeftIcon /> Inventory
        </Link>
      </Button>
      <PageHeader title="Slow-moving stock" description="No sales for 30 days or more." />

      {data.length === 0 ? (
        <Card>
          <CardContent className="flex items-center gap-2 text-muted-foreground">
            <CheckCircle2Icon className="size-4" /> Everything in stock has sold in the last 30
            days.
          </CardContent>
        </Card>
      ) : (
        <>
          <p className="mb-4 text-sm">
            <strong>{money(tiedUp)}</strong> is tied up in {data.length} slow-moving product
            {data.length === 1 ? "" : "s"} (at cost).
          </p>
          <Card className="gap-0 py-0">
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead className="text-right">Unsold for</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">In stock</TableHead>
                    <TableHead>Suggestion</TableHead>
                    <TableHead className="w-36" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <div className="font-medium">{p.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {p.lastSaleDate
                            ? `Last sold ${formatTime(p.lastSaleDate, "d MMM yyyy")}`
                            : "Never sold"}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{p.days} days</TableCell>
                      <TableCell className="hidden text-right tabular-nums sm:table-cell">
                        {p.quantity}
                      </TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-1.5">
                          {p.severity === "danger" ? (
                            <OctagonAlertIcon className="size-4 text-destructive" aria-hidden />
                          ) : (
                            <TriangleAlertIcon className="size-4 text-warning" aria-hidden />
                          )}
                          {p.suggestion}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        {p.snoozedUntil ? (
                          <Badge variant="outline" className="gap-1">
                            <BellOffIcon className="size-3" aria-hidden />
                            Hidden until {format(p.snoozedUntil, "d MMM")}
                          </Badge>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={dismiss.isPending}
                            onClick={() => dismiss.mutate(p.id)}
                          >
                            <BellOffIcon /> Dismiss 7 days
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
    </>
  );
}
