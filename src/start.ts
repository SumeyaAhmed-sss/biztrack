import { createMiddleware, createStart } from "@tanstack/react-start";

import { logError } from "#/server/error-log";
import { toAppError } from "#/server/errors";

/**
 * Log unexpected server-function failures to the admin error log, and show the user
 * a plain message instead of e.g. the failed SQL. Redirects aren't Errors: passed on.
 */
const errorLogging = createMiddleware({ type: "function" }).server(
  async ({ next, serverFnMeta }) => {
    try {
      return await next();
    } catch (err) {
      await logError(`serverFn:${serverFnMeta.name}`, err, { file: serverFnMeta.filename });
      throw err instanceof Error ? toAppError(err) : err;
    }
  },
);

export const startInstance = createStart(() => ({
  functionMiddleware: [errorLogging],
}));
