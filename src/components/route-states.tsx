import { type ErrorComponentProps, Link, useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Button } from "#/components/ui/button";
import { errorMessage } from "#/lib/session";
import { forgetSession } from "#/lib/session-query";

function Message({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-16 text-center">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="text-muted-foreground">{children}</p>
      <div className="mt-2 flex gap-2">{actions}</div>
    </div>
  );
}

const home = (
  <Button asChild variant="outline">
    <Link to="/">Go to the start page</Link>
  </Button>
);

/** Shown in place of a page that failed to load. */
export function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  // our services answer "Customer not found." for a wrong or deleted id
  if (errorMessage(error).endsWith(" not found.")) return <RouteNotFound />;
  return (
    <Message
      title="This page couldn't be loaded"
      actions={
        <>
          <Button
            onClick={() => {
              reset();
              forgetSession(router.options.context.queryClient);
              void router.invalidate();
            }}
          >
            Try again
          </Button>
          {home}
        </>
      }
    >
      Check your internet connection and try again. Nothing you saved before is lost.
    </Message>
  );
}

export function RouteNotFound() {
  return (
    <Message title="Page not found" actions={home}>
      The address may be wrong, or what it showed was deleted.
    </Message>
  );
}
