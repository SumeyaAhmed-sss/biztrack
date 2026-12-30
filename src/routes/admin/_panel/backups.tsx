import { queryOptions, useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { DatabaseBackupIcon, DownloadIcon, HistoryIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "#/components/app-shell";
import { FormError } from "#/components/form-fields";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "#/components/ui/dialog";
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
import { formatBytes, formatTime } from "#/lib/format";
import { errorMessage } from "#/lib/session";
import {
  adminCreateBackupFn,
  adminListBackupsFn,
  adminRestoreBackupFn,
  adminSaveBackupSettingsFn,
} from "#/server/admin.functions";

const backupsQuery = () =>
  queryOptions({ queryKey: ["admin", "backups"], queryFn: () => adminListBackupsFn() });

export const Route = createFileRoute("/admin/_panel/backups")({
  loader: ({ context }) => context.queryClient.ensureQueryData(backupsQuery()),
  head: () => ({ meta: [{ title: "Backups · Admin · BizTrack" }] }),
  component: BackupsPage,
});

type Backup = Awaited<ReturnType<typeof adminListBackupsFn>>["items"][number];

const SCHEDULES = {
  daily: "Every day at 02:00",
  weekly: "Every Monday at 02:00",
  monthly: "1st of every month at 02:00",
} as const;
const TRIGGERS = {
  scheduled: "Scheduled",
  manual: "Manual",
  pre_restore: "Before restore",
} as const;

function BackupsPage() {
  const { data } = useSuspenseQuery(backupsQuery());
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin"] });
  const [schedule, setSchedule] = useState(data.settings.schedule);
  const [retention, setRetention] = useState(String(data.settings.retentionDays));
  const [restoring, setRestoring] = useState<Backup | null>(null);
  const [confirmText, setConfirmText] = useState("");

  useEffect(() => {
    setSchedule(data.settings.schedule);
    setRetention(String(data.settings.retentionDays));
  }, [data.settings]);

  const create = useMutation({
    mutationFn: () => adminCreateBackupFn(),
    onSuccess: async (b) => {
      toast.success(`Backup created (${formatBytes(b.sizeBytes)})`);
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveSettings = useMutation({
    mutationFn: () =>
      adminSaveBackupSettingsFn({ data: { schedule, retentionDays: Number(retention) } }),
    onSuccess: async () => {
      toast.success("Backup schedule saved");
      await refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const restore = useMutation({
    mutationFn: (id: number) => adminRestoreBackupFn({ data: { id, confirm: "RESTORE" } }),
    onSuccess: async (r) => {
      toast.success(`Restored ${r.restored}. A safety backup was saved first.`, {
        duration: 10_000,
      });
      setRestoring(null);
      await qc.invalidateQueries();
    },
  });

  return (
    <>
      <PageHeader
        title="Backups"
        description="Kept on the server. Download them to store a copy elsewhere."
        actions={
          <Button onClick={() => create.mutate()} disabled={create.isPending}>
            <DatabaseBackupIcon /> {create.isPending ? "Backing up…" : "Back up now"}
          </Button>
        }
      />

      <Card className="mb-6">
        <CardHeader>
          <CardTitle>Schedule</CardTitle>
          <CardDescription>
            Times are Ethiopian time. The newest good backup is always kept, however old.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              saveSettings.mutate();
            }}
          >
            <div className="grid gap-1.5">
              <Label>Frequency</Label>
              <Select value={schedule} onValueChange={(v) => setSchedule(v as typeof schedule)}>
                <SelectTrigger className="w-60">
                  <SelectValue>{SCHEDULES[schedule]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SCHEDULES) as (keyof typeof SCHEDULES)[]).map((k) => (
                    <SelectItem key={k} value={k}>
                      {SCHEDULES[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="retention">Keep for (days)</Label>
              <Input
                id="retention"
                type="number"
                min={7}
                max={365}
                className="w-28"
                value={retention}
                onChange={(e) => setRetention(e.target.value)}
              />
            </div>
            <Button
              type="submit"
              variant="outline"

              disabled={saveSettings.isPending}
            >
              Save schedule
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="gap-0 py-0">
        <CardContent className="p-0">
          {data.items.length === 0 ? (
            <p className="p-6 text-center text-muted-foreground">
              No backups yet. Create one now or wait for the scheduled backup.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Created</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-48" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="whitespace-nowrap">
                      {formatTime(b.createdAt, "d MMM yyyy, HH:mm")}
                      <div className="font-mono text-xs text-muted-foreground">{b.fileName}</div>
                    </TableCell>
                    <TableCell>{TRIGGERS[b.trigger]}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {b.sizeBytes ? formatBytes(b.sizeBytes) : "—"}
                    </TableCell>
                    <TableCell>
                      {b.status === "success" ? (
                        b.available ? (
                          <Badge variant="secondary">Ready</Badge>
                        ) : (
                          <Badge variant="outline">File missing</Badge>
                        )
                      ) : b.status === "failed" ? (
                        <Badge variant="destructive" title={b.error ?? undefined}>
                          Failed
                        </Badge>
                      ) : (
                        <Badge variant="outline">Running</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {b.available && (
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="ghost" size="sm">
                            <a href={`/api/admin/backups/${b.id}`} download>
                              <DownloadIcon /> Download
                            </a>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setConfirmText("");
                              restore.reset();
                              setRestoring(b);
                            }}
                          >
                            <HistoryIcon /> Restore
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Two-step confirmation: open the dialog, then type RESTORE */}
      <Dialog
        open={restoring != null}
        onOpenChange={(o) => !o && !restore.isPending && setRestoring(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <TriangleAlertIcon className="size-5 text-destructive" /> Restore this backup?
            </DialogTitle>
            <DialogDescription>
              Every business's data goes back to how it was on{" "}
              {restoring && formatTime(restoring.createdAt, "d MMM yyyy 'at' HH:mm")}. Anything
              recorded after that is removed. A safety backup of the current data is taken first, so
              you can undo this. Users may need to sign in again.
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (restoring && confirmText === "RESTORE") restore.mutate(restoring.id);
            }}
          >
            <FormError message={restore.error ? errorMessage(restore.error) : null} />
            <div className="grid gap-1.5">
              <Label htmlFor="confirm">
                Type <strong>RESTORE</strong> to confirm
              </Label>
              <Input
                id="confirm"
                autoComplete="off"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
              />
            </div>
            <Button
              type="submit"
              variant="destructive"

              disabled={confirmText !== "RESTORE" || restore.isPending}
            >
              {restore.isPending ? "Restoring… don't close this page" : "Restore database"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
