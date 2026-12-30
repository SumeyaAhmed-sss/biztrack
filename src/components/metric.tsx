import type { ReactNode } from "react";

import { cn } from "cn";

/**
 * Large money figure: the currency code and cents step back so the amount reads first.
 * Takes the already-formatted string from useMoney() ("ETB 12,345.50", "-ETB 80.00").
 */
export function MoneyFigure({ value, className }: { value: string; className?: string }) {
  const m = /^(-?)(\D*?)\s?([\d,]+)(\.\d+)?$/.exec(value.trim());
  if (!m) return <span className={cn("figure", className)}>{value}</span>;
  const [, sign, currency, whole, cents] = m;
  return (
    <span className={cn("figure inline-flex items-baseline whitespace-nowrap", className)}>
      {currency && (
        <span className="mr-1.5 self-start pt-[0.2em] text-[0.42em] font-semibold tracking-normal text-muted-foreground">
          {currency}
        </span>
      )}
      {sign && <span>−</span>}
      <span>{whole}</span>
      {cents && <span className="text-[0.6em] text-muted-foreground">{cents}</span>}
    </span>
  );
}

/** One card divided into equal cells: the standard way to show a page's key numbers. */
export function MetricStrip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-border shadow-card max-lg:[&>*:last-child:nth-child(odd)]:col-span-2",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Metric({
  label,
  value,
  hint,
  tone,
  action,
}: {
  label: ReactNode;
  /** A formatted money string, or any node (counts, etc.). */
  value: ReactNode;
  hint?: ReactNode;
  tone?: "negative" | "warning";
  action?: ReactNode;
}) {
  return (
    <div className="@container flex min-w-0 flex-col gap-1 bg-card px-4 py-4 sm:px-5">
      <div className="text-sm text-muted-foreground">{label}</div>
      <div
        className={cn(
          // sized by the cell, so "ETB 1,234,567.50" fits on one line
          "text-xl leading-tight font-semibold @min-[160px]:text-2xl @min-[185px]:text-[1.75rem]",
          tone === "negative" && "text-destructive",
          tone === "warning" && "text-warning",
        )}
      >
        {typeof value === "string" ? <MoneyFigure value={value} /> : value}
      </div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}
