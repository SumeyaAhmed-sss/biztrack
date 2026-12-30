import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { AuthLayout } from "#/components/auth-layout";
import { FormError, TextField } from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import { Form } from "#/components/ui/form";
import { authClient } from "#/lib/auth-client";
import { errorMessage } from "#/lib/session";

export const Route = createFileRoute("/_public/forgot-password")({
  head: () => ({ meta: [{ title: "Forgot password · BizTrack" }] }),
  component: ForgotPasswordPage,
});

const schema = z.object({ email: z.string().trim().toLowerCase().email("Enter a valid email") });

function ForgotPasswordPage() {
  const form = useForm<z.input<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { email: "" },
  });

  const request = useMutation({
    mutationFn: async ({ email }: z.input<typeof schema>) => {
      const { error } = await authClient.requestPasswordReset({
        email,
        redirectTo: "/reset-password",
      });
      if (error) throw new Error(error.message ?? "Could not send the reset email.");
    },
  });

  return (
    <AuthLayout
      title="Forgot your password?"
      description="Enter your email and we'll send you a link to reset it."
      footer={
        <Link to="/login" className="font-medium text-foreground underline underline-offset-4">
          Back to sign in
        </Link>
      }
    >
      {request.isSuccess ? (
        <p className="text-sm">
          If an account exists for <strong>{form.getValues("email")}</strong>, a reset link is on
          its way. The link is valid for 1 hour.
        </p>
      ) : (
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit((v) => request.mutate(v))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={request.error ? errorMessage(request.error) : null} />
            <TextField
              control={form.control}
              name="email"
              label="Email"
              type="email"
              autoComplete="email"
              autoFocus
            />
            <Button type="submit" size="lg" disabled={request.isPending}>
              {request.isPending ? "Sending…" : "Send reset link"}
            </Button>
          </form>
        </Form>
      )}
    </AuthLayout>
  );
}
