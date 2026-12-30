import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { RowsSkeleton } from "#/components/loading";
import { formatTime } from "#/lib/format";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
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
import { Tabs, TabsList, TabsTrigger } from "#/components/ui/tabs";
import { isISODate } from "#/domain/dates";
import { adminActivityLogsFn, adminErrorLogsFn } from "#/server/admin.functions";

const ACTION_TYPES = [
  "auth",
  "admin",
  "team",
  "settings",
  "chapa",
  "customer",
  "supplier",
  "expense",
  "revenue",
  "sale",
  "credit",
  "payment",
  "product",
  "stock",
] as const;

const search = z.object({
  tab: z.enum(["activity", "errors"]).optional().catch(undefined),
  from: z.string().refine(isISODate).optional().catch(undefined),
  to: z.string().refine(isISODate).optional().catch(undefined),
  type: z.string().optional().catch(undefined),
  level: z.enum(["error", "warn"]).optional().catch(undefined),
  q: z.string().max(100).optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
});

export const Route = createFileRoute("/admin/_panel/logs")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "Logs · Admin · BizTrack" }] }),
  component: LogsPage,
});

const ALL = "__all";

function LogsPage() {
  const s = Route.useSearch();
  const tab = s.tab ?? "activity";
  const page = s.page ?? 1;
  const navigate = useNavigate({ from: Route.fullPath });
  const [q, setQ] = useState(s.q ?? "");
  const set = (patch: Partial<z.infer<typeof search>>) =>
    navigate({ search: (p) => ({ ...p, ...patch, page: undefined }) });

  const activity = useQuery({
    queryKey: ["admin", "activity", s],
    queryFn: () =>
      adminActivityLogsFn({
        data: { from: s.from, to: s.to, type: s.type, q: s.q, page },
      }),
    enabled: tab === "activity",
  });
  const errors = useQuery({
    queryKey: ["admin", "errors", s],
    queryFn: () =>
      adminErrorLogsFn({ data: { from: s.from, to: s.to, level: s.level, q: s.q, page } }),
    enabled: tab === "errors",
  });
  const hasMore = tab === "activity" ? activity.data?.hasMore : errors.data?.hasMore;

  return (
    <>
      <PageHeader title="Logs" description="Details of money-related actions are hidden." />
      <Tabs
        value={tab}
        onValueChange={(v) =>
          set({ tab: v as "activity" | "errors", type: undefined, level: undefined })
        }
        className="mb-4"
      >
        <TabsList>
          <TabsTrigger value="activity">Activity</TabsTrigger>
          <TabsTrigger value="errors">Errors</TabsTrigger>
        </TabsList>
      </Tabs>

      <form
        className="mb-4 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void set({ q: q.trim() || undefined });
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="from">From</Label>
          <Input
            id="from"
            type="date"
            className="w-40"
            value={s.from ?? ""}
            onChange={(e) => set({ from: e.target.value || undefined })}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="to">To</Label>
          <Input
            id="to"
            type="date"
            className="w-40"
            value={s.to ?? ""}
            onChange={(e) => set({ to: e.target.value || undefined })}
          />
        </div>
        {tab === "activity" ? (
          <div className="grid gap-1.5">
            <Label>Type</Label>
            <Select
              value={s.type ?? ALL}
              onValueChange={(v) => set({ type: v === ALL ? undefined : v })}
            >
              <SelectTrigger className="w-40">
                <SelectValue>{s.type ?? "All types"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All types</SelectItem>
                {ACTION_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <div className="grid gap-1.5">
            <Label>Level</Label>
            <Select
              value={s.level ?? ALL}
              onValueChange={(v) => set({ level: v === ALL ? undefined : (v as "error" | "warn") })}
            >
              <SelectTrigger className="w-32">
                <SelectValue>{s.level ?? "All levels"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>All levels</SelectItem>
                <SelectItem value="error">error</SelectItem>
                <SelectItem value="warn">warn</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="grid gap-1.5">
          <Label htmlFor="q">Search</Label>
          <Input
            id="q"
            className="w-56"
            placeholder={tab === "activity" ? "User, email or business" : "Message or source"}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <Button type="submit" variant="outline">
          Apply
        </Button>
      </form>

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {tab === "activity" ? (
            !activity.data ? (
              <RowsSkeleton />
            ) : activity.data.items.length === 0 ? (
              <p className="p-6 text-center text-muted-foreground">No activity matches.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>When</TableHead>
                    <TableHead>Who</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead className="hidden md:table-cell">Business</TableHead>
                    <TableHead className="hidden lg:table-cell">Details</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {activity.data.items.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {formatTime(r.createdAt, "d MMM yyyy, HH:mm")}
                      </TableCell>
                      <TableCell>
                        <div>{r.actorName ?? "System"}</div>
                        <div className="text-xs text-muted-foreground">
                          {r.actorEmail}{" "}
                          {r.actorRole && (
                            <Badge variant="outline" className="ml-1">
                              {r.actorRole}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{r.action}</TableCell>
                      <TableCell className="hidden md:table-cell">
                        {r.businessName ?? "—"}
                      </TableCell>
                      <TableCell className="hidden max-w-sm truncate font-mono text-xs text-muted-foreground lg:table-cell">
                        {r.details ?? (r.action.startsWith("admin.") ? "" : "—")}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )
          ) : !errors.data ? (
            <RowsSkeleton />
          ) : errors.data.items.length === 0 ? (
            <p className="p-6 text-center text-muted-foreground">No errors logged. 🎉</p>
          ) : (
            <ul className="divide-y">
              {errors.data.items.map((e) => (
                <li key={e.id} className="p-4">
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                      <Badge variant={e.level === "error" ? "destructive" : "outline"}>
                        {e.level}
                      </Badge>
                      <span className="font-mono text-xs text-muted-foreground">{e.source}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatTime(e.createdAt, "d MMM yyyy, HH:mm:ss")}
                      </span>
                      <span className="basis-full text-sm">{e.message}</span>
                    </summary>
                    {e.context && (
                      <pre className="mt-2 overflow-x-auto rounded bg-muted p-2 text-xs">
                        {e.context}
                      </pre>
                    )}
                    {e.stack && (
                      <pre className="mt-2 max-h-64 overflow-auto rounded bg-muted p-2 text-xs">
                        {e.stack}
                      </pre>
                    )}
                  </details>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      {(page > 1 || hasMore) && (
        <div className="mt-4 flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={page <= 1}
            onClick={() => navigate({ search: (p) => ({ ...p, page: page - 1 }) })}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            disabled={!hasMore}
            onClick={() => navigate({ search: (p) => ({ ...p, page: page + 1 }) })}
          >
            Next
          </Button>
        </div>
      )}
    </>
  );
}
