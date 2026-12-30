import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, CheckCircle2Icon, CircleIcon } from "lucide-react";

import { Card, CardHeader, CardTitle } from "#/components/ui/card";
import { setupQuery } from "#/lib/queries";
import { cn } from "cn";

/** What a new shop should do first. Goes away once it has a product and a sale. */
export function FirstStepsCard() {
  const { data } = useQuery(setupQuery());
  if (!data || (data.hasProducts && data.hasSales)) return null;
  const steps = [
    {
      to: "/inventory" as const,
      done: data.hasProducts,
      title: "Add your products",
      detail: "With their cost, price and how many you have.",
    },
    {
      to: "/team" as const,
      done: data.hasCashiers,
      title: "Add a cashier (optional)",
      detail: "Cashiers can only sell. They don't see your profit.",
    },
    {
      to: "/sales" as const,
      done: data.hasSales,
      title: "Record your first sale",
      detail: "Stock and profit update by themselves.",
    },
  ];
  return (
    <Card className="mb-6 gap-0 pb-0">
      <CardHeader className="pb-3">
        <CardTitle>Get started</CardTitle>
      </CardHeader>
      <ol className="divide-y border-t">
        {steps.map((s) => (
          <li key={s.to}>
            <Link to={s.to} className="flex items-center gap-3 px-5 py-3 hover:bg-secondary/50">
              {s.done ? (
                <CheckCircle2Icon className="size-5 shrink-0 text-success" aria-label="Done" />
              ) : (
                <CircleIcon
                  className="size-5 shrink-0 text-muted-foreground"
                  aria-label="Not done"
                />
              )}
              <span className="min-w-0 flex-1">
                <span className={cn("block font-medium", s.done && "text-muted-foreground")}>
                  {s.title}
                </span>
                <span className="block text-sm text-muted-foreground">{s.detail}</span>
              </span>
              <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}
