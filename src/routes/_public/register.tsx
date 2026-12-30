import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useForm } from "react-hook-form";
import type { z } from "zod";

import { AuthLayout } from "#/components/auth-layout";
import { FormError, TextField } from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "#/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#/components/ui/select";
import { errorMessage } from "#/lib/session";
import { CURRENCIES, registerSchema } from "#/server/auth.schemas";
import { registerOwnerFn } from "#/server/auth.functions";

export const Route = createFileRoute("/_public/register")({
  head: () => ({ meta: [{ title: "Register · BizTrack" }] }),
  component: RegisterPage,
});

type Values = z.input<typeof registerSchema>;

function RegisterPage() {
  const router = useRouter();
  const navigate = useNavigate();
  const form = useForm<Values>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: "",
      email: "",
      phone: "",
      businessName: "",
      currency: "ETB",
      password: "",
    },
  });

  const register = useMutation({
    mutationFn: (values: Values) => registerOwnerFn({ data: values }),
    onSuccess: async () => {
      await router.invalidate();
      await navigate({ to: "/dashboard", replace: true });
    },
  });

  return (
    <AuthLayout
      title="Register your business"
      description="Create an owner account. You can add cashiers later."
      footer={
        <>
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-foreground underline underline-offset-4">
            Sign in
          </Link>
        </>
      }
    >
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit((v) => register.mutate(v))}
          className="flex flex-col gap-4"
          noValidate
        >
          <FormError message={register.error ? errorMessage(register.error) : null} />
          <TextField
            control={form.control}
            name="businessName"
            label="Business name"
            autoComplete="organization"
            autoFocus
          />
          <TextField
            control={form.control}
            name="name"
            label="Your full name"
            autoComplete="name"
          />
          <TextField
            control={form.control}
            name="email"
            label="Email"
            type="email"
            autoComplete="email"
            inputMode="email"
          />
          <TextField
            control={form.control}
            name="phone"
            label="Phone number"
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            placeholder="0911234567"
          />
          <FormField
            control={form.control}
            name="currency"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Currency</FormLabel>
                <Select value={field.value} onValueChange={field.onChange}>
                  <FormControl>
                    <SelectTrigger className="w-full">
                      <SelectValue>{field.value}</SelectValue>
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {CURRENCIES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
          <TextField
            control={form.control}
            name="password"
            label="Password"
            type="password"
            autoComplete="new-password"
            description="At least 8 characters."
          />
          <Button type="submit" size="lg" disabled={register.isPending}>
            {register.isPending ? "Creating account…" : "Create account"}
          </Button>
        </form>
      </Form>
    </AuthLayout>
  );
}
