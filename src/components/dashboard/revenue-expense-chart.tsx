import { useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { Button } from "#/components/ui/button";
import { type ChartConfig, ChartContainer, ChartTooltip } from "#/components/ui/chart";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import type { SeriesPoint } from "#/domain/dashboard";
import { useMoney } from "#/hooks/use-money";
import { cn } from "cn";

// Brand pair: ledger green (money in) and gold (money out). Both ≥ 3:1 against the
// card surface in each theme, and they differ strongly in lightness for colour-blind readers.
const config = {
  revenue: { label: "Revenue", theme: { light: "#145c47", dark: "#5cc49c" } },
  expenses: { label: "Costs", theme: { light: "#a8802f", dark: "#d6b06a" } },
} satisfies ChartConfig;

/** Compact axis ticks: 1,200 → 1.2k, 3,400,000 → 3.4M (values are in cents). */
function compact(cents: number) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(
    cents / 100,
  );
}

function ChartTooltipBody({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload: SeriesPoint }[];
}) {
  const money = useMoney();
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  return (
    <div className="grid min-w-44 gap-1.5 rounded-lg bg-popover px-3 py-2 text-xs shadow-raised">
      <div className="font-medium">{point.label}</div>
      {(["revenue", "expenses"] as const).map((k) => (
        <div key={k} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <span className="size-2.5 rounded-[2px]" style={{ background: `var(--color-${k})` }} />
            {config[k].label}
          </span>
          <span className="figure font-medium text-foreground">{money(point[k])}</span>
        </div>
      ))}
      <div className="mt-0.5 flex justify-between gap-4 border-t pt-1.5">
        <span className="text-muted-foreground">Profit</span>
        <span className="figure font-medium text-foreground">{money(point.profit)}</span>
      </div>
    </div>
  );
}

export function RevenueExpenseChart({ data }: { data: SeriesPoint[] }) {
  const money = useMoney();
  const [asTable, setAsTable] = useState(false);
  const empty = data.every((d) => d.revenue === 0 && d.expenses === 0);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-4 text-xs text-muted-foreground">
          {(["revenue", "expenses"] as const).map((k) => (
            <span key={k} className="flex items-center gap-1.5">
              <span
                className={cn(
                  "size-2.5 rounded-[3px]",
                  k === "revenue" ? "bg-chart-1" : "bg-chart-2",
                )}
                aria-hidden
              />
              {config[k].label}
            </span>
          ))}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="-mr-2 h-7 text-xs text-muted-foreground"
          onClick={() => setAsTable((v) => !v)}
          aria-pressed={asTable}
        >
          {asTable ? "Show chart" : "Show as table"}
        </Button>
      </div>
      {asTable ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Period</TableHead>
              <TableHead className="text-right">Revenue</TableHead>
              <TableHead className="text-right">Costs</TableHead>
              <TableHead className="text-right">Profit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.map((d) => (
              <TableRow key={d.key}>
                <TableCell>{d.label}</TableCell>
                <TableCell className="figure text-right">{money(d.revenue)}</TableCell>
                <TableCell className="figure text-right">{money(d.expenses)}</TableCell>
                <TableCell className="figure text-right">{money(d.profit)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <div className="relative">
          <ChartContainer config={config} className="aspect-auto h-64 w-full">
            <BarChart data={data} barGap={2} barCategoryGap="22%" accessibilityLayer>
              <CartesianGrid vertical={false} strokeOpacity={0.5} />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                interval={0}
                fontSize={11}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={44}
                tickFormatter={compact}
                fontSize={11}
              />
              <ChartTooltip cursor={{ fillOpacity: 0.4 }} content={<ChartTooltipBody />} />
              <Bar
                dataKey="revenue"
                fill="var(--color-revenue)"
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
              />
              <Bar
                dataKey="expenses"
                fill="var(--color-expenses)"
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
              />
            </BarChart>
          </ChartContainer>
          {empty && (
            <p className="pointer-events-none absolute inset-x-0 top-1/3 text-center text-sm text-muted-foreground">
              No transactions in this period yet.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
