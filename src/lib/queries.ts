import { queryOptions } from "@tanstack/react-query";

import type { CategoryType } from "#/db/schema/transactions";
import { listCategoriesFn } from "#/server/categories.functions";
import { listNotificationsFn, listRecurringFn } from "#/server/notifications.functions";
import { getSetupFn, listEquityFn } from "#/server/dashboard.functions";
import { getCustomerFn, listCustomersFn } from "#/server/credit.functions";
import {
  listProductsFn,
  listStagnantFn,
  productHistoryFn,
  productPurchasesFn,
} from "#/server/inventory.functions";
import { getSupplierFn, listSuppliersFn } from "#/server/supplier.functions";
import { getCashierPageFn, listSalesHistoryFn } from "#/server/sales.functions";
import { listExpensesFn, listRevenuesFn } from "#/server/transactions.functions";
import type { ListFilters, SalesFilters } from "#/server/transactions.schemas";

export const categoriesQuery = (type?: CategoryType) =>
  queryOptions({
    queryKey: ["categories", type ?? "all"],
    queryFn: () => listCategoriesFn({ data: { type } }),
  });

export const expensesQuery = (filters: ListFilters) =>
  queryOptions({
    queryKey: ["expenses", filters],
    queryFn: () => listExpensesFn({ data: filters }),
  });

export const revenuesQuery = (filters: ListFilters) =>
  queryOptions({
    queryKey: ["revenues", filters],
    queryFn: () => listRevenuesFn({ data: filters }),
  });

export const salesPageQuery = () =>
  queryOptions({
    queryKey: ["sales", "today"],
    queryFn: () => getCashierPageFn(),
    // Unpaid telebirr / e-birr sales settle via Chapa: poll until they do.
    refetchInterval: (q) =>
      q.state.data?.sales.some((s) => s.status === "pending") ? 5_000 : false,
  });

export const salesHistoryQuery = (filters: SalesFilters) =>
  queryOptions({
    queryKey: ["sales", "history", filters],
    queryFn: () => listSalesHistoryFn({ data: filters }),
  });

export const productsQuery = (q?: string) =>
  queryOptions({
    queryKey: ["products", q ?? ""],
    queryFn: () => listProductsFn({ data: { q } }),
  });

export const stagnantQuery = () =>
  queryOptions({ queryKey: ["stagnant"], queryFn: () => listStagnantFn() });

export const productHistoryQuery = (id: number) =>
  queryOptions({
    queryKey: ["products", "history", id],
    queryFn: () => productHistoryFn({ data: { id } }),
  });

export const productPurchasesQuery = (id: number) =>
  queryOptions({
    queryKey: ["products", "purchases", id],
    queryFn: () => productPurchasesFn({ data: { id } }),
  });

export const customersQuery = (q?: string) =>
  queryOptions({
    queryKey: ["customers", q ?? ""],
    queryFn: () => listCustomersFn({ data: { q } }),
  });

export const customerQuery = (id: number) =>
  queryOptions({
    queryKey: ["customers", "detail", id],
    queryFn: () => getCustomerFn({ data: { id } }),
  });

export const suppliersQuery = () =>
  queryOptions({ queryKey: ["suppliers"], queryFn: () => listSuppliersFn() });

export const supplierQuery = (id: number) =>
  queryOptions({
    queryKey: ["suppliers", "detail", id],
    queryFn: () => getSupplierFn({ data: { id } }),
  });

export const notificationsQuery = () =>
  queryOptions({
    queryKey: ["notifications"],
    queryFn: () => listNotificationsFn(),
    refetchInterval: 60_000,
  });

export const recurringQuery = () =>
  queryOptions({ queryKey: ["recurring"], queryFn: () => listRecurringFn() });

export const setupQuery = () =>
  // under "dashboard": refreshed whenever a sale or product changes
  queryOptions({ queryKey: ["dashboard", "setup"], queryFn: () => getSetupFn() });

export const equityQuery = () =>
  queryOptions({ queryKey: ["equity"], queryFn: () => listEquityFn() });

/** Query keys touched by credit sales / payments / loan deletion. */
export const CREDIT_KEYS = [
  ["customers"],
  ["loans"],
  ["products"],
  ["stagnant"],
  ["dashboard"],
  ["revenues"],
  ["sales"],
  ["notifications"],
  ["payments"], // paying a loan closes its links
];

/** Query keys touched by stock changes (stock-in may also add an expense). */
export const STOCK_KEYS = [
  ["equity"], // opening stock
  ["suppliers"],
  ["products"],
  ["stagnant"],
  ["dashboard"],
  ["sales"],
  ["expenses"],
  ["notifications"],
];

/** Query keys touched by supplier purchases and payments (same data as stock-in). */
export const SUPPLIER_KEYS = STOCK_KEYS;

/** Query keys touched by any money movement (used to refresh lists/dashboard). */
export const MONEY_KEYS = [
  ["expenses"],
  ["revenues"],
  ["sales"],
  ["dashboard"],
  ["categories"],
  ["products"],
  ["stagnant"],
  ["notifications"],
];
