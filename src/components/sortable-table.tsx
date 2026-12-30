import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { cn } from "cn";

export type SortCol<R> = {
  key: string;
  label: string;
  align?: "right";
  className?: string;
  render: (r: R) => ReactNode;
  /** Value to sort by; omit to make the column unsortable. */
  sortValue?: (r: R) => number | string | null;
};

/** Small client-side sortable table (click a header to sort, again to reverse). */
export function SortableTable<R>({
  cols,
  rows,
  rowKey,
  empty = "Nothing to show.",
}: {
  cols: SortCol<R>[];
  rows: R[];
  rowKey: (r: R) => string | number;
  empty?: string;
}) {
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = cols.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const get = col.sortValue;
    const dir = sort.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = get(a);
      const y = get(b);
      if (x === y) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x < y ? -1 : 1) * dir;
    });
  }, [rows, cols, sort]);

  if (rows.length === 0) return <p className="py-4 text-center text-muted-foreground">{empty}</p>;

  return (
    <Table>
      <TableHeader>
        <TableRow>
          {cols.map((c) => {
            const active = sort?.key === c.key;
            const Icon = !active
              ? ArrowUpDownIcon
              : sort.dir === "asc"
                ? ArrowUpIcon
                : ArrowDownIcon;
            return (
              <TableHead
                key={c.key}
                className={cn(c.align === "right" && "text-right", c.className)}
                aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
              >
                {c.sortValue ? (
                  <button
                    type="button"
                    className={cn(
                      "inline-flex items-center gap-1 hover:text-foreground",
                      c.align === "right" && "flex-row-reverse",
                    )}
                    onClick={() =>
                      setSort((s) =>
                        s?.key === c.key
                          ? { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" }
                          : { key: c.key, dir: "desc" },
                      )
                    }
                  >
                    {c.label}
                    <Icon className={cn("size-3.5", !active && "opacity-40")} aria-hidden />
                  </button>
                ) : (
                  c.label
                )}
              </TableHead>
            );
          })}
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted.map((r) => (
          <TableRow key={rowKey(r)}>
            {cols.map((c) => (
              <TableCell
                key={c.key}
                className={cn(c.align === "right" && "text-right tabular-nums", c.className)}
              >
                {c.render(r)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** Breakdown rows with an inline share bar (label · count · amount · %). */
export function BreakdownTable({
  rows,
  money,
  labelHeader,
  empty,
}: {
  rows: { label: string; count: number; amount: number; share: number }[];
  money: (c: number) => string;
  labelHeader: string;
  empty?: string;
}) {
  return (
    <SortableTable
      rows={rows}
      rowKey={(r) => r.label}
      empty={empty ?? "Nothing in this period."}
      cols={[
        { key: "label", label: labelHeader, render: (r) => r.label, sortValue: (r) => r.label },
        {
          key: "count",
          label: "Entries",
          align: "right",
          className: "hidden sm:table-cell",
          render: (r) => r.count,
          sortValue: (r) => r.count,
        },
        {
          key: "amount",
          label: "Amount",
          align: "right",
          render: (r) => money(r.amount),
          sortValue: (r) => r.amount,
        },
        {
          key: "share",
          label: "Share",
          align: "right",
          className: "w-32",
          sortValue: (r) => r.share,
          render: (r) => (
            <span className="flex items-center justify-end gap-2">
              <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:block">
                <span
                  className="block h-full rounded-full bg-foreground/70"
                  style={{ width: `${r.share}%` }}
                />
              </span>
              {r.share}%
            </span>
          ),
        },
      ]}
    />
  );
}
