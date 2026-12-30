import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { AuthLayout } from "#/components/auth-layout";
import { FormError, TextField } from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import { Form } from "#/components/ui/form";
import { authClient } from "#/lib/auth-client";
import { errorMessage } from "#/lib/session";
import { resetPasswordSchema } from "#/server/auth.schemas";

export const Route = createFileRoute("/_public/reset-password")({
  validateSearch: z.object({ token: z.string().optional(), error: z.string().optional() }),
  head: () => ({ meta: [{ title: "Reset password · BizTrack" }] }),
  component: ResetPasswordPage,
});

type Values = z.input<typeof resetPasswordSchema>;

function ResetPasswordPage() {
  const { token, error } = Route.useSearch();
  const navigate = useNavigate();
  const form = useForm<Values>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { newPassword: "", confirmPassword: "" },
  });

  const reset = useMutation({
    mutationFn: async ({ newPassword }: Values) => {
      const res = await authClient.resetPassword({ newPassword, token });
      if (res.error) throw new Error(res.error.message ?? "Could not reset the password.");
    },
    onSuccess: () => navigate({ to: "/login", search: { reason: "reset" } }),
  });

  if (!token || error) {
    return (
      <AuthLayout title="Link invalid or expired" description="Request a new password reset link.">
        <Button asChild size="lg" className="w-full">
          <Link to="/forgot-password">Request a new link</Link>
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Choose a new password">
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit((v) => reset.mutate(v))}
          className="flex flex-col gap-4"
          noValidate
        >
          <FormError message={reset.error ? errorMessage(reset.error) : null} />
          <TextField
            control={form.control}
            name="newPassword"
            label="New password"
            type="password"
            autoComplete="new-password"
            autoFocus
          />
          <TextField
            control={form.control}
            name="confirmPassword"
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
          />
          <Button type="submit" size="lg" disabled={reset.isPending}>
            {reset.isPending ? "Saving…" : "Reset password"}
          </Button>
        </form>
      </Form>
    </AuthLayout>
  );
}
