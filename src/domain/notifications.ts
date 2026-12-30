import type { AlertType } from "#/db/schema";

/** Alert types that are raised today ("payment" is reserved in the database but unused). */
export type NotificationType = Exclude<AlertType, "payment">;

type NotificationInfo = { group: string; label: string; description: string };

/**
 * Every notification an owner can turn on or off. The settings page, the input
 * validation and the activity log all read this list, so a new type only needs
 * an entry here plus the check that raises it (services/alerts.ts).
 */
export const NOTIFICATIONS: Record<NotificationType, NotificationInfo> = {
  low_stock: {
    group: "Stock",
    label: "Low or out of stock",
    description: "A product reaches its low-stock level or runs out.",
  },
  expiry: {
    group: "Stock",
    label: "Expiring products",
    description: "Stock expires within 7 days or has already expired.",
  },
  stagnant_stock: {
    group: "Stock",
    label: "Slow-moving stock",
    description: "A product hasn't sold for a long time.",
  },
  credit_due: {
    group: "Customers",
    label: "Customer payment due soon",
    description: "A customer's credit is close to its due date.",
  },
  credit_overdue: {
    group: "Customers",
    label: "Customer payment overdue",
    description: "A customer hasn't paid by the due date.",
  },
  unpaid_sale: {
    group: "Customers",
    label: "Unpaid online sales",
    description: "A sale has waited more than 24 hours for payment.",
  },
  supplier_due: {
    group: "Suppliers and bills",
    label: "Supplier payment due soon",
    description: "Money you owe a supplier is close to its due date.",
  },
  supplier_overdue: {
    group: "Suppliers and bills",
    label: "Supplier payment overdue",
    description: "You haven't paid a supplier by the due date.",
  },
  recurring_expense: {
    group: "Suppliers and bills",
    label: "Recurring bills",
    description: "A bill such as rent is due soon or overdue.",
  },
};

export const NOTIFICATION_TYPES = Object.keys(NOTIFICATIONS) as NotificationType[];

/** The types under their headings, in the order listed above. */
export const NOTIFICATION_GROUPS = [
  ...new Set(NOTIFICATION_TYPES.map((t) => NOTIFICATIONS[t].group)),
].map((name) => ({
  name,
  types: NOTIFICATION_TYPES.filter((t) => NOTIFICATIONS[t].group === name),
}));
