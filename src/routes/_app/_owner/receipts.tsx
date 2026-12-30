import { queryOptions, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { CheckIcon, DownloadIcon, FileTextIcon, FilesIcon } from "lucide-react";
import { useState } from "react";
import { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { ReceiptsPending } from "#/components/loading";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import { Checkbox } from "#/components/ui/checkbox";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select";
import { isISODate } from "#/domain/dates";
import { useMoney } from "#/hooks/use-money";
import { categoriesQuery } from "#/lib/queries";
import { cn } from "cn";
import { listReceiptsFn } from "#/server/reports.functions";

const MAX_BUNDLE = 50;

const search = z.object({
  from: z.string().refine(isISODate).optional().catch(undefined),
  to: z.string().refine(isISODate).optional().catch(undefined),
  category: z.number().int().positive().optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
});
type Search = z.infer<typeof search>;

const receiptsQuery = (s: Search) =>
  queryOptions({
    queryKey: ["receipts", s],
    queryFn: () =>
      listReceiptsFn({
        data: { from: s.from, to: s.to, categoryId: s.category, page: s.page ?? 1 },
      }),
  });

export const Route = createFileRoute("/_app/_owner/receipts")({
  validateSearch: search,
  loaderDeps: ({ search: s }) => s,
  loader: ({ context, deps }) => context.queryClient.ensureQueryData(receiptsQuery(deps)),
  head: () => ({ meta: [{ title: "Receipts · BizTrack" }] }),
  pendingComponent: ReceiptsPending,
  component: ReceiptsPage,
});

const ALL = "__all";

function ReceiptsPage() {
  const s = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data } = useSuspenseQuery(receiptsQuery(s));
  const { data: cats = [] } = useQuery(categoriesQuery("expense"));
  const money = useMoney();
  const [selected, setSelected] = useState<Set<number>>(new Set());

  const toggle = (id: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else if (next.size < MAX_BUNDLE) next.add(id);
      return next;
    });
  const allOnPage = data.items.length > 0 && data.items.every((r) => selected.has(r.id));
  const page = s.page ?? 1;
  const setFilter = (patch: Partial<Search>) => {
    setSelected(new Set());
    void navigate({ search: (p) => ({ ...p, ...patch, page: undefined }) });
  };

  return (
    <>
      <PageHeader
        title="Receipts"
        description={`${data.count} receipt${data.count === 1 ? "" : "s"}`}
        actions={
          <Button disabled={selected.size === 0} asChild={selected.size > 0}>
            {selected.size > 0 ? (
              <a href={`/api/receipts/bundle?ids=${[...selected].join(",")}`} download>
                <FilesIcon /> Download {selected.size} as one PDF
              </a>
            ) : (
              <>
                <FilesIcon /> Select receipts to download
              </>
            )}
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="from">From</Label>
          <Input
            id="from"
            type="date"
            className="w-40"
            value={s.from ?? ""}
            onChange={(e) => setFilter({ from: e.target.value || undefined })}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="to">To</Label>
          <Input
            id="to"
            type="date"
            className="w-40"
            value={s.to ?? ""}
            onChange={(e) => setFilter({ to: e.target.value || undefined })}
          />
        </div>
        <div className="grid gap-1.5">
          <Label>Category</Label>
          <Select
            value={s.category ? String(s.category) : ALL}
            onValueChange={(v) => setFilter({ category: v === ALL ? undefined : Number(v) })}
          >
            <SelectTrigger className="w-48">
              <SelectValue>
                {cats.find((c) => c.id === s.category)?.name ?? "All categories"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All categories</SelectItem>
              {cats.map((c) => (
                <SelectItem key={c.id} value={String(c.id)}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {data.items.length > 0 && (
          <Button
            variant="outline"

            onClick={() =>
              setSelected((prev) => {
                const next = new Set(prev);
                for (const r of data.items) {
                  if (allOnPage) next.delete(r.id);
                  else if (next.size < MAX_BUNDLE) next.add(r.id);
                }
                return next;
              })
            }
          >
            {allOnPage ? "Clear selection" : "Select all on page"}
          </Button>
        )}
      </div>
      {selected.size >= MAX_BUNDLE && (
        <p className="mb-3 text-sm text-muted-foreground">
          You can download up to {MAX_BUNDLE} receipts at once.
        </p>
      )}

      {data.items.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            No receipts match. Attach receipts when you{" "}
            <Link to="/transactions" className="underline underline-offset-4">
              add an expense
            </Link>
            .
          </CardContent>
        </Card>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {data.items.map((r) => {
            const isSelected = selected.has(r.id);
            return (
              <li key={r.id}>
                <Card
                  className={cn(
                    "relative gap-0 overflow-hidden py-0 transition-shadow",
                    isSelected && "ring-2 ring-primary",
                  )}
                >
                  <label className="absolute top-2 left-2 z-10 flex size-8 cursor-pointer items-center justify-center rounded-md bg-background/90 shadow-sm">
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={() => toggle(r.id)}
                      aria-label={`Select receipt for ${r.category} on ${r.date}`}
                    />
                  </label>
                  <a
                    href={`/api/receipts/${r.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="block aspect-[3/4] bg-muted"
                    aria-label="Open receipt"
                  >
                    {r.mime.startsWith("image/") ? (
                      <img
                        src={`/api/receipts/${r.id}`}
                        alt={`Receipt: ${r.category}, ${r.date}`}
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    ) : (
                      <span className="flex size-full flex-col items-center justify-center gap-2 text-muted-foreground">
                        <FileTextIcon className="size-10" aria-hidden />
                        <span className="text-xs">PDF</span>
                      </span>
                    )}
                  </a>
                  <div className="flex items-start justify-between gap-1 p-3 text-sm">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{r.category}</div>
                      <div className="text-xs text-muted-foreground">
                        {format(parseISO(r.date), "d MMM yyyy")}
                      </div>
                      <div className="tabular-nums">{money(r.amount)}</div>
                    </div>
                    <Button
                      asChild
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0"
                      aria-label="Download receipt"
                    >
                      <a href={`/api/receipts/${r.id}?download`}>
                        <DownloadIcon />
                      </a>
                    </Button>
                  </div>
                  {isSelected && (
                    <CheckIcon className="absolute top-3 right-3 size-4 text-primary" aria-hidden />
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {(page > 1 || data.hasMore) && (
        <div className="mt-4 flex justify-end gap-2">
          {page > 1 && (
            <Button variant="outline" asChild>
              <Link from={Route.fullPath} search={(p) => ({ ...p, page: page - 1 })}>
                Previous
              </Link>
            </Button>
          )}
          {data.hasMore && (
            <Button variant="outline" asChild>
              <Link from={Route.fullPath} search={(p) => ({ ...p, page: page + 1 })}>
                Next
              </Link>
            </Button>
          )}
        </div>
      )}
    </>
  );
}
