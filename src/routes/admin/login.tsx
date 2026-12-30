import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod";

/** Old admin sign-in address: everyone now signs in at /login. */
export const Route = createFileRoute("/admin/login")({
  validateSearch: z.object({ reason: z.enum(["idle", "expired"]).optional() }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/login", search: { reason: search.reason }, statusCode: 301 });
  },
});
