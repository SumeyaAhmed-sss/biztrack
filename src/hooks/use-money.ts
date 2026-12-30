import { useRouteContext } from "@tanstack/react-router";
import { useCallback } from "react";

import { formatMoney } from "#/domain/money";

/** Formats cents in the signed-in business's currency. */
export function useMoney() {
  const currency = useRouteContext({
    from: "/_app",
    select: (c) => c.session.business?.currency ?? "ETB",
  });
  return useCallback((cents: number) => formatMoney(cents, currency), [currency]);
}

/** Cents → editable form string ("1250.50"). */
export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2);
}
