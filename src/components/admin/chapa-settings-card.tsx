import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, KeyRoundIcon, WandSparklesIcon } from "lucide-react";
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
import { adminGetChapaFn, adminRemoveChapaFn, adminSaveChapaFn } from "#/server/admin.functions";

function randomSecret() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error("Couldn't copy — select and copy it manually.");
  }
}

/** Platform-wide Chapa merchant keys (secret + webhook secret stored encrypted). */
export function ChapaSettingsCard() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin", "chapa"], queryFn: () => adminGetChapaFn() });
  const [publicKey, setPublicKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (data) setPublicKey(data.publicKey);
  }, [data]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "chapa"] });
  const save = useMutation({
    mutationFn: () =>
      adminSaveChapaFn({
        data: {
          publicKey,
          secretKey: secretKey || undefined,
          webhookSecret: webhookSecret || undefined,
        },
      }),
    onSuccess: async () => {
      toast.success("Chapa settings saved");
      setSecretKey("");
      setWebhookSecret("");
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: () => adminRemoveChapaFn(),
    onSuccess: async () => {
      toast.success("Chapa keys removed");
      setRemoving(false);
      setPublicKey("");
      await refresh();
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRoundIcon className="size-4" /> Online payments (Chapa)
        </CardTitle>
        <CardDescription>
          One Chapa account for every business: cashier online sales and customer credit links are
          paid into it. Find the keys in the Chapa dashboard under Settings → API.
        </CardDescription>
        {data?.configured && (
          <CardAction>
            <Badge variant={data.testMode ? "outline" : "secondary"}>
              {data.testMode ? "Test mode" : "Live"}
            </Badge>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <FormError message={save.error ? errorMessage(save.error) : null} />
          <div className="grid gap-1.5">
            <Label htmlFor="chapa-public">Public key</Label>
            <Input
              id="chapa-public"
              className="font-mono text-sm"
              placeholder="CHAPUBK_TEST-…"
              value={publicKey}
              onChange={(e) => setPublicKey(e.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="chapa-secret">Secret key</Label>
            <Input
              id="chapa-secret"
              type="password"
              className="font-mono text-sm"
              placeholder={
                data?.secretKeyMasked ? `Saved: ${data.secretKeyMasked}` : "CHASECK_TEST-…"
              }
              value={secretKey}
              onChange={(e) => setSecretKey(e.target.value)}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              Stored encrypted and never shown again. Leave blank to keep the saved key.
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="chapa-webhook">Webhook secret</Label>
            <div className="flex gap-2">
              <Input
                id="chapa-webhook"
                className="font-mono text-sm"
                placeholder={
                  data?.hasWebhookSecret ? "Saved — leave blank to keep" : "At least 16 characters"
                }
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                autoComplete="off"
              />
              <Button
                type="button"
                variant="outline"

                onClick={() => setWebhookSecret(randomSecret())}
              >
                <WandSparklesIcon /> Generate
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              In Chapa → Settings → Webhooks, set the URL below and paste the same secret.
            </p>
          </div>
          {data && (
            <div className="grid gap-1.5">
              <Label>Webhook URL</Label>
              <div className="flex gap-2">
                <Input readOnly value={data.webhookUrl} className="font-mono text-sm" />
                <Button
                  type="button"
                  variant="outline"

                  aria-label="Copy webhook URL"
                  onClick={() => void copy(data.webhookUrl, "Webhook URL")}
                >
                  <CopyIcon />
                </Button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save Chapa settings"}
            </Button>
            {data?.configured && (
              <Button
                type="button"
                variant="ghost"

                onClick={() => setRemoving(true)}
              >
                Remove keys
              </Button>
            )}
          </div>
        </form>
      </CardContent>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove Chapa keys?"
        description="No business can take online payments until keys are added again. Existing links stop being confirmed automatically."
        confirmLabel="Remove keys"
        pending={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </Card>
  );
}
