import { textbeeHttp } from "#/server/textbee";

/** In-memory stand-in for the textbee.dev API used by integration tests. */
export function installFakeTextbee() {
  const sent: { to: string[]; message: string; deviceId?: string; apiKey: string | null }[] = [];
  let failNext: { status: number; error: string } | null = null;

  textbeeHttp.fetch = async (_input, init) => {
    const headers = new Headers(init?.headers);
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as {
      recipients: string[];
      message: string;
      deviceId?: string;
    };
    const json = (status: number, data: unknown) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (failNext) {
      const f = failNext;
      failNext = null;
      return json(f.status, { success: false, error: f.error });
    }
    sent.push({
      to: body.recipients,
      message: body.message,
      deviceId: body.deviceId,
      apiKey: headers.get("x-api-key"),
    });
    return json(200, {
      data: {
        success: true,
        message: "SMS added to queue",
        smsBatchId: `b${sent.length}`,
        recipientCount: 1,
      },
    });
  };

  return {
    sent,
    failNext: (status: number, error: string) => {
      failNext = { status, error };
    },
    reset: () => {
      sent.length = 0;
      failNext = null;
    },
  };
}
