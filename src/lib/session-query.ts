import { type QueryClient, queryOptions } from "@tanstack/react-query";

import { getSessionFn } from "#/server/auth.functions";

/**
 * Session for the layout guards. Reused for a minute, so opening a page doesn't wait for a
 * session request first. It only decides what to show: every server function checks the
 * session itself. "Signed out" is never reused.
 */
export const sessionQuery = queryOptions({
  queryKey: ["session"],
  queryFn: () => getSessionFn(),
  staleTime: (query) => (query.state.data ? 60_000 : 0),
});

/** Call when the session may have changed; the next guard asks the server again. */
export function forgetSession(queryClient: QueryClient) {
  queryClient.removeQueries({ queryKey: sessionQuery.queryKey });
}
