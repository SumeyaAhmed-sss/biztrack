import { describe, expect, it } from "vite-plus/test";

import {
  CreditError,
  type LoanSummary,
  applyPayment,
  deriveStatus,
  dueFlag,
  effectiveStatus,
  paymentBehavior,
  softDelete,
} from "../credit.ts";
import { dailySeries, netProfit, periodRange } from "../finance.ts";
import { isPositiveAmount, toCents } from "../money.ts";
import { daysWithoutSale, isStagnant, stagnantSuggestion } from "../stagnant.ts";

const today = new Date(2026, 10, 16); // 2026-11-16 (Mon)

describe("money", () => {
  it("parses decimal strings to cents", () => {
    expect(toCents("12.5")).toBe(1250);
    expect(toCents("1,200.75")).toBe(120075);
    expect(toCents("0.07")).toBe(7);
    expect(toCents(3)).toBe(300);
  });
  it("rejects malformed amounts", () => {
    expect(() => toCents("12.345")).toThrow();
    expect(() => toCents("abc")).toThrow();
  });
  it("validates positive amounts (TC-03)", () => {
    expect(isPositiveAmount(-500)).toBe(false);
    expect(isPositiveAmount(0)).toBe(false);
    expect(isPositiveAmount(1)).toBe(true);
  });
});

describe("finance", () => {
  it("computes net profit", () => {
    expect(netProfit(10_000, 7_500)).toBe(2_500);
    expect(netProfit(1_000, 4_000)).toBe(-3_000);
  });
  it("builds Monday-start week ranges", () => {
    expect(periodRange("week", today)).toEqual({ from: "2026-11-16", to: "2026-11-22" });
    expect(periodRange("month", today)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(periodRange("day", today)).toEqual({ from: "2026-11-16", to: "2026-11-16" });
  });
  it("zero-fills the 7-day series", () => {
    const s = dailySeries(
      [{ date: "2026-11-16", amount: 500 }],
      [{ date: "2026-11-10", amount: 200 }],
      7,
      today,
    );
    expect(s).toHaveLength(7);
    expect(s[0]).toEqual({ date: "2026-11-10", revenue: 0, expenses: 200 });
    expect(s[6]).toEqual({ date: "2026-11-16", revenue: 500, expenses: 0 });
  });
});

describe("stagnant stock", () => {
  it.each([
    [29, null],
    [30, "Offer 10% discount"],
    [45, "Offer 10% discount"],
    [46, "Offer 20% discount"],
    [60, "Offer 20% discount"],
    [61, "Consider returning to supplier"],
  ])("%i days → %s", (days, expected) => {
    expect(stagnantSuggestion(days)?.suggestion ?? null).toBe(expected);
  });
  it("uses createdAt when never sold", () => {
    expect(daysWithoutSale(null, new Date(2026, 9, 1), today)).toBe(46);
  });
  it("ignores out-of-stock products", () => {
    expect(
      isStagnant({ quantity: 0, lastSaleDate: null, createdAt: new Date(2025, 0, 1) }, today),
    ).toBeNull();
  });
});

describe("credit", () => {
  const loan = {
    amount: 10_000,
    remainingBalance: 10_000,
    dueDate: "2026-11-30",
    status: "pending" as const,
  };

  it("partial then full payment", () => {
    const partial = applyPayment(loan, 4_000, today);
    expect(partial).toMatchObject({ remainingBalance: 6_000, status: "partial" });
    const paid = applyPayment(partial, 6_000, today);
    expect(paid).toMatchObject({ remainingBalance: 0, status: "paid" });
  });
  it("prevents overpayment", () => {
    expect(() => applyPayment(loan, 10_001, today)).toThrow(CreditError);
  });
  it("rejects non-positive payments", () => {
    expect(() => applyPayment(loan, 0, today)).toThrow(CreditError);
  });
  it("marks past-due loans overdue", () => {
    expect(deriveStatus({ ...loan, dueDate: "2026-11-15" }, today)).toBe("overdue");
  });
  it("requires a reason to soft delete", () => {
    expect(() => softDelete(loan, " ")).toThrow(CreditError);
    expect(softDelete(loan, "Customer returned goods").status).toBe("deleted");
  });
  it("flags due soon / overdue", () => {
    expect(dueFlag({ ...loan, dueDate: "2026-11-19" }, today)).toBe("due_soon");
    expect(dueFlag({ ...loan, dueDate: "2026-11-20" }, today)).toBeNull();
    expect(dueFlag({ ...loan, dueDate: "2026-11-15" }, today)).toBe("overdue");
    expect(dueFlag({ ...loan, status: "paid", remainingBalance: 0 }, today)).toBeNull();
  });
});

describe("payment behavior", () => {
  const loan = (over: Partial<LoanSummary>) => ({
    amount: 10_000,
    remainingBalance: 0,
    dueDate: "2026-11-10",
    status: "paid" as const,
    paidOn: "2026-11-09",
    ...over,
  });

  it("counts on-time, late and overdue loans and rates the customer", () => {
    const b = paymentBehavior(
      [
        loan({}),
        loan({ paidOn: "2026-11-12" }),
        loan({ remainingBalance: 4_000, status: "partial", paidOn: null, dueDate: "2026-11-15" }),
        loan({ status: "deleted", remainingBalance: 10_000, paidOn: null }),
      ],
      today,
    );
    expect(b).toEqual({
      loans: 3,
      totalBorrowed: 30_000,
      totalPaid: 26_000,
      outstanding: 4_000,
      paidOnTime: 1,
      paidLate: 1,
      overdueNow: 1,
      rating: "risky",
    });
  });

  it("rates new and good customers", () => {
    expect(paymentBehavior([], today).rating).toBe("new");
    // an open loan that isn't due yet says nothing about the customer
    const open = loan({
      remainingBalance: 10_000,
      status: "pending",
      paidOn: null,
      dueDate: "2026-12-01",
    });
    expect(paymentBehavior([open], today).rating).toBe("new");
    expect(paymentBehavior([loan({})], today).rating).toBe("good");
    expect(paymentBehavior([loan({ paidOn: "2026-11-12" })], today).rating).toBe("watch");
  });

  it("shows open loans past due as overdue", () => {
    const open = {
      amount: 100,
      remainingBalance: 100,
      dueDate: "2026-11-15",
      status: "pending" as const,
    };
    expect(effectiveStatus(open, today)).toBe("overdue");
    expect(effectiveStatus({ ...open, status: "deleted" }, today)).toBe("deleted");
    expect(effectiveStatus({ ...open, dueDate: "2026-11-20" }, today)).toBe("pending");
  });
});
