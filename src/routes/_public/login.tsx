import { Link, createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { AuthLayout } from "#/components/auth-layout";
import { SignInForm } from "#/components/sign-in-form";

export const Route = createFileRoute("/_public/login")({
  validateSearch: z.object({
    redirect: z.string().optional(),
    reason: z.enum(["idle", "reset", "expired"]).optional(),
  }),
  head: () => ({ meta: [{ title: "Sign in · BizTrack" }] }),
  component: LoginPage,
});

const REASONS = {
  idle: "You were signed out after 30 minutes of inactivity.",
  expired: "Your session has expired. Please sign in again.",
  reset: "Your password was changed. Sign in with your new password.",
} as const;

function LoginPage() {
  const { redirect, reason } = Route.useSearch();
  return (
    <AuthLayout
      title="Sign in"
      description={reason && REASONS[reason]}
      footer={
        <>
          New to BizTrack?{" "}
          <Link to="/register" className="font-medium text-foreground underline underline-offset-4">
            Register your business
          </Link>
        </>
      }
    >
      <SignInForm redirectTo={redirect} />
    </AuthLayout>
  );
}
