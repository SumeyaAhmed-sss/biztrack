import {
  CheckCircle2Icon,
  CircleDashedIcon,
  ContrastIcon,
  OctagonAlertIcon,
  Trash2Icon,
} from "lucide-react";

import { Badge } from "#/components/ui/badge";
import type { CreditStatus } from "#/domain/credit";
import { cn } from "cn";
import { CREDIT_STATUS_LABELS } from "#/server/credit.schemas";

const STYLE: Record<CreditStatus, { icon: typeof CheckCircle2Icon; className: string }> = {
  pending: { icon: CircleDashedIcon, className: "" },
  partial: { icon: ContrastIcon, className: "" },
  paid: {
    icon: CheckCircle2Icon,
    className: "border-transparent bg-success-soft text-success",
  },
  overdue: {
    icon: OctagonAlertIcon,
    className: "border-transparent bg-danger-soft text-destructive",
  },
  deleted: { icon: Trash2Icon, className: "text-muted-foreground line-through" },
};

/** Status always shown as icon + label, never colour alone. */
export function CreditStatusBadge({ status }: { status: CreditStatus }) {
  const { icon: Icon, className } = STYLE[status];
  return (
    <Badge variant="outline" className={cn("gap-1", className)}>
      <Icon className="size-3" aria-hidden />
      {CREDIT_STATUS_LABELS[status]}
    </Badge>
  );
}
