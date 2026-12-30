import { queryOptions, useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { MailIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FormPending } from "#/components/loading";
import { ChapaSettingsCard } from "#/components/admin/chapa-settings-card";
import { SmsSettingsCard } from "#/components/admin/sms-settings-card";
import { PageHeader } from "#/components/app-shell";
import { FormError } from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "#/components/ui/card";
import { Checkbox } from "#/components/ui/checkbox";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { errorMessage } from "#/lib/session";
import {
  adminGetSettingsFn,
  adminSaveNotificationsFn,
  adminSaveSmtpFn,
  adminTestEmailFn,
} from "#/server/admin.functions";

const settingsQuery = () =>
  queryOptions({ queryKey: ["admin", "settings"], queryFn: () => adminGetSettingsFn() });

export const Route = createFileRoute("/admin/_panel/settings")({
  loader: ({ context }) => context.queryClient.ensureQueryData(settingsQuery()),
  head: () => ({ meta: [{ title: "Settings · Admin · BizTrack" }] }),
  pendingComponent: FormPending,
  component: AdminSettingsPage,
});

function AdminSettingsPage() {
  return (
    <>
      <PageHeader title="System settings" />
      <div className="grid max-w-2xl gap-6">
        <SmtpCard />
        <ChapaSettingsCard />
        <SmsSettingsCard />
        <NotificationDefaultsCard />
      </div>
    </>
  );
}

function SmtpCard() {
  const { data } = useSuspenseQuery(settingsQuery());
  const { session } = Route.useRouteContext();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    host: data.smtp.host,
    port: String(data.smtp.port),
    user: data.smtp.user,
    password: "",
    from: data.smtp.from,
  });
  const [testTo, setTestTo] = useState(session.user.email);
  useEffect(() => {
    setForm((f) => ({
      ...f,
      host: data.smtp.host,
      port: String(data.smtp.port),
      user: data.smtp.user,
      from: data.smtp.from,
    }));
  }, [data.smtp]);

  const save = useMutation({
    mutationFn: (clearPassword?: boolean) =>
      adminSaveSmtpFn({
        data: {
          host: form.host,
          port: Number(form.port) || 587,
          user: form.user,
          password: form.password || undefined,
          from: form.from,
          clearPassword,
        },
      }),
    onSuccess: async () => {
      toast.success("Email settings saved");
      setForm((f) => ({ ...f, password: "" }));
      await qc.invalidateQueries({ queryKey: ["admin", "settings"] });
    },
  });
  const test = useMutation({
    mutationFn: () => adminTestEmailFn({ data: { to: testTo } }),
    onSuccess: (r) =>
      toast.success(
        r.via === "smtp"
          ? `Test email sent to ${testTo}`
          : "SMTP isn't configured — the test email was written to the server log.",
      ),
    onError: (e) => toast.error(errorMessage(e), { duration: 10_000 }),
  });
  const field = (k: keyof typeof form) => ({
    value: form[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [k]: e.target.value })),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Email server (SMTP)</CardTitle>
        <CardDescription>
          Used for password resets, alert emails and payment links. Overrides the server's .env
          settings. Leave the host empty to use .env instead.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(undefined);
          }}
        >
          <FormError message={save.error ? errorMessage(save.error) : null} />
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <div className="grid gap-1.5">
              <Label htmlFor="host">Host</Label>
              <Input id="host" placeholder="smtp.gmail.com" {...field("host")} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="port">Port</Label>
              <Input id="port" type="number" {...field("port")} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="user">Username</Label>
              <Input id="user" autoComplete="off" {...field("user")} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="pass">Password</Label>
              <Input
                id="pass"
                type="password"

                autoComplete="new-password"
                placeholder={data.smtp.hasPassword ? "Saved — leave blank to keep" : ""}
                {...field("password")}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="from">From address</Label>
            <Input
              id="from"

              placeholder="BizTrack <no-reply@yourdomain.com>"
              {...field("from")}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>
              Save email settings
            </Button>
            {data.smtp.hasPassword && (
              <Button
                type="button"
                variant="ghost"

                onClick={() => save.mutate(true)}
              >
                Remove saved password
              </Button>
            )}
          </div>
        </form>
        <div className="mt-6 flex flex-wrap items-end gap-2 border-t pt-4">
          <div className="grid flex-1 gap-1.5">
            <Label htmlFor="test-to">Send a test email to</Label>
            <Input
              id="test-to"
              type="email"

              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
            />
          </div>
          <Button
            variant="outline"

            disabled={test.isPending}
            onClick={() => test.mutate()}
          >
            <MailIcon /> {test.isPending ? "Sending…" : "Send test"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function NotificationDefaultsCard() {
  const { data } = useSuspenseQuery(settingsQuery());
  const qc = useQueryClient();
  const [v, setV] = useState(data.notifications);
  useEffect(() => setV(data.notifications), [data.notifications]);
  const save = useMutation({
    mutationFn: () => adminSaveNotificationsFn({ data: v }),
    onSuccess: async () => {
      toast.success("Notification defaults saved");
      await qc.invalidateQueries({ queryKey: ["admin", "settings"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Notification defaults</CardTitle>
        <CardDescription>
          Owners choose which alerts they get in their own settings.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <label className="flex items-start gap-3 rounded-md border p-3">
          <Checkbox
            checked={v.emailAlertsEnabled}
            onCheckedChange={(c) => setV((x) => ({ ...x, emailAlertsEnabled: c === true }))}
            className="mt-0.5"
          />
          <span className="grid gap-1">
            <span className="text-sm font-medium">Send alert emails</span>
            <span className="text-sm text-muted-foreground">
              Turn off to stop all alert emails platform-wide (password and payment emails still
              send).
            </span>
          </span>
        </label>
        <label className="flex items-start gap-3 rounded-md border p-3">
          <Checkbox
            checked={v.emailAlertsDefault}
            onCheckedChange={(c) => setV((x) => ({ ...x, emailAlertsDefault: c === true }))}
            className="mt-0.5"
          />
          <span className="grid gap-1">
            <span className="text-sm font-medium">New businesses get alert emails</span>
            <span className="text-sm text-muted-foreground">
              Owners can change this for their business in their own settings.
            </span>
          </span>
        </label>
        <Button className="w-fit" onClick={() => save.mutate()} disabled={save.isPending}>
          Save defaults
        </Button>
      </CardContent>
    </Card>
  );
}
