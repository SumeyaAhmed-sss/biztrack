import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";

import { TabPending } from "#/components/loading";
import { formatTime } from "#/lib/format";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { useMoney } from "#/hooks/use-money";
import { activityDetails, activityLabel } from "#/lib/activity";
import { listActivityFn } from "#/server/team.functions";

const search = z.object({
  actor: z.string().optional(),
  page: z.number().int().min(1).optional(),
});

const activityQuery = (actorId: string | undefined, page: number) =>
  queryOptions({
    queryKey: ["activity", actorId ?? "all", page],
    queryFn: () => listActivityFn({ data: { actorId, page } }),
  });

export const Route = createFileRoute("/_app/_owner/_manage/activity")({
  validateSearch: search,
  loaderDeps: ({ search: s }) => ({ actor: s.actor, page: s.page ?? 1 }),
  loader: ({ context, deps }) =>
    context.queryClient.ensureQueryData(activityQuery(deps.actor, deps.page)),
  head: () => ({ meta: [{ title: "Activity log · BizTrack" }] }),
  pendingComponent: TabPending,
  component: ActivityPage,
});

const ALL = "__all";

function ActivityPage() {
  const { actor, page = 1 } = Route.useSearch();
  const money = useMoney();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data } = useSuspenseQuery(activityQuery(actor, page));

  return (
    <>
      <div className="mb-4">
        <Select
          value={actor ?? ALL}
          onValueChange={(v) =>
            navigate({ search: { actor: v === ALL ? undefined : v, page: undefined } })
          }
        >
          <SelectTrigger className="w-56">
            <SelectValue>
              {actor
                ? `${data.members.find((m) => m.id === actor)?.name ?? "Unknown"} (cashier)`
                : "Everyone"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Everyone</SelectItem>
            {data.members.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.name} (cashier)
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {data.items.length === 0 ? (
            <p className="p-6 text-center text-muted-foreground">No activity yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>Who</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead className="hidden lg:table-cell">Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatTime(item.createdAt, "d MMM yyyy, HH:mm")}
                    </TableCell>
                    <TableCell>
                      <span className="font-medium">{item.actorName}</span>
                      {item.actorRole && (
                        <Badge variant="outline" className="ml-2 capitalize">
                          {item.actorRole}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>{activityLabel(item.action)}</TableCell>
                    <TableCell className="hidden max-w-sm truncate text-muted-foreground lg:table-cell">
                      {activityDetails(item.action, item.details, money)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <div className="mt-4 flex justify-end gap-2">
        <Button variant="outline" disabled={page <= 1} asChild={page > 1}>
          {page > 1 ? (
            <Link from={Route.fullPath} search={(s) => ({ ...s, page: page - 1 })}>
              Previous
            </Link>
          ) : (
            "Previous"
          )}
        </Button>
        <Button variant="outline" disabled={!data.hasMore} asChild={data.hasMore}>
          {data.hasMore ? (
            <Link from={Route.fullPath} search={(s) => ({ ...s, page: page + 1 })}>
              Next
            </Link>
          ) : (
            "Next"
          )}
        </Button>
      </div>
    </>
  );
}
