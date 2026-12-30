import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

const lineSchema = z.discriminatedUnion("kind", [
  z.object({
    key: z.string(),
    kind: z.literal("product"),
    productId: z.number(),
    /** kept so a line stays readable once its product is sold out */
    name: z.string(),
    /** as typed: may be empty while the cashier changes it */
    qty: z.string(),
  }),
  z.object({
    key: z.string(),
    kind: z.literal("general"),
    description: z.string(),
    amount: z.number(),
  }),
]);
export type CartLine = z.infer<typeof lineSchema>;

const savedSchema = z.object({
  lines: z.array(lineSchema),
  attempt: z.object({ of: z.string(), key: z.string() }).nullable(),
});

// not crypto.randomUUID(): that needs https, and shops may open the app by LAN address
const newKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");

/**
 * The till's cart, kept in this tab per user so that the idle sign-out or a
 * reload doesn't lose it.
 */
export function useCart(userId: string) {
  const storageKey = `biztrack.cart.${userId}`;
  const [lines, setLines] = useState<CartLine[]>([]);
  const [ready, setReady] = useState(false);
  const attempt = useRef<{ of: string; key: string } | null>(null);

  const save = useCallback(
    (current: CartLine[]) => {
      try {
        if (current.length === 0) sessionStorage.removeItem(storageKey);
        else
          sessionStorage.setItem(
            storageKey,
            JSON.stringify({ lines: current, attempt: attempt.current }),
          );
      } catch {
        // storage blocked or full: the cart just isn't kept
      }
    },
    [storageKey],
  );

  useEffect(() => {
    try {
      const saved = savedSchema.safeParse(JSON.parse(sessionStorage.getItem(storageKey) ?? "null"));
      if (saved.success) {
        attempt.current = saved.data.attempt;
        setLines(saved.data.lines);
      }
    } catch {
      // unreadable: start empty
    }
    setReady(true);
  }, [storageKey]);

  useEffect(() => {
    if (ready) save(lines);
  }, [ready, lines, save]);

  return {
    lines,
    setLines,
    /** Same key while the same checkout is retried, a new one once anything changes. */
    keyFor: (checkout: unknown) => {
      const of = JSON.stringify(checkout);
      if (attempt.current?.of !== of) attempt.current = { of, key: newKey() };
      save(lines);
      return attempt.current.key;
    },
    clear: () => {
      attempt.current = null;
      setLines([]);
    },
  };
}
