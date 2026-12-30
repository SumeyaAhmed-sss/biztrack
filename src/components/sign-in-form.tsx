import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { FormError, TextField } from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import { Form } from "#/components/ui/form";
import { errorMessage, homeFor, safeRedirect } from "#/lib/session";
import { signInSchema } from "#/server/auth.schemas";
import { signInFn } from "#/server/auth.functions";

type Values = z.input<typeof signInSchema>;

export function SignInForm({ redirectTo }: { redirectTo?: string }) {
  const router = useRouter();
  const navigate = useNavigate();
  const form = useForm<Values>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "" },
  });

  const signIn = useMutation({
    mutationFn: (values: Values) => signInFn({ data: values }),
    onSuccess: async ({ role }) => {
      await router.invalidate();
      await navigate({ to: safeRedirect(redirectTo) ?? homeFor(role), replace: true });
    },
  });

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit((v) => signIn.mutate(v))}
        className="flex flex-col gap-4"
        noValidate
      >
        <FormError message={signIn.error ? errorMessage(signIn.error) : null} />
        <TextField
          control={form.control}
          name="email"
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          autoFocus
        />
        <TextField
          control={form.control}
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
        />
        <Link
          to="/forgot-password"
          className="-mt-2 self-end text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          Forgot password?
        </Link>
        <Button type="submit" size="lg" disabled={signIn.isPending}>
          {signIn.isPending ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </Form>
  );
}
