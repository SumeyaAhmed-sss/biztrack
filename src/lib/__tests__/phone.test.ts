import { expect, it } from "vite-plus/test";

import { cartSaleSchema, phoneSchema } from "#/server/transactions.schemas";

const sale = (customerPhone: string) =>
  cartSaleSchema.safeParse({
    items: [{ productId: 1, quantity: 1 }],
    paymentMethod: "chapa",
    customerPhone,
  });

it.each([
  "0951536668",
  " 0951 536-668 ",
  "(0951) 536.668",
  "\u202a0951536668\u202c", // copied from contacts
  "0951536668\u200b",
  "0951\u2011536\u2011668",
])("accepts %j", (v) => {
  expect(phoneSchema.parse(v)).toBe("0951536668");
  expect(sale(v).data?.customerPhone).toBe("0951536668");
});

it.each(["", "095153666", "09515366688", "0851536668", "09515a36668"])("rejects %j", (v) => {
  expect(phoneSchema.safeParse(v).success).toBe(false);
  expect(sale(v).success).toBe(false);
});
