import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

import { AppShell } from "#/components/app-shell";
import { AppLoading } from "#/components/loading";
import { sessionQuery } from "#/lib/session-query";

export const Route = createFileRoute("/admin/_panel")({
  beforeLoad: async ({ context, location }) => {
    const session = await context.queryClient.fetchQuery(sessionQuery);
    if (!session) throw redirect({ to: "/login", search: { redirect: location.href } });
    if (session.user.role !== "admin") throw redirect({ to: "/" });
    return { session };
  },
  pendingComponent: AppLoading,
  component: AdminLayout,
});

function AdminLayout() {
  const { session } = Route.useRouteContext();
  return (
    <AppShell session={session}>
      <Outlet />
    </AppShell>
  );
}
