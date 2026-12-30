import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2Icon, Clock3Icon, ShieldCheckIcon, XCircleIcon } from "lucide-react";

import { AuthLayout } from "#/components/auth-layout";
import { Button } from "#/components/ui/button";
import { formatMoney } from "#/domain/money";
import { getPublicPaymentFn } from "#/server/payments.functions";

/** Public page customers return to after paying on Chapa (no sign-in). */
export const Route = createFileRoute("/pay/$txRef")({
  loader: ({ params }) => getPublicPaymentFn({ data: { txRef: params.txRef } }),
  head: () => ({ meta: [{ title: "Payment · BizTrack" }, { name: "robots", content: "noindex" }] }),
  errorComponent: () => (
    <AuthLayout
      title="Payment not found"
      description="This payment link is invalid or has expired."
    >
      <p className="text-sm text-muted-foreground">Ask the shop to send you a new link.</p>
    </AuthLayout>
  ),
  component: PayPage,
});

function PayPage() {
  const { txRef } = Route.useParams();
  const initial = Route.useLoaderData();
  // Keep checking while Chapa confirms (usually a few seconds).
  const { data, isFetching, refetch } = useQuery({
    queryKey: ["pay", txRef],
    queryFn: () => getPublicPaymentFn({ data: { txRef } }),
    initialData: initial,
    refetchInterval: (q) => (q.state.data?.status === "pending" ? 5_000 : false),
  });
  const amount = formatMoney(data.amount, data.currency);

  if (data.status === "refunded") {
    return (
      <AuthLayout title="Payment refunded" description={`${amount} from ${data.businessName}`}>
        <p className="py-2 text-center">
          {data.businessName} refunded this payment. If the money hasn't reached you yet, contact
          them.
        </p>
      </AuthLayout>
    );
  }

  if (data.status === "success") {
    return (
      <AuthLayout title="Payment received" description={`${amount} to ${data.businessName}`}>
        <div className="flex flex-col items-center gap-3 py-2 text-center">
          <CheckCircle2Icon className="size-12 text-success" aria-hidden />
          <p>Thank you! {data.businessName} has been notified. You can close this page.</p>
        </div>
      </AuthLayout>
    );
  }

  if (data.status === "failed") {
    return (
      <AuthLayout title="Payment not completed" description={`${amount} to ${data.businessName}`}>
        <div className="flex flex-col items-center gap-3 py-2 text-center">
          <XCircleIcon className="size-12 text-destructive" aria-hidden />
          <p>This payment didn't go through, or the shop cancelled the link.</p>
          <p className="text-sm text-muted-foreground">
            If money left your account, contact {data.businessName} and show them your payment
            message. Otherwise, ask them for a new link.
          </p>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={`Pay ${amount}`} description={`Payment request from ${data.businessName}`}>
      <div className="flex flex-col gap-4">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Clock3Icon className="size-4" aria-hidden />
          {isFetching ? "Checking with Chapa…" : "Waiting for payment confirmation."}
        </p>
        {data.checkoutUrl && (
          <Button asChild size="lg" className="h-12 text-base">
            <a href={data.checkoutUrl} rel="noreferrer">
              Pay with Chapa
            </a>
          </Button>
        )}
        <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>
          I've paid — check again
        </Button>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <ShieldCheckIcon className="size-4" aria-hidden />
          Payments are processed securely by Chapa (telebirr, CBE Birr, cards, bank transfer).
        </p>
      </div>
    </AuthLayout>
  );
}
