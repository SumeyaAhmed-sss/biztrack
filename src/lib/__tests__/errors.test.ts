import { expect, it, vi } from "vite-plus/test";

import { toAppError } from "#/server/errors";
import { cartSaleSchema } from "#/server/transactions.schemas";

it("tells the user what is wrong with their input", () => {
  const { error } = cartSaleSchema.safeParse({
    items: [{ productId: 1, quantity: 1 }],
    paymentMethod: "chapa",
    customerPhone: "123",
  });
  // how TanStack Start throws it
  const e = toAppError(new Error(JSON.stringify(error?.issues, undefined, 2)));
  expect(e).toMatchObject({
    message: "Enter a valid mobile number, e.g. 0911 223344",
    status: 400,
  });
});

it("still hides unexpected errors", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (const m of ["select * from users failed", "[db] lost", '[{"message":"secret"}]'])
    expect(toAppError(new Error(m)).message).toBe("Something went wrong. Please try again.");
  log.mockRestore();
});
