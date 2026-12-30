import { CheckCircle2Icon, Clock3Icon, RotateCcwIcon, XCircleIcon } from "lucide-react";

import { Badge } from "#/components/ui/badge";
import { cn } from "cn";

const STYLE = {
  pending: { label: "Pending", icon: Clock3Icon, className: "" },
  success: {
    label: "Paid",
    icon: CheckCircle2Icon,
    className: "border-transparent bg-success-soft text-success",
  },
  failed: { label: "Failed / cancelled", icon: XCircleIcon, className: "text-muted-foreground" },
  refunded: { label: "Refunded", icon: RotateCcwIcon, className: "" },
} as const;

export function PaymentStatusBadge({ status }: { status: keyof typeof STYLE }) {
  const { label, icon: Icon, className } = STYLE[status];
  return (
    <Badge variant="outline" className={cn("gap-1", className)}>
      <Icon className="size-3" aria-hidden />
      {label}
    </Badge>
  );
}
