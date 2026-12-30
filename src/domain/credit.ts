import { differenceInCalendarDays, parseISO } from "date-fns";

import type { Cents } from "./money.ts";

export type CreditStatus = "pending" | "partial" | "paid" | "overdue" | "deleted";

export const DUE_SOON_DAYS = 3;

export class CreditError extends Error {}

export type CreditState = {
  amount: Cents;
  remainingBalance: Cents;
  dueDate: string; // YYYY-MM-DD
  status: CreditStatus;
};

/** Status derived from balance and due date (ignores "deleted", which is terminal). */
export function deriveStatus(
  s: Pick<CreditState, "amount" | "remainingBalance" | "dueDate">,
  today = new Date(),
): Exclude<CreditStatus, "deleted"> {
  if (s.remainingBalance <= 0) return "paid";
  if (differenceInCalendarDays(today, parseISO(s.dueDate)) > 0) return "overdue";
  return s.remainingBalance < s.amount ? "partial" : "pending";
}

/** Apply a payment; throws on invalid amount, overpayment, or closed loan. */
export function applyPayment(state: CreditState, payment: Cents, today = new Date()): CreditState {
  if (state.status === "deleted") throw new CreditError("This loan has been deleted.");
  if (state.status === "paid") throw new CreditError("This loan is already fully paid.");
  if (!Number.isSafeInteger(payment) || payment <= 0)
    throw new CreditError("Payment must be a positive amount.");
  if (payment > state.remainingBalance)
    throw new CreditError("Payment cannot exceed the remaining balance.");
  const remainingBalance = state.remainingBalance - payment;
  return {
    ...state,
    remainingBalance,
    status: deriveStatus({ ...state, remainingBalance }, today),
  };
}

export function softDelete(state: CreditState, reason: string): CreditState & { reason: string } {
  const trimmed = reason.trim();
  if (trimmed.length < 3) throw new CreditError("A reason is required to delete a loan.");
  if (state.status === "deleted") throw new CreditError("This loan is already deleted.");
  if (state.remainingBalance <= 0)
    throw new CreditError("This loan is fully paid, so it can't be deleted.");
  return { ...state, status: "deleted", reason: trimmed };
}

export type DueFlag = "overdue" | "due_soon" | null;

/** Colour flag for the credit list: red overdue, yellow due within 3 days. */
export function dueFlag(
  s: Pick<CreditState, "remainingBalance" | "dueDate" | "status">,
  today = new Date(),
): DueFlag {
  if (s.status === "deleted" || s.status === "paid" || s.remainingBalance <= 0) return null;
  const daysLeft = differenceInCalendarDays(parseISO(s.dueDate), today);
  if (daysLeft < 0) return "overdue";
  if (daysLeft <= DUE_SOON_DAYS) return "due_soon";
  return null;
}

export type LoanSummary = {
  amount: Cents;
  remainingBalance: Cents;
  dueDate: string;
  status: CreditStatus;
  /** Date of the payment that settled the loan, if fully paid. */
  paidOn: string | null;
};

export type PaymentBehavior = {
  loans: number;
  totalBorrowed: Cents;
  totalPaid: Cents;
  outstanding: Cents;
  paidOnTime: number;
  paidLate: number;
  overdueNow: number;
  /** "new" = nothing settled yet, "good" = all on time, "watch" = some late, "risky" = overdue now. */
  rating: "new" | "good" | "watch" | "risky";
};

/** Summarise a customer's credit history (deleted loans are ignored). */
export function paymentBehavior(loans: LoanSummary[], today = new Date()): PaymentBehavior {
  const active = loans.filter((l) => l.status !== "deleted");
  let paidOnTime = 0;
  let paidLate = 0;
  let overdueNow = 0;
  for (const l of active) {
    if (l.remainingBalance <= 0 && l.paidOn) {
      if (l.paidOn <= l.dueDate) paidOnTime += 1;
      else paidLate += 1;
    } else if (dueFlag(l, today) === "overdue") {
      overdueNow += 1;
    }
  }
  const totalBorrowed = active.reduce((s, l) => s + l.amount, 0);
  const outstanding = active.reduce((s, l) => s + Math.max(l.remainingBalance, 0), 0);
  // Rated only once there's evidence: a settled loan or one that's overdue.
  const rating =
    overdueNow > 0 ? "risky" : paidLate > 0 ? "watch" : paidOnTime > 0 ? "good" : "new";
  return {
    loans: active.length,
    totalBorrowed,
    totalPaid: totalBorrowed - outstanding,
    outstanding,
    paidOnTime,
    paidLate,
    overdueNow,
    rating,
  };
}

/** Status to display: stored status, but open loans past due show as overdue. */
export function effectiveStatus(
  s: Pick<CreditState, "amount" | "remainingBalance" | "dueDate" | "status">,
  today = new Date(),
): CreditStatus {
  if (s.status === "deleted") return "deleted";
  return deriveStatus(s, today);
}
