import { type ReactNode, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronDownIcon } from "lucide-react";
import { Collapsible } from "radix-ui";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { FormPending } from "#/components/loading";
import { ThemeSwitch } from "#/components/theme";
import { FormError, TextField } from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import { Label } from "#/components/ui/label";
import { Card, CardContent } from "#/components/ui/card";
import {
  Form,
  FormControl,
  FormDescription,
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
import { Switch } from "#/components/ui/switch";
import {
  NOTIFICATIONS,
  NOTIFICATION_GROUPS,
  NOTIFICATION_TYPES,
  type NotificationType,
} from "#/domain/notifications";
import { authClient } from "#/lib/auth-client";
import { forgetSession } from "#/lib/session-query";
import { errorMessage } from "#/lib/session";
import {
  CURRENCIES,
  businessSchema,
  changePasswordSchema,
  profileSchema,
} from "#/server/auth.schemas";
import {
  getBusinessSettingsFn,
  setEmailAlertsFn,
  setNotificationTypeFn,
  updateBusinessFn,
  updateProfileFn,
} from "#/server/settings.functions";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({ meta: [{ title: "Settings · BizTrack" }] }),
  pendingComponent: FormPending,
  component: SettingsPage,
});

function SettingsPage() {
  const { session } = Route.useRouteContext();
  return (
    <>
      <PageHeader title="Settings" />
      <div className="flex flex-col gap-8">
        {session.user.role === "owner" && session.business && (
          <>
            <BusinessCard business={session.business} />
            <NotificationsCard />
          </>
        )}
        <ProfileCard user={session.user} />
        <PasswordCard />
        <Section title="Appearance">
          <div className="max-w-56">
            <ThemeSwitch />
          </div>
        </Section>
      </div>
    </>
  );
}

type BusinessValues = z.input<typeof businessSchema>;

const businessSettingsQuery = queryOptions({
  queryKey: ["settings", "business"],
  queryFn: () => getBusinessSettingsFn(),
});

function BusinessCard({ business }: { business: { name: string; currency: string } }) {
  const router = useRouter();
  const { data: settings } = useQuery(businessSettingsQuery);
  const locked = settings?.currencyLocked ?? false;
  const form = useForm<BusinessValues>({
    resolver: zodResolver(businessSchema),
    defaultValues: {
      name: business.name,
      currency: business.currency as BusinessValues["currency"],
    },
  });
  const save = useMutation({
    mutationFn: (v: BusinessValues) => updateBusinessFn({ data: v }),
    onSuccess: async () => {
      toast.success("Business updated");
      forgetSession(router.options.context.queryClient);
      await router.invalidate();
    },
  });
  return (
    <Section title="Business">
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit((v) => save.mutate(v))}
          className="flex flex-col gap-4"
          noValidate
        >
          <FormError message={save.error ? errorMessage(save.error) : null} />
          <TextField control={form.control} name="name" label="Business name" />
          <FormField
            control={form.control}
            name="currency"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Preferred currency</FormLabel>
                <Select value={field.value} onValueChange={field.onChange} disabled={locked}>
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
                {locked && (
                  <FormDescription>
                    The currency can't be changed once sales, expenses or debts are recorded,
                    because past amounts would not be converted.
                  </FormDescription>
                )}
                <FormMessage />
              </FormItem>
            )}
          />
          <Button type="submit" className="w-fit" disabled={save.isPending}>
            Save business
          </Button>
        </form>
      </Form>
    </Section>
  );
}

type ProfileValues = z.input<typeof profileSchema>;

function ProfileCard({ user }: { user: { name: string; email: string; phone: string | null } }) {
  const router = useRouter();
  const form = useForm<ProfileValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: { name: user.name, phone: user.phone ?? "" },
  });
  const save = useMutation({
    mutationFn: (v: ProfileValues) => updateProfileFn({ data: v }),
    onSuccess: async () => {
      toast.success("Profile updated");
      forgetSession(router.options.context.queryClient);
      await router.invalidate();
    },
  });
  return (
    <Section title="Your profile" description={<>Signed in as {user.email}</>}>
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit((v) => save.mutate(v))}
          className="flex flex-col gap-4"
          noValidate
        >
          <FormError message={save.error ? errorMessage(save.error) : null} />
          <TextField control={form.control} name="name" label="Full name" />
          <TextField control={form.control} name="phone" label="Phone" type="tel" />
          <Button type="submit" className="w-fit" disabled={save.isPending}>
            Save profile
          </Button>
        </form>
      </Form>
    </Section>
  );
}

type PasswordValues = z.input<typeof changePasswordSchema>;

function PasswordCard() {
  const navigate = useNavigate();
  const form = useForm<PasswordValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" },
  });
  const change = useMutation({
    mutationFn: async (v: PasswordValues) => {
      const res = await authClient.changePassword({
        currentPassword: v.currentPassword,
        newPassword: v.newPassword,
        revokeOtherSessions: true,
      });
      if (res.error) throw new Error(res.error.message ?? "Could not change the password.");
    },
    onSuccess: async () => {
      toast.success("Password changed. Other devices were signed out.");
      form.reset();
      await navigate({ to: "/settings" });
    },
  });
  return (
    <Section title="Change password">
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit((v) => change.mutate(v))}
          className="flex flex-col gap-4"
          noValidate
        >
          <FormError message={change.error ? errorMessage(change.error) : null} />
          <TextField
            control={form.control}
            name="currentPassword"
            label="Current password"
            type="password"
            autoComplete="current-password"
          />
          <TextField
            control={form.control}
            name="newPassword"
            label="New password"
            type="password"
            autoComplete="new-password"
          />
          <TextField
            control={form.control}
            name="confirmPassword"
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
          />
          <Button type="submit" className="w-fit" disabled={change.isPending}>
            Change password
          </Button>
        </form>
      </Form>
    </Section>
  );
}

type BusinessSettings = Awaited<ReturnType<typeof getBusinessSettingsFn>>;

function NotificationsCard() {
  const qc = useQueryClient();
  const { data } = useQuery(businessSettingsQuery);
  const [open, setOpen] = useState(false);
  const { queryKey } = businessSettingsQuery;

  const toggleEmail = useMutation({
    mutationFn: (enabled: boolean) => setEmailAlertsFn({ data: { enabled } }),
    onSuccess: async (_, enabled) => {
      toast.success(enabled ? "Email alerts turned on" : "Email alerts turned off");
      await qc.invalidateQueries({ queryKey });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const mutationKey = ["settings", "notification-type"];
  const toggleType = useMutation({
    mutationKey,
    // one after another, so the last click on a switch is the one that stays
    scope: { id: "notification-type" },
    mutationFn: (v: { type: NotificationType; enabled: boolean }) =>
      setNotificationTypeFn({ data: v }),
    onMutate: async ({ type, enabled }) => {
      await qc.cancelQueries({ queryKey });
      qc.setQueryData<BusinessSettings>(
        queryKey,
        (s) =>
          s && {
            ...s,
            mutedAlerts: [...s.mutedAlerts.filter((t) => t !== type), ...(enabled ? [] : [type])],
          },
      );
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: async () => {
      // while other switches are still saving, a refetch would flip them back
      if (qc.isMutating({ mutationKey }) > 1) return;
      await Promise.all(
        [queryKey, ["notifications"], ["dashboard"]].map((key) =>
          qc.invalidateQueries({ queryKey: key }),
        ),
      );
    },
  });

  const isOn = (type: NotificationType) => !data?.mutedAlerts.includes(type);
  const onCount = NOTIFICATION_TYPES.filter(isOn).length;

  return (
    <Section title="Notifications">
      <div className="divide-y rounded-md border">
        <SwitchRow
          id="email-alerts"
          label="Email me new alerts"
          description="Sent once a day, only for the notifications turned on below."
          checked={data?.emailAlerts ?? true}
          disabled={!data || toggleEmail.isPending}
          onCheckedChange={(enabled) => toggleEmail.mutate(enabled)}
        />
        <Collapsible.Root open={open} onOpenChange={setOpen}>
          <Collapsible.Trigger className="flex w-full items-center justify-between gap-4 rounded-md p-3 text-left outline-none hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <span className="grid gap-1">
              <span className="text-sm leading-none font-medium">Notification types</span>
              <span className="text-sm text-muted-foreground">
                {data ? `${onCount} of ${NOTIFICATION_TYPES.length} on` : "Loading…"}
              </span>
            </span>
            <ChevronDownIcon
              className={cn(
                "size-4 shrink-0 text-muted-foreground transition-transform",
                open && "rotate-180",
              )}
              aria-hidden
            />
          </Collapsible.Trigger>
          <Collapsible.Content className="border-t pb-2">
            {NOTIFICATION_GROUPS.map((group) => (
              <div key={group.name} role="group" aria-label={group.name}>
                <h3 className="px-3 pt-4 pb-1 text-sm font-semibold">{group.name}</h3>
                {group.types.map((type) => (
                  <SwitchRow
                    key={type}
                    id={`notification-${type}`}
                    label={NOTIFICATIONS[type].label}
                    description={NOTIFICATIONS[type].description}
                    checked={isOn(type)}
                    disabled={!data}
                    onCheckedChange={(enabled) => toggleType.mutate({ type, enabled })}
                  />
                ))}
              </div>
            ))}
          </Collapsible.Content>
        </Collapsible.Root>
      </div>
    </Section>
  );
}

function SwitchRow({
  id,
  label,
  description,
  ...control
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 p-3">
      <div className="grid gap-1">
        <Label htmlFor={id}>{label}</Label>
        <p id={`${id}-description`} className="text-sm text-muted-foreground">
          {description}
        </p>
      </div>
      <Switch id={id} aria-describedby={`${id}-description`} {...control} />
    </div>
  );
}

/** Settings row: what it is on the left, the form on the right (stacks on mobile). */
function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-3 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] md:gap-10">
      <div className="md:pt-5">
        <h2 className="font-semibold">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      <Card className="max-w-2xl">
        <CardContent>{children}</CardContent>
      </Card>
    </section>
  );
}
