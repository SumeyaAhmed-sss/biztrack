import { createFileRoute, redirect } from "@tanstack/react-router";

/** Customers and suppliers share one page; old links to the customer list still work. */
export const Route = createFileRoute("/_app/_owner/customers/")({
  beforeLoad: () => {
    throw redirect({ to: "/contacts", replace: true });
  },
});
