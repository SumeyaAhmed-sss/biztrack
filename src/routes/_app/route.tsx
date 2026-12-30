import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

import { AppShell } from "#/components/app-shell";
import { AppLoading } from "#/components/loading";
import { sessionQuery } from "#/lib/session-query";

/** Signed-in business users (owner + cashier). */
export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ context, location }) => {
    const session = await context.queryClient.fetchQuery(sessionQuery);
    if (!session) {
      throw redirect({ to: "/login", search: { redirect: location.href } });
    }
    if (session.user.role === "admin") throw redirect({ to: "/admin" });
    return { session };
  },
  pendingComponent: AppLoading,
  component: AppLayout,
});

function AppLayout() {
  const { session } = Route.useRouteContext();
  return (
    <AppShell session={session}>
      <Outlet />
    </AppShell>
  );
}
