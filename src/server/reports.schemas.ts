/** Report types and titles (safe to import from client code). */
export const REPORT_TYPES = ["pnl", "expenses", "revenue", "products"] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const REPORT_TITLES: Record<ReportType, string> = {
  pnl: "Profit & Loss",
  expenses: "Expense breakdown",
  revenue: "Revenue by source",
  products: "Product performance",
};
