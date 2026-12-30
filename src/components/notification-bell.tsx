import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { formatDistanceToNowStrict } from "date-fns";
import { BellIcon, CheckCheckIcon, OctagonAlertIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "#/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "#/components/ui/popover";
import { alertLink } from "#/lib/alert-link";
import { notificationsQuery } from "#/lib/queries";
import { cn } from "cn";
import { markNotificationsReadFn } from "#/server/notifications.functions";

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data } = useQuery(notificationsQuery());
  const unread = data?.unread ?? 0;

  const markRead = useMutation({
    mutationFn: (ids: number[] | "all") => markNotificationsReadFn({ data: { ids } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
        >
          <BellIcon />
          {unread > 0 && (
            <span className="absolute top-0.5 right-0.5 flex min-w-4 ring-2 ring-canvas items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-4 font-semibold text-white">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-2rem))] p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <span className="font-semibold">Notifications</span>
          {unread > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8"
              disabled={markRead.isPending}
              onClick={() => markRead.mutate("all")}
            >
              <CheckCheckIcon /> Mark all read
            </Button>
          )}
        </div>
        {!data || data.items.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            You're all caught up.
          </p>
        ) : (
          <ul className="max-h-[60svh] divide-y overflow-y-auto">
            {data.items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  className={cn(
                    "flex w-full gap-3 px-4 py-3 text-left text-sm hover:bg-muted/60",
                    !n.isRead && "bg-muted/30",
                  )}
                  onClick={() => {
                    if (!n.isRead) markRead.mutate([n.id]);
                    setOpen(false);
                    void navigate(alertLink(n));
                  }}
                >
                  {n.severity === "danger" ? (
                    <OctagonAlertIcon
                      className="mt-0.5 size-4 shrink-0 text-destructive"
                      aria-label="Urgent"
                    />
                  ) : (
                    <TriangleAlertIcon
                      className="mt-0.5 size-4 shrink-0 text-warning"
                      aria-label="Warning"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={cn("block", !n.isRead && "font-medium")}>{n.message}</span>
                    <span className="text-xs text-muted-foreground">
                      {formatDistanceToNowStrict(n.createdAt, { addSuffix: true })}
                    </span>
                  </span>
                  {!n.isRead && (
                    <span
                      className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"
                      aria-label="Unread"
                    />
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
