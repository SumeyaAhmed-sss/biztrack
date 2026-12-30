/** All amounts are integer cents (santim). */
export type Cents = number;

/** Parse a user-entered decimal string ("12.5", "1,200.75") into cents. */
export function toCents(input: string | number): Cents {
  const raw = typeof input === "number" ? input.toString() : input.replaceAll(",", "").trim();
  if (!/^-?\d+(\.\d{0,2})?$/.test(raw)) throw new Error(`Invalid amount: ${input}`);
  const [whole, frac = ""] = raw.replace("-", "").split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return raw.startsWith("-") ? -cents : cents;
}

export function fromCents(cents: Cents): number {
  return cents / 100;
}

export function formatMoney(cents: Cents, currency = "ETB", locale = "en-ET"): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(fromCents(cents));
}

export function isPositiveAmount(cents: Cents): boolean {
  return Number.isSafeInteger(cents) && cents > 0;
}
