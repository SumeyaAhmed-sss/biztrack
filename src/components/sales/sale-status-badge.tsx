import { CheckCircle2Icon, Clock3Icon, Undo2Icon, XCircleIcon } from "lucide-react";

import { Badge } from "#/components/ui/badge";
import type { SaleStatus } from "#/domain/sales";
import { cn } from "cn";

const STYLE = {
  paid: {
    label: "Paid",
    icon: CheckCircle2Icon,
    className: "border-transparent bg-success-soft text-success",
  },
  pending: {
    label: "Unpaid",
    icon: Clock3Icon,
    className: "border-transparent bg-warning-soft text-warning",
  },
  refunded: { label: "Voided", icon: Undo2Icon, className: "text-muted-foreground" },
  cancelled: { label: "Cancelled", icon: XCircleIcon, className: "text-muted-foreground" },
} as const;

export function SaleStatusBadge({ status }: { status: SaleStatus }) {
  const { label, icon: Icon, className } = STYLE[status];
  return (
    <Badge variant="outline" className={cn("gap-1", className)}>
      <Icon className="size-3" aria-hidden />
      {label}
    </Badge>
  );
}
