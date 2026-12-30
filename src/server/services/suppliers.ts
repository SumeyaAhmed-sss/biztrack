import { parseISO } from "date-fns";
import { and, asc, count, desc, eq, gt, isNotNull, isNull, sql, sum } from "drizzle-orm";

import { type Tx, db } from "#/db";
import {
  expenses,
  products,
  stockMovements,
  supplierPayments,
  supplierPurchases,
  suppliers,
  user,
} from "#/db/schema";
import { type DueFlag, dueFlag } from "#/domain/credit";
import { todayISO } from "#/domain/dates";
import { costWithout } from "#/domain/finance";

import { AppError } from "../app-error";
import type { SupplierData, SupplierPaymentData } from "../supplier.schemas";
import { type Actor, notFound, requireOwner } from "./actor";
import { inventoryPurchaseCategoryId } from "./categories";

const flag = (remainingBalance: number, dueDate: string | null, today: string): DueFlag =>
  dueDate ? dueFlag({ remainingBalance, dueDate, status: "pending" }, parseISO(today)) : null;

/** Suppliers with what you owe them; the ones to pay first come first. */
export async function listSuppliers(actor: Actor, today = todayISO()) {
  requireOwner(actor);
  const open = db
    .select({
      supplierId: supplierPurchases.supplierId,
      outstanding: sql<number>`sum(${supplierPurchases.remainingBalance})`
        .mapWith(Number)
        .as("outstanding"),
      nextDue: sql<string | null>`min(${supplierPurchases.dueDate})`.as("next_due"),
    })
    .from(supplierPurchases)
    .where(
      and(
        eq(supplierPurchases.businessId, actor.businessId),
        gt(supplierPurchases.remainingBalance, 0),
      ),
    )
    .groupBy(supplierPurchases.supplierId)
    .as("open");

  const rows = await db
    .select({
      id: suppliers.id,
      name: suppliers.name,
      phone: suppliers.phone,
      outstanding: sql<number>`coalesce(${open.outstanding}, 0)`.mapWith(Number),
      nextDue: open.nextDue,
    })
    .from(suppliers)
    .leftJoin(open, eq(open.supplierId, suppliers.id))
    .where(and(eq(suppliers.businessId, actor.businessId), isNull(suppliers.archivedAt)))
    .orderBy(
      desc(sql`coalesce(${open.outstanding}, 0) > 0`),
      asc(open.nextDue),
      asc(suppliers.name),
    );
  return rows.map((r) => ({ ...r, dueFlag: flag(r.outstanding, r.nextDue, today) }));
}

async function getOwnSupplier(businessId: number, id: number) {
  const [s] = await db
    .select()
    .from(suppliers)
    .where(and(eq(suppliers.id, id), eq(suppliers.businessId, businessId)));
  return s ?? notFound("Supplier");
}

/** A supplier that new purchases can be recorded for. */
export async function requireActiveSupplier(businessId: number, id: number) {
  const s = await getOwnSupplier(businessId, id);
  if (s.archivedAt) throw new AppError("This supplier is archived.");
  return s;
}

export async function createSupplier(actor: Actor, data: SupplierData) {
  requireOwner(actor);
  const [row] = await db
    .insert(suppliers)
    .values({ ...data, businessId: actor.businessId })
    .returning({ id: suppliers.id });
  return row.id;
}

export async function updateSupplier(actor: Actor, id: number, data: SupplierData) {
  requireOwner(actor);
  const s = await getOwnSupplier(actor.businessId, id);
  await db.update(suppliers).set(data).where(eq(suppliers.id, s.id));
}

/** Suppliers you owe can't be removed; ones with past purchases are archived. */
export async function deleteSupplier(actor: Actor, id: number) {
  requireOwner(actor);
  const s = await getOwnSupplier(actor.businessId, id);
  const [p] = await db
    .select({
      n: count(),
      owed: sum(supplierPurchases.remainingBalance).mapWith(Number),
    })
    .from(supplierPurchases)
    .where(eq(supplierPurchases.supplierId, s.id));
  if (p.owed > 0) throw new AppError(`You still owe ${s.name} money. Pay or cancel it first.`);
  if (p.n > 0) {
    await db.update(suppliers).set({ archivedAt: new Date() }).where(eq(suppliers.id, s.id));
    return { ...s, archived: true };
  }
  await db.delete(suppliers).where(eq(suppliers.id, s.id));
  return { ...s, archived: false };
}

/** Supplier profile: everything bought from them and the payments made. */
export async function getSupplier(actor: Actor, id: number, today = todayISO()) {
  requireOwner(actor);
  const supplier = await getOwnSupplier(actor.businessId, id);
  const [purchases, payments] = await Promise.all([
    db
      .select({
        id: supplierPurchases.id,
        productName: products.name,
        quantity: supplierPurchases.quantity,
        amount: supplierPurchases.amount,
        remainingBalance: supplierPurchases.remainingBalance,
        date: supplierPurchases.date,
        dueDate: supplierPurchases.dueDate,
        note: supplierPurchases.note,
      })
      .from(supplierPurchases)
      .innerJoin(products, eq(products.id, supplierPurchases.productId))
      .where(eq(supplierPurchases.supplierId, supplier.id))
      .orderBy(desc(supplierPurchases.date), desc(supplierPurchases.id)),
    db
      .select({
        id: supplierPayments.id,
        purchaseId: supplierPayments.purchaseId,
        amount: supplierPayments.amount,
        date: supplierPayments.date,
        method: supplierPayments.method,
        byName: user.name,
      })
      .from(supplierPayments)
      .innerJoin(supplierPurchases, eq(supplierPurchases.id, supplierPayments.purchaseId))
      .leftJoin(user, eq(user.id, supplierPayments.createdBy))
      .where(eq(supplierPurchases.supplierId, supplier.id))
      .orderBy(asc(supplierPayments.date), asc(supplierPayments.id)),
  ]);
  const total = purchases.reduce((s, p) => s + p.amount, 0);
  const outstanding = purchases.reduce((s, p) => s + p.remainingBalance, 0);
  return {
    supplier,
    purchases: purchases.map((p) => ({
      ...p,
      dueFlag: flag(p.remainingBalance, p.dueDate, today),
      payments: payments.filter((x) => x.purchaseId === p.id),
    })),
    summary: { total, outstanding, paid: total - outstanding },
  };
}

/**
 * Pay all or part of what is owed for a purchase. The money is recorded as a
 * stock-purchase expense, which profit ignores: the goods count when they sell.
 */
export async function paySupplier(actor: Actor, data: SupplierPaymentData) {
  requireOwner(actor);
  const categoryId = await inventoryPurchaseCategoryId(actor.businessId);
  return db.transaction(async (tx) => {
    // Locked: payments for the same purchase run one after the other.
    const [p] = await tx
      .select({
        id: supplierPurchases.id,
        remainingBalance: supplierPurchases.remainingBalance,
        quantity: supplierPurchases.quantity,
        productName: products.name,
        supplierName: suppliers.name,
      })
      .from(supplierPurchases)
      .innerJoin(suppliers, eq(suppliers.id, supplierPurchases.supplierId))
      .innerJoin(products, eq(products.id, supplierPurchases.productId))
      .where(
        and(
          eq(supplierPurchases.id, data.purchaseId),
          eq(supplierPurchases.businessId, actor.businessId),
        ),
      )
      .for("no key update", { of: supplierPurchases });
    if (!p) notFound("Purchase");
    if (p.remainingBalance <= 0) throw new AppError("This purchase is already fully paid.");
    if (data.amount > p.remainingBalance)
      throw new AppError("Payment cannot exceed the remaining balance.");

    const [e] = await tx
      .insert(expenses)
      .values({
        businessId: actor.businessId,
        amount: data.amount,
        date: data.date,
        categoryId,
        description: `Payment to ${p.supplierName}: ${p.quantity} × ${p.productName}`,
        paymentMethod: data.method,
        isStockPurchase: true,
        createdBy: actor.id,
      })
      .returning({ id: expenses.id });
    await tx.insert(supplierPayments).values({
      businessId: actor.businessId,
      purchaseId: p.id,
      expenseId: e.id,
      amount: data.amount,
      date: data.date,
      method: data.method,
      createdBy: actor.id,
    });
    const remainingBalance = p.remainingBalance - data.amount;
    await tx
      .update(supplierPurchases)
      .set({ remainingBalance })
      .where(eq(supplierPurchases.id, p.id));
    return { remainingBalance, supplierName: p.supplierName };
  });
}

/**
 * Goods of a purchase go back to the supplier: they leave stock at the price they
 * were bought for, and what you owe drops. Anything already paid for them counts
 * as refunded, so it is taken off the payments and their expenses (newest first).
 * Returning everything removes the purchase.
 */
async function sendBack(
  tx: Tx,
  actor: Actor,
  purchaseId: number,
  /** `quantity`: how many go back; all of them when omitted. */
  opts: { quantity?: number; productId?: number; note: (purchaseId: number) => string },
) {
  const [purchase] = await tx
    .select()
    .from(supplierPurchases)
    .where(
      and(
        eq(supplierPurchases.id, purchaseId),
        eq(supplierPurchases.businessId, actor.businessId),
        opts.productId ? eq(supplierPurchases.productId, opts.productId) : undefined,
      ),
    )
    .for("update");
  if (!purchase) notFound("Purchase");
  const quantity = opts.quantity ?? purchase.quantity;
  if (quantity > purchase.quantity)
    throw new AppError(`This purchase was only ${purchase.quantity}. Return that many or fewer.`);
  const [product] = await tx
    .select()
    .from(products)
    .where(eq(products.id, purchase.productId))
    .for("no key update");
  if (product.quantity < quantity)
    throw new AppError(
      `Only ${product.quantity} ${product.name} left in stock, so ${quantity} can't be sent back.`,
    );
  const value = Math.round((purchase.amount * quantity) / purchase.quantity);
  const left = product.quantity - quantity;
  await tx
    .update(products)
    .set({
      quantity: left,
      costPrice: costWithout(
        { quantity: product.quantity, unitCost: product.costPrice },
        quantity,
        value,
      ),
    })
    .where(eq(products.id, product.id));
  await tx.insert(stockMovements).values({
    businessId: actor.businessId,
    productId: product.id,
    type: "out",
    quantity,
    unitCost: Math.round(value / quantity),
    reason: "return",
    note: opts.note(purchase.id),
    createdBy: actor.id,
  });

  const owedLess = Math.min(value, purchase.remainingBalance);
  const refunded = value - owedLess;
  const receipts = await takeOffPayments(tx, purchase.id, refunded);
  if (quantity === purchase.quantity)
    await tx.delete(supplierPurchases).where(eq(supplierPurchases.id, purchase.id));
  else
    await tx
      .update(supplierPurchases)
      .set({
        quantity: purchase.quantity - quantity,
        amount: purchase.amount - value,
        remainingBalance: purchase.remainingBalance - owedLess,
      })
      .where(eq(supplierPurchases.id, purchase.id));
  return { purchase, name: product.name, quantity: left, owedLess, refunded, receipts };
}

/** Lower a purchase's payments and their expenses by `amount`; returns unneeded receipt files. */
async function takeOffPayments(tx: Tx, purchaseId: number, amount: number) {
  const receipts: string[] = [];
  if (amount <= 0) return receipts;
  const paid = await tx
    .select()
    .from(supplierPayments)
    .where(eq(supplierPayments.purchaseId, purchaseId))
    .orderBy(desc(supplierPayments.date), desc(supplierPayments.id));
  let left = amount;
  for (const x of paid) {
    if (left <= 0) break;
    const off = Math.min(left, x.amount);
    left -= off;
    if (off < x.amount) {
      const rest = { amount: x.amount - off };
      await tx.update(supplierPayments).set(rest).where(eq(supplierPayments.id, x.id));
      await tx.update(expenses).set(rest).where(eq(expenses.id, x.expenseId));
      continue;
    }
    await tx.delete(supplierPayments).where(eq(supplierPayments.id, x.id));
    const [gone] = await tx
      .delete(expenses)
      .where(eq(expenses.id, x.expenseId))
      .returning({ receiptPath: expenses.receiptPath });
    if (gone?.receiptPath) receipts.push(gone.receiptPath);
  }
  return receipts;
}

/**
 * Undo a purchase (entered by mistake, or all goods sent back): the goods leave
 * stock, and the debt, its payments and their expenses are removed.
 * Returns the receipt files that are no longer needed.
 */
export async function cancelPurchase(actor: Actor, id: number) {
  requireOwner(actor);
  return db.transaction((tx) =>
    sendBack(tx, actor, id, { note: (n) => `Purchase #${n} cancelled` }),
  );
}

/** Send some or all goods of a purchase back to the supplier. */
export async function returnToSupplier(
  actor: Actor,
  data: { purchaseId: number; productId: number; quantity: number; note: string | null },
) {
  requireOwner(actor);
  return db.transaction((tx) =>
    sendBack(tx, actor, data.purchaseId, {
      quantity: data.quantity,
      productId: data.productId,
      note: (n) => [`Purchase #${n}`, data.note].filter(Boolean).join(" — "),
    }),
  );
}

/** Purchases a product's goods can be returned to, newest first. */
export async function listProductPurchases(actor: Actor, productId: number) {
  requireOwner(actor);
  return db
    .select({
      id: supplierPurchases.id,
      supplierName: suppliers.name,
      quantity: supplierPurchases.quantity,
      amount: supplierPurchases.amount,
      remainingBalance: supplierPurchases.remainingBalance,
      date: supplierPurchases.date,
    })
    .from(supplierPurchases)
    .innerJoin(suppliers, eq(suppliers.id, supplierPurchases.supplierId))
    .where(
      and(
        eq(supplierPurchases.businessId, actor.businessId),
        eq(supplierPurchases.productId, productId),
      ),
    )
    .orderBy(desc(supplierPurchases.date), desc(supplierPurchases.id))
    .limit(50);
}

/** Total owed to suppliers, and how many purchases are past their due date. */
export async function supplierDebt(businessId: number, today = todayISO()) {
  const [r] = await db
    .select({
      total: sum(supplierPurchases.remainingBalance).mapWith(Number),
      overdue: sql<number>`count(*) filter (where ${supplierPurchases.dueDate} < ${today})`.mapWith(
        Number,
      ),
    })
    .from(supplierPurchases)
    .where(
      and(
        eq(supplierPurchases.businessId, businessId),
        gt(supplierPurchases.remainingBalance, 0),
        isNotNull(supplierPurchases.dueDate),
      ),
    );
  return { total: r?.total ?? 0, overdue: r?.overdue ?? 0 };
}
