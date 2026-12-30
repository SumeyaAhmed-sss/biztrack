import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { formatDistanceToNowStrict } from "date-fns";
import { LockIcon, MoreHorizontalIcon, SearchIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { RowsSkeleton } from "#/components/loading";
import { formatTime } from "#/lib/format";
import { ConfirmDialog } from "#/components/confirm-dialog";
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
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { Textarea } from "#/components/ui/textarea";
import { errorMessage } from "#/lib/session";
import {
  adminListOwnersFn,
  adminResetPasswordFn,
  adminSetOwnerDisabledFn,
} from "#/server/admin.functions";

export const Route = createFileRoute("/admin/_panel/businesses")({
  validateSearch: z.object({
    q: z.string().max(100).optional().catch(undefined),
    page: z.number().int().min(1).optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: "Businesses · Admin · BizTrack" }] }),
  component: BusinessesPage,
});

type Owner = Awaited<ReturnType<typeof adminListOwnersFn>>["items"][number];

function BusinessesPage() {
  const { q, page = 1 } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["admin", "owners", q ?? "", page],
    queryFn: () => adminListOwnersFn({ data: { q, page } }),
  });

  const [search, setSearch] = useState(q ?? "");
  useEffect(() => {
    const t = setTimeout(() => {
      const next = search.trim() || undefined;
      if (next !== q) void navigate({ search: { q: next }, replace: true });
    }, 250);
    return () => clearTimeout(t);
  }, [search, q, navigate]);

  const [disabling, setDisabling] = useState<Owner | null>(null);
  const [reason, setReason] = useState("");
  const [enabling, setEnabling] = useState<Owner | null>(null);
  const [resetting, setResetting] = useState<Owner | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin"] });

  const setDisabled = useMutation({
    mutationFn: (v: { id: string; disabled: boolean; reason?: string }) =>
      adminSetOwnerDisabledFn({ data: v }),
    onSuccess: async (_, v) => {
      toast.success(v.disabled ? "Business disabled and signed out" : "Business enabled");
      setDisabling(null);
      setEnabling(null);
      setReason("");
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const reset = useMutation({
    mutationFn: (id: string) => adminResetPasswordFn({ data: { id } }),
    onSuccess: (r) => {
      toast.success(`Password reset link emailed to ${r.email}`);
      setResetting(null);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <PageHeader
        title="Businesses"
        description={
          data ? `${data.total} registered business owner${data.total === 1 ? "" : "s"}` : undefined
        }
      />
      <div className="relative mb-4 max-w-sm">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          className="pl-9"
          placeholder="Search name, email or business…"
          aria-label="Search business owners"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {!data ? (
            <RowsSkeleton />
          ) : data.items.length === 0 ? (
            <p className="p-6 text-center text-muted-foreground">No business owners found.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Business</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead className="hidden md:table-cell">Joined</TableHead>
                  <TableHead className="hidden lg:table-cell">Last active</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell>
                      <div className="font-medium">{o.businessName ?? "—"}</div>
                      <div className="text-xs text-muted-foreground">
                        {o.cashiers} cashier{o.cashiers === 1 ? "" : "s"}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div>{o.name}</div>
                      <div className="text-xs text-muted-foreground">{o.email}</div>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap md:table-cell">
                      {formatTime(o.createdAt, "d MMM yyyy")}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">
                      {o.lastActiveAt
                        ? formatDistanceToNowStrict(o.lastActiveAt, { addSuffix: true })
                        : "Never"}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {o.banned ? (
                          <Badge variant="destructive" title={o.banReason ?? undefined}>
                            Disabled
                          </Badge>
                        ) : (
                          <Badge variant="secondary">Active</Badge>
                        )}
                        {o.locked && (
                          <Badge variant="outline" className="gap-1">
                            <LockIcon className="size-3" /> Locked
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label={`Actions for ${o.email}`}>
                            <MoreHorizontalIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setResetting(o)}>
                            Send password reset
                          </DropdownMenuItem>
                          {o.banned ? (
                            <DropdownMenuItem onSelect={() => setEnabling(o)}>
                              Enable business
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setDisabling(o)}
                            >
                              Disable business…
                            </DropdownMenuItem>
                          )}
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
      {data && (page > 1 || data.hasMore) && (
        <div className="mt-4 flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={page <= 1}
            onClick={() => navigate({ search: (s) => ({ ...s, page: page - 1 }) })}
          >
            Previous
          </Button>
          <Button
            variant="outline"
            disabled={!data.hasMore}
            onClick={() => navigate({ search: (s) => ({ ...s, page: page + 1 }) })}
          >
            Next
          </Button>
        </div>
      )}

      <Dialog open={disabling != null} onOpenChange={(o) => !o && setDisabling(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disable {disabling?.businessName}?</DialogTitle>
            <DialogDescription>
              The owner and their cashiers are signed out and can't sign in until you enable the
              business again. Their data is kept.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (disabling) setDisabled.mutate({ id: disabling.id, disabled: true, reason });
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="reason">Reason (recorded in the audit log)</Label>
              <Textarea
                id="reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
              />
            </div>
            <Button
              type="submit"
              variant="destructive"
              disabled={!reason.trim() || setDisabled.isPending}
            >
              Disable business
            </Button>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={enabling != null}
        onOpenChange={(o) => !o && setEnabling(null)}
        title={`Enable ${enabling?.businessName}?`}
        description="The owner and the cashiers you disabled can sign in again."
        confirmLabel="Enable"
        pending={setDisabled.isPending}
        onConfirm={() => enabling && setDisabled.mutate({ id: enabling.id, disabled: false })}
      />
      <ConfirmDialog
        open={resetting != null}
        onOpenChange={(o) => !o && setResetting(null)}
        title={`Reset password for ${resetting?.email}?`}
        description="They'll be signed out, any lockout is cleared, and they get an email with a link to choose a new password."
        confirmLabel="Send reset link"
        pending={reset.isPending}
        onConfirm={() => resetting && reset.mutate(resetting.id)}
      />
    </>
  );
}
