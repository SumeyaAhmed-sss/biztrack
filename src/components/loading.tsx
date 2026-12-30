import { useRouterState } from "@tanstack/react-router";
import { type ReactNode, createContext, useContext, useEffect, useState } from "react";

import { LogoMark } from "#/components/brand";
import { MetricStrip } from "#/components/metric";
import { Card, CardContent, CardHeader } from "#/components/ui/card";
import { Skeleton } from "#/components/ui/skeleton";
import { cn } from "cn";

/** True inside the sidebar layout, where a loading page only fills the content area. */
export const InShellContext = createContext(false);

/** Whole-window loading screen, shown before the sidebar layout is ready. */
export function AppLoading() {
  return (
    <div
      role="status"
      aria-label="Loading BizTrack"
      className="loading-in flex min-h-svh flex-col items-center justify-center gap-6 bg-canvas"
    >
      <LogoMark className="size-12 rounded-xl" />
      <div className="h-1 w-28 overflow-hidden rounded-full bg-secondary">
        <div className="loading-slide h-full w-2/5 rounded-full bg-primary" />
      </div>
    </div>
  );
}

/** Default loading state: the logo screen on first load, a table page inside the layout. */
export function RoutePending() {
  return useContext(InShellContext) ? <TablePending /> : <AppLoading />;
}

/** Thin bar at the top of the window while the next page or filter loads. */
export function NavigationProgress() {
  const loading = useRouterState({ select: (s) => s.isLoading });
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!loading) return setVisible(false);
    // quick navigations never show it
    const timer = setTimeout(() => setVisible(true), 120);
    return () => clearTimeout(timer);
  }, [loading]);

  if (!visible) return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden"
    >
      <div className="loading-slide h-full w-2/5 bg-primary" />
    </div>
  );
}

function Pending({ children }: { children: ReactNode }) {
  return (
    <div role="status" aria-label="Loading" className="loading-in">
      {children}
    </div>
  );
}

function HeaderSkeleton({ back }: { back?: boolean }) {
  return (
    <div className="mb-6 flex min-h-11 items-center justify-between gap-4 pt-2">
      <div>
        {back && <Skeleton className="mb-2.5 h-4 w-32" />}
        <Skeleton className="h-7 w-44" />
      </div>
      <Skeleton className="h-9 w-28" />
    </div>
  );
}

function MetricsSkeleton({ count, className }: { count: number; className?: string }) {
  return (
    <MetricStrip className={cn("mb-6", className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex flex-col gap-2.5 bg-card px-4 py-4 sm:px-5">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-7 w-32 max-w-full" />
          <Skeleton className="h-3 w-24 max-w-full" />
        </div>
      ))}
    </MetricStrip>
  );
}

const WIDTHS = ["w-40", "w-32", "w-48", "w-36", "w-44"];

/** Placeholder rows for a table or list inside a card. */
export function RowsSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="divide-y">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-13 items-center gap-6 px-5">
          <Skeleton className={cn("h-4 max-w-[45%]", WIDTHS[i % WIDTHS.length])} />
          <Skeleton className="hidden h-4 w-28 md:block" />
          <Skeleton className="ml-auto h-4 w-20" />
        </div>
      ))}
    </div>
  );
}

function CardSkeleton({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <Card className={className}>
      <CardHeader>
        <Skeleton className="h-5 w-36" />
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function LinesSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex justify-between gap-4">
          <Skeleton className={cn("h-4 max-w-[60%]", WIDTHS[i % WIDTHS.length])} />
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

function FieldsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="grid gap-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-9 w-full" />
        </div>
      ))}
      <Skeleton className="h-9 w-28" />
    </div>
  );
}

/** Title, optional filters, then a table. */
export function TablePending() {
  return (
    <Pending>
      <HeaderSkeleton />
      <Card className="gap-0 py-0">
        <RowsSkeleton />
      </Card>
    </Pending>
  );
}

/** Same, with a row of filters above the table. */
export function FilteredTablePending() {
  return (
    <Pending>
      <HeaderSkeleton />
      <div className="mb-4 flex flex-wrap gap-3">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-9 w-36" />
      </div>
      <Card className="gap-0 py-0">
        <RowsSkeleton />
      </Card>
    </Pending>
  );
}

/** Title, key numbers, then a table. */
export function MetricsTablePending({ count = 4 }: { count?: 3 | 4 }) {
  return (
    <Pending>
      <HeaderSkeleton />
      <MetricsSkeleton
        count={count}
        className={count === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"}
      />
      <Card className="gap-0 py-0">
        <RowsSkeleton />
      </Card>
    </Pending>
  );
}

export function InventoryPending() {
  return <MetricsTablePending count={3} />;
}

export function DashboardPending() {
  return (
    <Pending>
      <HeaderSkeleton />
      <MetricsSkeleton
        count={5}
        className="max-xl:[&>*:last-child:nth-child(odd)]:col-span-2 xl:grid-cols-5"
      />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <CardSkeleton>
          <Skeleton className="h-64 w-full" />
        </CardSkeleton>
        <CardSkeleton>
          <LinesSkeleton rows={6} />
        </CardSkeleton>
      </div>
    </Pending>
  );
}

export function SellPending() {
  return (
    <Pending>
      <HeaderSkeleton />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,28rem)_1fr]">
        <CardSkeleton>
          <FieldsSkeleton rows={4} />
        </CardSkeleton>
        <Card className="gap-0 self-start py-0">
          <RowsSkeleton rows={6} />
        </Card>
      </div>
    </Pending>
  );
}

/** One customer or supplier. */
export function ProfilePending() {
  return (
    <Pending>
      <HeaderSkeleton back />
      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <CardSkeleton>
          <LinesSkeleton rows={3} />
        </CardSkeleton>
        <CardSkeleton className="lg:col-span-2">
          <LinesSkeleton rows={3} />
        </CardSkeleton>
      </div>
      <CardSkeleton>
        <LinesSkeleton rows={5} />
      </CardSkeleton>
    </Pending>
  );
}

export function ReceiptsPending() {
  return (
    <Pending>
      <HeaderSkeleton />
      <div className="mb-6 flex flex-wrap gap-3">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-9 w-40" />
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {Array.from({ length: 12 }, (_, i) => (
          <Skeleton key={i} className="h-48 rounded-xl" />
        ))}
      </div>
    </Pending>
  );
}

/** A report's figures and table, without the title and filters above them. */
export function ReportSkeleton() {
  return (
    <Pending>
      <MetricsSkeleton count={3} className="lg:grid-cols-3" />
      <CardSkeleton>
        <LinesSkeleton rows={7} />
      </CardSkeleton>
    </Pending>
  );
}

export function ReportsPending() {
  return (
    <>
      <HeaderSkeleton />
      <div className="loading-in mb-6 flex flex-wrap gap-2">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-9 w-40" />
      </div>
      <ReportSkeleton />
    </>
  );
}

export function FormPending() {
  return (
    <Pending>
      <HeaderSkeleton />
      <div className="grid max-w-2xl gap-6">
        <CardSkeleton>
          <FieldsSkeleton />
        </CardSkeleton>
        <CardSkeleton>
          <FieldsSkeleton rows={2} />
        </CardSkeleton>
      </div>
    </Pending>
  );
}

export function OverviewPending() {
  return (
    <Pending>
      <HeaderSkeleton />
      <MetricsSkeleton count={6} className="lg:grid-cols-3" />
    </Pending>
  );
}

/** Tabs of the Manage page: its title and tab bar stay in place. */
export function TabPending() {
  return (
    <Pending>
      <div className="mb-4 flex items-center justify-between gap-4">
        <Skeleton className="h-4 w-64 max-w-[60%]" />
        <Skeleton className="h-9 w-28" />
      </div>
      <Card className="gap-0 py-0">
        <RowsSkeleton rows={6} />
      </Card>
    </Pending>
  );
}
