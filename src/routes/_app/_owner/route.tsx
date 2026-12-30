import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

/** Owner-only pages. Cashiers are redirected to the sales form (TC-05). */
export const Route = createFileRoute("/_app/_owner")({
  beforeLoad: ({ context }) => {
    if (context.session.user.role !== "owner") throw redirect({ to: "/sales" });
  },
  component: Outlet,
});
