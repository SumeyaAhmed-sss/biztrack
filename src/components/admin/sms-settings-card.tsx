import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquareIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "#/components/confirm-dialog";
import { FormError } from "#/components/form-fields";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { errorMessage } from "#/lib/session";
import {
  adminGetSmsFn,
  adminRemoveSmsFn,
  adminSaveSmsFn,
  adminTestSmsFn,
} from "#/server/admin.functions";

/** Platform-wide textbee.dev SMS gateway (API key stored encrypted). */
export function SmsSettingsCard() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin", "sms"], queryFn: () => adminGetSmsFn() });
  const [apiKey, setApiKey] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [testTo, setTestTo] = useState("");
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (data) setDeviceId(data.deviceId);
  }, [data]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "sms"] });
  const save = useMutation({
    mutationFn: () =>
      adminSaveSmsFn({ data: { apiKey: apiKey || undefined, deviceId: deviceId || undefined } }),
    onSuccess: async () => {
      toast.success("SMS settings saved");
      setApiKey("");
      await refresh();
    },
  });
  const test = useMutation({
    mutationFn: () => adminTestSmsFn({ data: { to: testTo } }),
    onSuccess: () => toast.success("Test SMS sent — check the phone"),
    onError: (err) => toast.error(errorMessage(err)),
  });
  const remove = useMutation({
    mutationFn: () => adminRemoveSmsFn(),
    onSuccess: async () => {
      toast.success("SMS settings removed");
      setRemoving(false);
      setDeviceId("");
      await refresh();
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquareIcon className="size-4" /> SMS (textbee.dev)
        </CardTitle>
        <CardDescription>
          Texts online payment links to every business's customers from one Android phone. Install
          the textbee app, link the phone, then copy the API key and device ID from the textbee
          dashboard.
        </CardDescription>
        <CardAction>
          <Badge variant={data?.configured ? "secondary" : "outline"}>
            {data?.configured ? "Connected" : "Not set up"}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <FormError message={save.error ? errorMessage(save.error) : null} />
          <div className="grid gap-1.5">
            <Label htmlFor="textbee-key">API key</Label>
            <Input
              id="textbee-key"
              type="password"
              className="font-mono text-sm"
              placeholder={data?.apiKeyMasked ? `Saved: ${data.apiKeyMasked}` : "textbee API key"}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              Stored encrypted. Leave blank to keep the saved key.
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="textbee-device">Device ID (optional)</Label>
            <Input
              id="textbee-device"
              className="font-mono text-sm"
              placeholder="Uses your default device if empty"
              value={deviceId}
              onChange={(e) => setDeviceId(e.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save SMS settings"}
            </Button>
            {data?.configured && (
              <Button
                type="button"
                variant="ghost"

                onClick={() => setRemoving(true)}
              >
                Remove
              </Button>
            )}
          </div>
        </form>
        {data?.configured && (
          <div className="grid gap-1.5 border-t pt-4">
            <Label htmlFor="textbee-test">Send a test SMS</Label>
            <div className="flex gap-2">
              <Input
                id="textbee-test"
                type="tel"

                placeholder="09…"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"

                disabled={test.isPending || !testTo.trim()}
                onClick={() => test.mutate()}
              >
                {test.isPending ? "Sending…" : "Send test"}
              </Button>
            </div>
          </div>
        )}
        {!data?.configured && (
          <p className="text-xs text-muted-foreground">
            Until this is set up, payment SMS are only written to the server log (handy for demos).
          </p>
        )}
      </CardContent>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove SMS settings?"
        description="Payment links will no longer be texted to customers."
        confirmLabel="Remove"
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </Card>
  );
}
