import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import {
  CheckCircle2Icon,
  MinusIcon,
  PlusIcon,
  SmartphoneIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { PageHeader } from "#/components/app-shell";
import { SellPending } from "#/components/loading";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { FormError } from "#/components/form-fields";
import { ProductPicker } from "#/components/product-picker";
import { SalesTable } from "#/components/sales/sales-table";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import { Label } from "#/components/ui/label";
import { todayISO } from "#/domain/dates";
import { toCents } from "#/domain/money";
import { useMoney } from "#/hooks/use-money";
import { type CartLine, useCart } from "#/lib/cart";
import { MONEY_KEYS, salesPageQuery } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import { cn } from "cn";
import { createSaleFn, type getCashierPageFn } from "#/server/sales.functions";
import {
  ONLINE_SALE_METHODS,
  PAYMENT_METHOD_LABELS,
  SALE_PAYMENT_METHODS,
  type SalePaymentMethod,
  phoneSchema,
} from "#/server/transactions.schemas";

export const Route = createFileRoute("/_app/sales")({
  loader: ({ context }) => context.queryClient.ensureQueryData(salesPageQuery()),
  head: () => ({ meta: [{ title: "Sell · BizTrack" }] }),
  pendingComponent: SellPending,
  component: SalesPage,
});

type PageData = Awaited<ReturnType<typeof getCashierPageFn>>;
type Product = PageData["products"][number];

/** "1,250.50" → cents, or null if it isn't an amount. */
function parseAmount(input: string): number | null {
  const raw = input.replaceAll(",", "").trim();
  return /^\d+(\.\d{1,2})?$/.test(raw) ? toCents(raw) : null;
}

/** A cart line priced with today's product data, and what's wrong with it. */
function priceLine(line: CartLine, products: Product[]) {
  if (line.kind === "general")
    return { line, qty: 1, price: line.amount, total: line.amount, stock: 1, problem: null };
  const p = products.find((x) => x.id === line.productId);
  const qty = /^\d+$/.test(line.qty) ? Number(line.qty) : 0;
  const stock = p?.quantity ?? 0;
  const price = p?.sellingPrice ?? 0;
  const problem =
    stock === 0
      ? "Sold out. Remove it to continue."
      : qty === 0
        ? "Enter a quantity."
        : qty > stock
          ? `Only ${stock} left.`
          : null;
  return { line, qty, price, total: price * qty, stock, problem };
}

function SalesPage() {
  const { session } = Route.useRouteContext();
  const isOwner = session.user.role === "owner";
  const money = useMoney();
  const { data } = useSuspenseQuery(salesPageQuery());
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all(MONEY_KEYS.map((queryKey) => qc.invalidateQueries({ queryKey })));

  const cart = useCart(session.user.id);
  const { setLines } = cart;
  const [method, setMethod] = useState<SalePaymentMethod>("cash");
  const [phone, setPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [cash, setCash] = useState("");
  const [general, setGeneral] = useState({ description: "", amount: "" });
  const [expired, setExpired] = useState<Product | null>(null);

  const online = ONLINE_SALE_METHODS.includes(method);
  const lines = cart.lines.map((l) => priceLine(l, data.products));
  const total = lines.reduce((s, l) => s + l.total, 0);
  const blocked = lines.length === 0 || lines.some((l) => l.problem);
  const received = parseAmount(cash);
  const underpaid = !online && received !== null && received < total;

  const lineFor = (productId: number) =>
    lines.find((l) => l.line.kind === "product" && l.line.productId === productId);

  const setQty = (key: string, qty: string) =>
    setLines((ls) => ls.map((l) => (l.key === key && l.kind === "product" ? { ...l, qty } : l)));
  const removeLine = (key: string) => setLines((ls) => ls.filter((l) => l.key !== key));

  const addProduct = (p: Product) => {
    const inCart = lineFor(p.id);
    if (inCart && inCart.qty >= p.quantity) return toast.error(`No more ${p.name} in stock.`);
    if (inCart) return setQty(inCart.line.key, String(inCart.qty + 1));
    setLines((ls) => [
      ...ls,
      { key: `p${p.id}`, kind: "product", productId: p.id, name: p.name, qty: "1" },
    ]);
  };

  const pickProduct = (id: number) => {
    const p = data.products.find((x) => x.id === id);
    if (!p) return;
    // asked once: another one of the same product needs no second warning
    if (p.expired && !lineFor(p.id)) setExpired(p);
    else addProduct(p);
  };

  const addGeneral = () => {
    const amount = parseAmount(general.amount);
    if (!general.description.trim()) return toast.error("Describe the item.");
    if (!amount) return toast.error("Enter a valid amount, e.g. 150 or 150.50");
    setLines((ls) => [
      ...ls,
      {
        key: `g${Date.now()}`,
        kind: "general",
        description: general.description.trim(),
        amount,
      },
    ]);
    setGeneral({ description: "", amount: "" });
  };

  const checkout = useMutation({
    mutationFn: () => {
      const sale = {
        paymentMethod: method,
        customerPhone: online ? phone : undefined,
        items: lines.map(({ line, qty }) =>
          line.kind === "product"
            ? { productId: line.productId, quantity: qty }
            : { description: line.description, amount: (line.amount / 100).toFixed(2) },
        ),
      };
      return createSaleFn({ data: { ...sale, clientKey: cart.keyFor(sale) } });
    },
    onSuccess: async (r) => {
      if (r.status === "paid")
        toast.success("Sale recorded", { icon: <CheckCircle2Icon className="size-4" /> });
      else if (r.smsSent)
        toast.success(
          r.simulated
            ? "Payment link created (SMS not set up — logged on the server only)"
            : "Payment SMS sent — waiting for the customer to pay",
        );
      else if (r.smsError) toast.warning(`Sale saved as unpaid, but the SMS failed: ${r.smsError}`);
      else toast.success("Sale saved as unpaid. Check its status in the list.");
      cart.clear();
      setPhone("");
      setCash("");
      setMethod("cash");
      await refresh();
    },
    // e.g. someone else sold the last one: show the stock as it is now
    onError: () => void refresh(),
  });

  const submit = () => {
    const check = online ? phoneSchema.safeParse(phone) : null;
    if (check?.error) return setPhoneError(check.error.issues[0].message);
    checkout.mutate();
  };

  return (
    <>
      <PageHeader
        title="Sell"
        description={format(parseISO(todayISO()), "EEEE d MMMM")}
        actions={
          isOwner && (
            <Button asChild variant="outline">
              <Link to="/sales/history">Sales history</Link>
            </Button>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,28rem)_1fr]">
        <div className="flex flex-col gap-6">
          <Card className="overflow-visible">
            <CardHeader>
              <CardTitle>New sale</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <FormError message={checkout.error ? errorMessage(checkout.error) : null} />

              {data.products.length > 0 && (
                <ProductPicker
                  onPick={pickProduct}
                  products={data.products.map((p) => ({
                    id: p.id,
                    name: p.name,
                    expired: p.expired,
                    hint: `${money(p.sellingPrice)} · ${p.quantity - (lineFor(p.id)?.qty ?? 0)} left`,
                  }))}
                />
              )}

              <details className="rounded-md border px-3 py-2 text-sm">
                <summary className="cursor-pointer text-muted-foreground">
                  Add an item without stock
                </summary>
                <div className="mt-3 flex gap-2">
                  <Input
                    placeholder="Description"
                    aria-label="Description"
                    value={general.description}
                    onChange={(e) => setGeneral((g) => ({ ...g, description: e.target.value }))}
                  />
                  <Input
                    placeholder="0.00"
                    aria-label="Amount"
                    inputMode="decimal"
                    value={general.amount}
                    onChange={(e) => setGeneral((g) => ({ ...g, amount: e.target.value }))}
                    className="w-28"
                  />
                  <Button type="button" variant="outline" size="lg" onClick={addGeneral}>
                    Add
                  </Button>
                </div>
              </details>

              {lines.length === 0 ? (
                <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">
                  The cart is empty.
                </p>
              ) : (
                <ul className="flex flex-col divide-y rounded-md border">
                  {lines.map(({ line, qty, price, total: lineTotal, stock, problem }) => (
                    <li key={line.key} className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">
                            {line.kind === "product" ? line.name : line.description}
                          </p>
                          {line.kind === "product" && stock > 0 && (
                            <p className="text-xs text-muted-foreground">{money(price)} each</p>
                          )}
                        </div>
                        {line.kind === "product" && (
                          <div className="flex items-center gap-1">
                            <Button
                              size="icon"
                              variant="outline"
                              className="size-8"
                              aria-label={`One less ${line.name}`}
                              disabled={qty <= 1}
                              onClick={() => setQty(line.key, String(qty - 1))}
                            >
                              <MinusIcon />
                            </Button>
                            <Input
                              className="h-8 w-14 text-center tabular-nums"
                              inputMode="numeric"
                              aria-label={`Quantity of ${line.name}`}
                              aria-invalid={Boolean(problem)}
                              value={line.qty}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) =>
                                setQty(line.key, e.target.value.replaceAll(/\D/g, "").slice(0, 6))
                              }
                            />
                            <Button
                              size="icon"
                              variant="outline"
                              className="size-8"
                              aria-label={`One more ${line.name}`}
                              disabled={qty >= stock}
                              onClick={() => setQty(line.key, String(qty + 1))}
                            >
                              <PlusIcon />
                            </Button>
                          </div>
                        )}
                        <span className="figure w-24 text-right font-medium">
                          {money(lineTotal)}
                        </span>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8"
                          aria-label={`Remove ${line.kind === "product" ? line.name : line.description}`}
                          onClick={() => removeLine(line.key)}
                        >
                          <Trash2Icon />
                        </Button>
                      </div>
                      {problem && <p className="mt-1 text-xs text-destructive">{problem}</p>}
                    </li>
                  ))}
                  <li className="flex items-baseline justify-between px-3 py-3">
                    <span className="text-muted-foreground">Total</span>
                    <strong className="figure text-xl font-semibold">{money(total)}</strong>
                  </li>
                </ul>
              )}

              <div className="grid gap-1.5">
                <Label>Payment method</Label>
                <div
                  className="grid grid-cols-2 gap-2"
                  role="radiogroup"
                  aria-label="Payment method"
                >
                  {SALE_PAYMENT_METHODS.map((m) => (
                    <Button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={method === m}
                      variant={method === m ? "default" : "outline"}
                      className="h-11"
                      onClick={() => setMethod(m)}
                    >
                      {PAYMENT_METHOD_LABELS[m]}
                    </Button>
                  ))}
                </div>
              </div>

              {online ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="sale-phone">Customer phone</Label>
                  <Input
                    id="sale-phone"
                    type="tel"
                    inputMode="tel"
                    placeholder="09… or 07…"
                    className="h-11"
                    value={phone}
                    aria-invalid={Boolean(phoneError)}
                    aria-describedby={phoneError ? "sale-phone-error" : undefined}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      setPhoneError(null);
                    }}
                  />
                  {phoneError && (
                    <p id="sale-phone-error" role="alert" className="text-sm text-destructive">
                      {phoneError}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    We text the customer a link to pay with telebirr, CBE Birr, card and more. The
                    sale shows as Unpaid until they pay.
                  </p>
                </div>
              ) : (
                <div className="grid gap-1.5">
                  <Label htmlFor="sale-cash">Cash received (optional)</Label>
                  <div className="flex items-center gap-3">
                    <Input
                      id="sale-cash"
                      inputMode="decimal"
                      placeholder="0.00"
                      className="h-11 w-36"
                      value={cash}
                      onChange={(e) => setCash(e.target.value)}
                    />
                    {received !== null && total > 0 && (
                      <p className="text-sm text-muted-foreground" aria-live="polite">
                        {received >= total ? "Change " : "Still to pay "}
                        <strong
                          className={cn(
                            "figure text-lg font-semibold text-foreground",
                            received < total && "text-destructive",
                          )}
                        >
                          {money(Math.abs(received - total))}
                        </strong>
                      </p>
                    )}
                  </div>
                </div>
              )}

              <Button
                size="lg"
                className="h-12 text-base"
                disabled={checkout.isPending || blocked || underpaid || (online && !phone.trim())}
                onClick={submit}
              >
                {checkout.isPending ? (
                  "Saving…"
                ) : online ? (
                  <>
                    <SmartphoneIcon /> Send payment SMS · {money(total)}
                  </>
                ) : (
                  `Record sale · ${money(total)}`
                )}
              </Button>
            </CardContent>
          </Card>

          {data.lowStock.length > 0 && (
            <Card className="gap-3">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <TriangleAlertIcon className="size-4 text-warning" /> Running low
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="flex flex-col gap-1 text-sm">
                  {data.lowStock.map((p) => (
                    <li key={p.id} className="flex justify-between gap-2">
                      <span>{p.name}</span>
                      <Badge variant={p.quantity === 0 ? "danger" : "warning"}>
                        {p.quantity === 0 ? "Out of stock" : `${p.quantity} left`}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>

        <Card className="gap-0 self-start py-0">
          <CardHeader className="flex flex-row flex-wrap items-baseline justify-between gap-2 border-b py-4">
            <CardTitle>Today's sales</CardTitle>
            <span className="flex gap-4 text-sm text-muted-foreground">
              {data.pendingTotal > 0 && (
                <span>
                  Unpaid{" "}
                  <strong className="figure font-semibold text-warning">
                    {money(data.pendingTotal)}
                  </strong>
                </span>
              )}
              <span>
                Paid{" "}
                <strong className="figure text-base font-semibold text-foreground">
                  {money(data.total)}
                </strong>
              </span>
            </span>
          </CardHeader>
          <CardContent className="p-0">
            {data.sales.length === 0 ? (
              <p className="p-6 text-center text-muted-foreground">No sales recorded today yet.</p>
            ) : (
              <SalesTable sales={data.sales} canVoid={isOwner} onChanged={refresh} />
            )}
          </CardContent>
        </Card>
      </div>

      <ConfirmDialog
        open={expired != null}
        onOpenChange={(o) => !o && setExpired(null)}
        title={`${expired?.name} has expired`}
        description={
          expired?.expiryDate &&
          `It expired on ${format(parseISO(expired.expiryDate), "d MMM yyyy")}. Selling expired goods can harm your customer.`
        }
        confirmLabel="Add anyway"
        onConfirm={() => {
          if (expired) addProduct(expired);
          setExpired(null);
        }}
      />
    </>
  );
}
