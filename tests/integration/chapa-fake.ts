import { chapaHttp } from "#/server/chapa";

type Tx = {
  tx_ref: string;
  amount: string;
  currency: string;
  status: "success" | "failed" | "pending";
};

/** In-memory stand-in for the Chapa API used by integration tests. */
export function installFakeChapa() {
  const txs = new Map<string, Tx>();
  const requests: { url: string; body: Record<string, unknown> | null; auth: string | null }[] = [];
  const cancelled: string[] = [];
  let failInit: { status: number; message: string } | null = null;
  let offline = false;
  let afterVerify: (() => Promise<unknown>) | null = null;

  chapaHttp.fetch = async (input, init) => {
    if (offline) throw new TypeError("fetch failed");
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const headers = new Headers(init?.headers);
    const body =
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    requests.push({ url, body, auth: headers.get("authorization") });
    const json = (status: number, data: unknown) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    if (!headers.get("authorization")?.startsWith("Bearer CHASECK"))
      return json(401, { message: "Authorization required", status: "failed", data: null });

    if (url.endsWith("/transaction/initialize")) {
      if (failInit)
        return json(failInit.status, { message: failInit.message, status: "failed", data: null });
      const tx_ref = String(body?.tx_ref);
      txs.set(tx_ref, {
        tx_ref,
        amount: String(body?.amount),
        currency: String(body?.currency),
        status: "pending",
      });
      return json(200, {
        message: "Hosted Link",
        status: "success",
        data: { checkout_url: `https://checkout.chapa.co/checkout/payment/${tx_ref}` },
      });
    }
    const m = url.match(/\/transaction\/verify\/(.+)$/);
    if (m) {
      const found = txs.get(decodeURIComponent(m[1]));
      const tx = found && { ...found }; // the answer as it was when asked
      const then = afterVerify;
      afterVerify = null;
      await then?.();
      if (!tx || tx.status === "pending")
        return json(404, { message: "Payment not paid yet", status: "failed", data: null });
      return json(200, {
        message: "Payment details",
        status: "success",
        data: {
          tx_ref: tx.tx_ref,
          amount: Number(tx.amount),
          currency: tx.currency,
          status: tx.status,
          reference: `ref-${tx.tx_ref.slice(-6)}`,
          method: "telebirr",
        },
      });
    }
    const c = url.match(/\/transaction\/cancel\/(.+)$/);
    if (c && init?.method === "PUT") {
      cancelled.push(decodeURIComponent(c[1]));
      return json(200, { message: "Transaction cancelled", status: "success", data: null });
    }
    return json(404, { message: "Not found", status: "failed", data: null });
  };

  return {
    txs,
    requests,
    /** tx_refs whose checkout link was expired. */
    cancelled,
    pay: (txRef: string, status: Tx["status"] = "success", amount?: string) => {
      const tx = txs.get(txRef);
      if (!tx) throw new Error(`unknown tx ${txRef}`);
      tx.status = status;
      if (amount) tx.amount = amount;
    },
    failNextInit: (status: number, message: string) => {
      failInit = { status, message };
    },
    setOffline: (v: boolean) => {
      offline = v;
    },
    /** Run something between Chapa's next verify answer and the app receiving it. */
    onNextVerify: (fn: () => Promise<unknown>) => {
      afterVerify = fn;
    },
    reset: () => {
      failInit = null;
      offline = false;
      afterVerify = null;
    },
  };
}
