import { parseISO } from "date-fns";
import { and, asc, count, desc, eq, gt, ilike, inArray, isNull, or, sql, sum } from "drizzle-orm";

import { type Tx, db } from "#/db";
import {
  creditPayments,
  creditSales,
  customers,
  payments,
  products,
  revenues,
  stockMovements,
  user,
} from "#/db/schema";
import {
  CreditError,
  applyPayment,
  deriveStatus,
  dueFlag,
  effectiveStatus,
  paymentBehavior,
  softDelete,
} from "#/domain/credit";
import { todayISO } from "#/domain/dates";
import { creditPaymentCost } from "#/domain/finance";
import type { PaymentMethod } from "#/db/schema/columns";

import { AppError } from "../app-error";
import type { CreditSaleData, CustomerData, PaymentData } from "../credit.schemas";
import { type Actor, notFound, requireOwner } from "./actor";
import { salesIncomeCategoryId } from "./categories";
import { confirmPayment, expireLinks } from "./payments";
import { writeOffGoods } from "./write-off";

const OPEN = ["pending", "partial", "overdue"] as const;
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Run a domain rule; its violations become user-facing 400s. */
function rule<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof CreditError) throw new AppError(err.message);
    throw err;
  }
}

// ---------------------------------------------------------------- customers

export async function listCustomers(actor: Actor, q?: string, today = todayISO()) {
  requireOwner(actor);
  const open = db
    .select({
      customerId: creditSales.customerId,
      outstanding: sql<number>`sum(${creditSales.remainingBalance})`
        .mapWith(Number)
        .as("outstanding"),
      openLoans: count().as("open_loans"),
      nextDue: sql<string>`min(${creditSales.dueDate})`.as("next_due"),
    })
    .from(creditSales)
    .where(and(eq(creditSales.businessId, actor.businessId), inArray(creditSales.status, OPEN)))
    .groupBy(creditSales.customerId)
    .as("open");

  const rows = await db
    .select({
      id: customers.id,
      name: customers.name,
      phone: customers.phone,
      email: customers.email,
      address: customers.address,
      registeredAt: customers.registeredAt,
      outstanding: sql<number>`coalesce(${open.outstanding}, 0)`.mapWith(Number),
      openLoans: sql<number>`coalesce(${open.openLoans}, 0)`.mapWith(Number),
      nextDue: open.nextDue,
    })
    .from(customers)
    .leftJoin(open, eq(open.customerId, customers.id))
    .where(
      and(
        eq(customers.businessId, actor.businessId),
        isNull(customers.archivedAt),
        q
          ? or(
              ilike(customers.name, `%${likeEscape(q)}%`),
              ilike(customers.phone, `%${likeEscape(q)}%`),
            )
          : undefined,
      ),
    )
    .orderBy(
      desc(sql`coalesce(${open.outstanding}, 0) > 0`),
      asc(open.nextDue),
      asc(customers.name),
    );

  const t = parseISO(today);
  return rows.map((r) => ({
    ...r,
    nextDue: r.nextDue ?? null,
    dueFlag: r.nextDue
      ? dueFlag({ remainingBalance: r.outstanding, dueDate: r.nextDue, status: "pending" }, t)
      : null,
  }));
}

async function getOwnCustomer(businessId: number, id: number) {
  const [c] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.id, id), eq(customers.businessId, businessId)));
  return c ?? notFound("Customer");
}

export async function createCustomer(actor: Actor, data: CustomerData) {
  requireOwner(actor);
  const [row] = await db
    .insert(customers)
    .values({ ...data, businessId: actor.businessId })
    .returning({ id: customers.id });
  return row.id;
}

export async function updateCustomer(actor: Actor, id: number, data: CustomerData) {
  requireOwner(actor);
  const c = await getOwnCustomer(actor.businessId, id);
  await db.update(customers).set(data).where(eq(customers.id, c.id));
}

/**
 * Delete a customer with no active credit. Customers with past loans are
 * archived (hidden) so their credit history stays available for audit.
 */
export async function deleteCustomer(actor: Actor, id: number) {
  requireOwner(actor);
  const c = await getOwnCustomer(actor.businessId, id);
  const [[openLoans], [anyLoans]] = await Promise.all([
    db
      .select({ n: count() })
      .from(creditSales)
      .where(and(eq(creditSales.customerId, c.id), inArray(creditSales.status, OPEN))),
    db.select({ n: count() }).from(creditSales).where(eq(creditSales.customerId, c.id)),
  ]);
  if (openLoans.n > 0)
    throw new AppError(
      `${c.name} still owes money on ${openLoans.n} loan${openLoans.n === 1 ? "" : "s"}. Settle or delete them first.`,
    );
  if (anyLoans.n > 0) {
    await db.update(customers).set({ archivedAt: new Date() }).where(eq(customers.id, c.id));
    return { ...c, archived: true };
  }
  await db.delete(customers).where(eq(customers.id, c.id));
  return { ...c, archived: false };
}

/** Customer profile: loans (incl. deleted, for audit), payments and behaviour. */
export async function getCustomer(actor: Actor, id: number, today = todayISO()) {
  requireOwner(actor);
  const c = await getOwnCustomer(actor.businessId, id);
  const loans = await db
    .select({
      id: creditSales.id,
      productName: products.name,
      quantity: creditSales.quantity,
      amount: creditSales.amount,
      remainingBalance: creditSales.remainingBalance,
      dueDate: creditSales.dueDate,
      status: creditSales.status,
      deletionReason: creditSales.deletionReason,
      deletedAt: creditSales.deletedAt,
      createdAt: creditSales.createdAt,
    })
    .from(creditSales)
    .innerJoin(products, eq(products.id, creditSales.productId))
    .where(eq(creditSales.customerId, c.id))
    .orderBy(desc(creditSales.createdAt), desc(creditSales.id));

  const payments = loans.length
    ? await db
        .select({
          id: creditPayments.id,
          creditSaleId: creditPayments.creditSaleId,
          amount: creditPayments.amount,
          date: creditPayments.date,
          method: creditPayments.method,
          /** set when it was paid online */
          paymentId: creditPayments.paymentId,
          byName: user.name,
        })
        .from(creditPayments)
        .leftJoin(user, eq(user.id, creditPayments.createdBy))
        .where(
          inArray(
            creditPayments.creditSaleId,
            loans.map((l) => l.id),
          ),
        )
        .orderBy(asc(creditPayments.date), asc(creditPayments.id))
    : [];

  const t = parseISO(today);
  const withPayments = loans.map((l) => {
    const ps = payments.filter((p) => p.creditSaleId === l.id);
    return {
      ...l,
      status: effectiveStatus(l, t),
      dueFlag: dueFlag(l, t),
      payments: ps,
      paidOn: l.remainingBalance <= 0 && ps.length ? ps[ps.length - 1].date : null,
    };
  });

  return {
    customer: c,
    loans: withPayments,
    behavior: paymentBehavior(withPayments, t),
  };
}

// ---------------------------------------------------------------- credit sales

/** Sell on credit: checks stock (TC-04), reduces it and opens a loan. */
export async function createCreditSale(actor: Actor, data: CreditSaleData) {
  requireOwner(actor);
  const c = await getOwnCustomer(actor.businessId, data.customerId);
  if (c.archivedAt) throw new AppError("This customer is archived.");

  return db.transaction(async (tx) => {
    // Locked: a sale racing for the same goods waits, then sees the new stock.
    const [p] = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, data.productId), eq(products.businessId, actor.businessId)))
      .for("no key update");
    if (!p) notFound("Product");
    if (p.quantity < data.quantity)
      throw new AppError(
        p.quantity === 0
          ? `Insufficient stock: ${p.name} is out of stock.`
          : `Insufficient stock: only ${p.quantity} ${p.name} left.`,
      );
    const [sale] = await tx
      .insert(creditSales)
      .values({
        businessId: actor.businessId,
        customerId: c.id,
        productId: p.id,
        quantity: data.quantity,
        amount: data.amount,
        remainingBalance: data.amount,
        cost: p.costPrice * data.quantity,
        dueDate: data.dueDate,
        status: "pending",
        createdBy: actor.id,
      })
      .returning({ id: creditSales.id });
    await tx
      .update(products)
      .set({ quantity: p.quantity - data.quantity, lastSaleDate: new Date() })
      .where(eq(products.id, p.id));
    await tx.insert(stockMovements).values({
      businessId: actor.businessId,
      productId: p.id,
      type: "out",
      quantity: data.quantity,
      unitCost: p.costPrice,
      reason: "credit_sale",
      note: `Credit sale to ${c.name}${data.note ? ` — ${data.note}` : ""}`,
      refId: sale.id,
      createdBy: actor.id,
    });
    return { id: sale.id, customerName: c.name, productName: p.name };
  });
}

/**
 * Before taking money by hand: did the customer already pay one of the loan's links?
 * Then that is recorded instead. Chapa being unreachable doesn't stop a cash payment.
 */
async function settleLoanLinks(businessId: number, loanId: number) {
  const open = await db
    .select({ txRef: payments.txRef })
    .from(payments)
    .where(
      and(
        eq(payments.businessId, businessId),
        eq(payments.creditSaleId, loanId),
        eq(payments.status, "pending"),
      ),
    );
  for (const p of open) {
    const r = await confirmPayment(p.txRef, "owner").catch(() => null);
    if (r?.status === "success")
      throw new AppError(
        "The customer already paid online, and that is now recorded. Check what is still owed before adding another payment.",
      );
  }
}

/**
 * Record a partial or full payment. The money is recognised as revenue
 * (Sales Income) on the payment date. Overpayment is refused.
 */
export async function recordPayment(
  actor: Actor,
  /** Forms offer cash/telebirr/bank transfer; online payments use "chapa". */
  data: Omit<PaymentData, "method"> & { method: PaymentMethod },
  /** `tx`: join the caller's transaction (online payments settle in one). */
  opts: { paymentId?: number; tx?: Tx } = {},
) {
  requireOwner(actor);
  const record = async (tx: Tx) => {
    const categoryId = await salesIncomeCategoryId(actor.businessId, tx);
    // Locked: payments on the same loan run one after the other.
    const [loan] = await tx
      .select({
        id: creditSales.id,
        amount: creditSales.amount,
        remainingBalance: creditSales.remainingBalance,
        cost: creditSales.cost,
        dueDate: creditSales.dueDate,
        status: creditSales.status,
        customerName: customers.name,
      })
      .from(creditSales)
      .innerJoin(customers, eq(customers.id, creditSales.customerId))
      .where(
        and(eq(creditSales.id, data.creditSaleId), eq(creditSales.businessId, actor.businessId)),
      )
      .for("no key update", { of: creditSales });
    if (!loan) notFound("Credit sale");

    const next = rule(() => applyPayment(loan, data.amount, parseISO(todayISO())));
    const cost = creditPaymentCost({
      cost: loan.cost,
      amount: loan.amount,
      payment: data.amount,
      remainingAfter: next.remainingBalance,
      costRecognisedBefore: await recognisedCost(tx, loan.id),
    });

    const [rev] = await tx
      .insert(revenues)
      .values({
        businessId: actor.businessId,
        amount: data.amount,
        date: data.date,
        categoryId,
        source: "Credit payment",
        description: `Payment from ${loan.customerName}`,
        paymentMethod: data.method,
        creditSaleId: loan.id,
        cost,
        createdBy: actor.id,
      })
      .returning({ id: revenues.id });
    await tx.insert(creditPayments).values({
      businessId: actor.businessId,
      creditSaleId: loan.id,
      amount: data.amount,
      date: data.date,
      method: data.method,
      paymentId: opts.paymentId ?? null,
      createdBy: actor.id,
    });
    await tx
      .update(creditSales)
      .set({ remainingBalance: next.remainingBalance, status: next.status })
      .where(eq(creditSales.id, loan.id));
    // Links asking for more than is still owed would make the customer pay twice.
    const closed = await tx
      .update(payments)
      .set({ status: "failed" })
      .where(
        and(
          eq(payments.creditSaleId, loan.id),
          eq(payments.status, "pending"),
          gt(payments.amount, next.remainingBalance),
        ),
      )
      .returning({ txRef: payments.txRef });
    return {
      revenueId: rev.id,
      remainingBalance: next.remainingBalance,
      status: next.status,
      customerName: loan.customerName,
      closedLinks: closed.map((x) => x.txRef),
    };
  };
  if (opts.tx) return record(opts.tx);
  await settleLoanLinks(actor.businessId, data.creditSaleId);
  const r = await db.transaction(record);
  await expireLinks(r.closedLinks);
  return r;
}

/** Lock a loan for the rest of the transaction. */
export async function lockLoan(tx: Tx, id: number) {
  const [loan] = await tx
    .select()
    .from(creditSales)
    .where(eq(creditSales.id, id))
    .for("no key update");
  return loan ?? null;
}

type Loan = NonNullable<Awaited<ReturnType<typeof lockLoan>>>;

/** Cost of a loan's goods already counted with its payments. */
async function recognisedCost(tx: Tx, loanId: number) {
  const [r] = await tx
    .select({ cost: sum(revenues.cost).mapWith(Number) })
    .from(revenues)
    .where(eq(revenues.creditSaleId, loanId));
  return r?.cost ?? 0;
}

/** Remove one payment of a locked loan with its revenue; the amount is owed again. */
async function removePayment(tx: Tx, loan: Loan, paymentId: number) {
  // A payment and its revenue are written together under the loan's lock, so the
  // n-th payment of a loan belongs to its n-th revenue row.
  const [paid, revs] = [
    await tx
      .select({ id: creditPayments.id, amount: creditPayments.amount })
      .from(creditPayments)
      .where(eq(creditPayments.creditSaleId, loan.id))
      .orderBy(asc(creditPayments.id)),
    await tx
      .select({ id: revenues.id, amount: revenues.amount, cost: revenues.cost })
      .from(revenues)
      .where(eq(revenues.creditSaleId, loan.id))
      .orderBy(asc(revenues.id)),
  ];
  const i = paid.findIndex((p) => p.id === paymentId);
  if (i < 0) notFound("Payment");
  if (paid.length !== revs.length || paid[i].amount !== revs[i].amount)
    throw new AppError("This payment doesn't match its revenue entry, so it can't be undone.", 409);
  await tx.delete(creditPayments).where(eq(creditPayments.id, paid[i].id));
  await tx.delete(revenues).where(eq(revenues.id, revs[i].id));
  const remainingBalance = loan.remainingBalance + paid[i].amount;
  await tx
    .update(creditSales)
    .set({
      remainingBalance,
      status:
        loan.status === "deleted"
          ? "deleted"
          : deriveStatus({ ...loan, remainingBalance }, parseISO(todayISO())),
    })
    .where(eq(creditSales.id, loan.id));
  return { amount: paid[i].amount, cost: revs[i].cost, remainingBalance };
}

/** Undo a payment entered by mistake. */
export async function undoPayment(actor: Actor, id: number) {
  requireOwner(actor);
  const [p] = await db
    .select()
    .from(creditPayments)
    .where(and(eq(creditPayments.id, id), eq(creditPayments.businessId, actor.businessId)));
  if (!p) notFound("Payment");
  if (p.paymentId)
    throw new AppError(
      "This was paid online. Refund it in Chapa, then mark it refunded in Online payments.",
    );
  return db.transaction(async (tx) => {
    const loan = await lockLoan(tx, p.creditSaleId);
    if (!loan) notFound("Credit sale");
    if (loan.status === "deleted")
      throw new AppError("This loan was deleted, so its payments can't be changed.");
    const r = await removePayment(tx, loan, p.id);
    return { creditSaleId: loan.id, amount: r.amount, remainingBalance: r.remainingBalance };
  });
}

/** An online payment was refunded in Chapa: take it off its loan, if it was recorded there. */
export async function reverseOnlinePayment(
  tx: Tx,
  actor: Actor,
  loanId: number,
  chapaPaymentId: number,
) {
  const loan = await lockLoan(tx, loanId);
  if (!loan) return;
  const [p] = await tx
    .select({ id: creditPayments.id })
    .from(creditPayments)
    .where(
      and(eq(creditPayments.creditSaleId, loan.id), eq(creditPayments.paymentId, chapaPaymentId)),
    );
  if (!p) return; // overpayment that was never recorded
  const { cost } = await removePayment(tx, loan, p.id);
  // The goods of a written-off loan are gone, so this part of their cost is a loss too.
  if (loan.status === "deleted")
    await writeOffGoods(tx, actor, {
      productId: loan.productId,
      quantity: loan.quantity,
      cost,
      note: `Payment on deleted credit sale #${loan.id} refunded`,
      refId: loan.id,
    });
}

/**
 * Soft-delete a loan with a mandatory reason. Either the goods came back into
 * stock, or their unpaid cost is counted as a loss.
 */
export async function deleteLoan(
  actor: Actor,
  data: { id: number; reason: string; returnStock: boolean },
) {
  requireOwner(actor);
  return db.transaction(async (tx) => {
    const [loan] = await tx
      .select()
      .from(creditSales)
      .where(and(eq(creditSales.id, data.id), eq(creditSales.businessId, actor.businessId)))
      .for("no key update");
    if (!loan) notFound("Credit sale");

    const deleted = rule(() => softDelete(loan, data.reason));
    if (data.returnStock && loan.remainingBalance < loan.amount)
      throw new AppError(
        "This loan has payments. Undo them first, then delete the loan and take the goods back.",
      );
    await tx
      .update(creditSales)
      .set({
        status: "deleted",
        deletionReason: deleted.reason,
        deletedAt: new Date(),
        deletedBy: actor.id,
      })
      .where(eq(creditSales.id, loan.id));
    if (data.returnStock) {
      await tx
        .update(products)
        .set({ quantity: sql`${products.quantity} + ${loan.quantity}` })
        .where(eq(products.id, loan.productId));
      await tx.insert(stockMovements).values({
        businessId: actor.businessId,
        productId: loan.productId,
        type: "in",
        quantity: loan.quantity,
        unitCost: Math.round(loan.cost / loan.quantity),
        reason: "adjustment",
        note: `Credit sale #${loan.id} deleted: ${deleted.reason}`,
        refId: loan.id,
        createdBy: actor.id,
      });
    } else {
      await writeOffGoods(tx, actor, {
        productId: loan.productId,
        quantity: loan.quantity,
        cost: loan.cost - (await recognisedCost(tx, loan.id)),
        note: `Credit sale #${loan.id} not paid: ${deleted.reason}`,
        refId: loan.id,
      });
    }
    return loan;
  });
}

/** Persist "overdue" on open loans past their due date (worker + lazy refresh). */
export async function markOverdue(businessId?: number, today = todayISO()) {
  const res = await db
    .update(creditSales)
    .set({ status: "overdue" })
    .where(
      and(
        businessId != null ? eq(creditSales.businessId, businessId) : undefined,
        inArray(creditSales.status, ["pending", "partial"]),
        sql`${creditSales.dueDate} < ${today}`,
        sql`${creditSales.remainingBalance} > 0`,
      ),
    )
    .returning({ id: creditSales.id });
  return res.length;
}
