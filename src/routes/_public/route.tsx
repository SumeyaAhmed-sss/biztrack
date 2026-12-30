import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

import { homeFor } from "#/lib/session";
import { forgetSession } from "#/lib/session-query";
import { getSessionFn } from "#/server/auth.functions";

/** Pages for signed-out users; signed-in users are sent to their home page. */
export const Route = createFileRoute("/_public")({
  beforeLoad: async ({ context }) => {
    // whoever signs in next must not get the previous session
    forgetSession(context.queryClient);
    const session = await getSessionFn();
    if (session) throw redirect({ to: homeFor(session.user.role) });
  },
  component: Outlet,
});
