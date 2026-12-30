/** Vercel rejects request bodies over 4.5 MB, so receipts stay a little below that. */
export const MAX_RECEIPT_BYTES = 4 * 1024 * 1024;
