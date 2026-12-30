import { NOTIFICATIONS, type NotificationType } from "#/domain/notifications";
import { PAYMENT_METHOD_LABELS } from "#/server/transactions.schemas";

export type ActivityDetails = Record<string, unknown> | null;

const ACTION_LABELS: Record<string, string> = {
  "alert.stagnant_dismissed": "Hid a slow-moving stock alert",
  "auth.login": "Signed in",
  "auth.logout": "Signed out",
  "auth.register": "Registered the business",
  "category.created": "Added a category",
  "category.deleted": "Deleted a category",
  "category.renamed": "Renamed a category",
  "credit.loan_deleted": "Deleted a loan",
  "credit.payment_recorded": "Recorded a loan payment",
  "credit.payment_undone": "Undid a loan payment",
  "credit.sale_created": "Recorded a credit sale",
  "customer.archived": "Archived a customer",
  "customer.created": "Added a customer",
  "customer.deleted": "Deleted a customer",
  "customer.updated": "Edited a customer",
  "equity.contribution": "Added capital",
  "equity.deleted": "Deleted a capital or withdrawal entry",
  "equity.drawing": "Recorded a withdrawal",
  "expense.created": "Added an expense",
  "expense.deleted": "Deleted an expense",
  "expense.updated": "Edited an expense",
  "payment.link_cancelled": "Cancelled a payment link",
  "payment.link_created": "Created a payment link",
  "payment.link_emailed": "Emailed a payment link",
  "payment.marked_refunded": "Marked an online payment as refunded",
  "product.created": "Added a product",
  "product.deleted": "Deleted a product",
  "product.updated": "Edited a product",
  "receipts.bundle_downloaded": "Downloaded receipts",
  "recurring.created": "Added a recurring bill",
  "recurring.deleted": "Deleted a recurring bill",
  "recurring.paused": "Paused a recurring bill",
  "recurring.recorded": "Recorded a recurring bill",
  "recurring.resumed": "Resumed a recurring bill",
  "recurring.skipped": "Skipped a recurring bill",
  "recurring.updated": "Edited a recurring bill",
  "report.exported": "Downloaded a report",
  "revenue.created": "Added revenue",
  "revenue.deleted": "Deleted a revenue entry",
  "revenue.updated": "Edited a revenue entry",
  "sale.cancelled": "Cancelled an unpaid sale",
  "sale.recorded": "Recorded a sale",
  "sale.sms_resent": "Resent a payment SMS",
  "sale.switched_to_cash": "Switched a sale to cash",
  "sale.voided": "Voided a sale",
  "settings.business_updated": "Updated business settings",
  "settings.email_alerts": "Changed email alerts",
  "settings.notification_type": "Changed a notification type",
  "settings.profile_updated": "Updated their profile",
  "stock.in": "Received stock",
  "stock.out": "Removed stock",
  "supplier.archived": "Archived a supplier",
  "supplier.created": "Added a supplier",
  "supplier.deleted": "Deleted a supplier",
  "supplier.payment_recorded": "Paid a supplier",
  "supplier.purchase_cancelled": "Cancelled a purchase",
  "supplier.updated": "Edited a supplier",
  "team.cashier_created": "Created a cashier",
  "team.cashier_deleted": "Deleted a cashier",
  "team.cashier_disabled": "Disabled a cashier",
  "team.cashier_enabled": "Enabled a cashier",
  "team.cashier_password_reset": "Reset a cashier's password",
};

/** "sale.recorded" → "Recorded a sale"; unknown codes are at least readable. */
export const activityLabel = (action: string) =>
  ACTION_LABELS[action] ?? action.replaceAll(/[._]/g, " ");

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
const number = (v: unknown) => (typeof v === "number" ? v : null);

/** The recorded details that mean something to a shop owner, on one line. */
export function activityDetails(
  action: string,
  d: ActivityDetails,
  money: (cents: number) => string,
): string {
  if (!d) return "";
  const amount = number(d.amount);
  const remaining = number(d.remaining);
  const quantity = number(d.quantity);
  const items = number(d.items);
  const count = number(d.count);
  const method = text(d.method);
  return [
    action.startsWith("sale.") && number(d.id) !== null ? `Sale #${number(d.id)}` : null,
    text(d.from) && text(d.to) ? `${text(d.from)} → ${text(d.to)}` : null,
    text(d.name),
    text(d.email),
    text(d.type) && action === "report.exported" ? `${text(d.type)} report` : null,
    items !== null ? `${items} item${items === 1 ? "" : "s"}` : null,
    count !== null ? `${count} receipt${count === 1 ? "" : "s"}` : null,
    quantity !== null ? `Quantity ${quantity}` : null,
    amount !== null ? money(amount) : null,
    method ? (PAYMENT_METHOD_LABELS[method] ?? method) : null,
    remaining !== null ? `${money(remaining)} still owed` : null,
    d.returnStock === true ? "Goods returned to stock" : null,
    d.returnStock === false ? "Goods not returned" : null,
    action === "settings.notification_type"
      ? (NOTIFICATIONS[d.type as NotificationType]?.label ?? null)
      : null,
    action === "settings.email_alerts" || action === "settings.notification_type"
      ? d.enabled
        ? "Turned on"
        : "Turned off"
      : null,
    // stock.out stores a code, the others the owner's own words
    action === "stock.out"
      ? d.reason === "return"
        ? "Returned to supplier"
        : "Damaged, expired or lost"
      : text(d.reason),
  ]
    .filter(Boolean)
    .join(" · ");
}
