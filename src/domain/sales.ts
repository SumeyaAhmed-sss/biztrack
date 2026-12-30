/**
 * pending   — unpaid online payment, goods are held
 * paid      — money received, revenue recorded
 * cancelled — never paid, goods back in stock
 * refunded  — paid, then voided by the owner: its revenue was removed
 */
export const SALE_STATUSES = ["paid", "pending", "cancelled", "refunded"] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];
