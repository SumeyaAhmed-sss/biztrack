import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vite-plus/test";

import { todayISO } from "#/domain/dates";
import { AppError } from "#/server/app-error";
import { buildReceiptBundle } from "#/server/pdf/receipt-bundle";
import { MAX_BUNDLE, listReceipts, receiptsForBundle } from "#/server/services/receipts";
import * as tx from "#/server/services/transactions";
import { saveReceipt } from "#/server/storage";

import { makeBusiness } from "./fixtures";

/** Minimal valid 1×1 PNG. */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);

async function twoPagePdf() {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.addPage();
  return doc.save();
}

const today = todayISO();

async function expenseWith(
  b: Awaited<ReturnType<typeof makeBusiness>>,
  bytes: Uint8Array,
  categoryId: number,
  date = today,
) {
  const receipt = await saveReceipt(b.businessId, new Blob([new Uint8Array(bytes)]));
  return tx.createExpense(
    b.owner,
    { amount: 12_500, date, categoryId, description: "Fuel — station 3", paymentMethod: "cash" },
    receipt,
  );
}

describe("receipts gallery", () => {
  it("lists only expenses with receipts, filterable by category and date", async () => {
    const b = await makeBusiness();
    const png = await expenseWith(b, PNG, b.categoryId.transport);
    await expenseWith(b, await twoPagePdf(), b.categoryId.rent, "2026-01-15");
    await tx.createExpense(
      b.owner,
      {
        amount: 1,
        date: today,
        categoryId: b.categoryId.rent,
        description: null,
        paymentMethod: "cash",
      },
      null,
    );

    expect((await listReceipts(b.owner, {})).count).toBe(2);
    const transport = await listReceipts(b.owner, { categoryId: b.categoryId.transport });
    expect(transport.items).toEqual([
      expect.objectContaining({ id: png, mime: "image/png", category: "Transport" }),
    ]);
    expect(
      (await listReceipts(b.owner, { from: "2026-01-01", to: "2026-01-31" })).items,
    ).toHaveLength(1);
  });

  it("merges images and PDFs into one PDF in date order", async () => {
    const b = await makeBusiness();
    const a = await expenseWith(b, PNG, b.categoryId.transport);
    const c = await expenseWith(b, await twoPagePdf(), b.categoryId.rent, "2026-01-15");
    const items = await receiptsForBundle(b.owner, [a, c, a]);
    expect(items.map((i) => i.id)).toEqual([c, a]); // oldest first, de-duplicated
    const bytes = await buildReceiptBundle(items, { businessName: "Test", currency: "ETB" });
    const merged = await PDFDocument.load(bytes);
    expect(merged.getPageCount()).toBe(3); // 2 PDF pages + 1 image page
  });

  it("refuses other businesses' receipts, cashiers and oversize bundles", async () => {
    const a = await makeBusiness("A");
    const b = await makeBusiness("B");
    const id = await expenseWith(a, PNG, a.categoryId.rent);
    const status = async (p: Promise<unknown>) =>
      ((await p.catch((e: unknown) => e)) as AppError).status;
    expect(await status(receiptsForBundle(b.owner, [id]))).toBe(404);
    expect(await status(receiptsForBundle(a.cashier, [id]))).toBe(403);
    expect(await status(listReceipts(a.cashier, {}))).toBe(403);
    expect(await status(receiptsForBundle(a.owner, []))).toBe(400);
    const many = Array.from({ length: MAX_BUNDLE + 1 }, (_, i) => i + 1);
    expect(await status(receiptsForBundle(a.owner, many))).toBe(400);
  });
});
