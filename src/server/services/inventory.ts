import { addDays } from "date-fns";
import { and, asc, count, desc, eq, gt, ilike, sql } from "drizzle-orm";

import { type Tx, db } from "#/db";
import {
  alerts,
  creditSales,
  equityEntries,
  expenses,
  products,
  revenues,
  saleItems,
  stockMovements,
  supplierPayments,
  supplierPurchases,
  user,
} from "#/db/schema";
import { todayISO } from "#/domain/dates";
import { averageCost } from "#/domain/finance";
import { STAGNANT_SNOOZE_DAYS, isStagnant } from "#/domain/stagnant";

import { AppError } from "../app-error";
import type { NewProductData, ProductData, StockInData, StockOutData } from "../inventory.schemas";
import { type Actor, notFound, requireOwner } from "./actor";
import { inventoryPurchaseCategoryId } from "./categories";
import { requireActiveSupplier, returnToSupplier } from "./suppliers";

/** Escape LIKE wildcards in user search text. */
const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listProducts(actor: Actor, q?: string) {
  requireOwner(actor);
  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      quantity: products.quantity,
      costPrice: products.costPrice,
      sellingPrice: products.sellingPrice,
      lowStockThreshold: products.lowStockThreshold,
      expiryDate: products.expiryDate,
      lastSaleDate: products.lastSaleDate,
      createdAt: products.createdAt,
    })
    .from(products)
    .where(
      and(
        eq(products.businessId, actor.businessId),
        q ? ilike(products.name, `%${likeEscape(q)}%`) : undefined,
      ),
    )
    .orderBy(asc(products.name));
  return rows.map(({ createdAt, ...p }) => ({
    ...p,
    stagnant: isStagnant({ ...p, createdAt }),
  }));
}

async function getOwnProduct(businessId: number, id: number) {
  const [p] = await db
    .select()
    .from(products)
    .where(and(eq(products.id, id), eq(products.businessId, businessId)));
  return p ?? notFound("Product");
}

async function assertNameFree(businessId: number, name: string, exceptId?: number) {
  const [dup] = await db
    .select({ id: products.id })
    .from(products)
    .where(
      and(
        eq(products.businessId, businessId),
        sql`lower(${products.name}) = ${name.toLowerCase()}`,
      ),
    );
  if (dup && dup.id !== exceptId)
    throw new AppError(`You already have a product called "${name}".`);
}

/**
 * Add a product with its opening stock. Goods the owner already had are capital put
 * into the business; without that, selling them would only ever lower owner equity.
 */
export async function createProduct(actor: Actor, data: NewProductData) {
  requireOwner(actor);
  await assertNameFree(actor.businessId, data.name);
  return db.transaction(async (tx) => {
    const [p] = await tx
      .insert(products)
      .values({
        businessId: actor.businessId,
        name: data.name,
        quantity: data.quantity,
        costPrice: data.costPrice,
        sellingPrice: data.sellingPrice,
        lowStockThreshold: data.lowStockThreshold,
        expiryDate: data.expiryDate ?? null,
      })
      .returning({ id: products.id });
    if (data.quantity > 0)
      await tx.insert(stockMovements).values({
        businessId: actor.businessId,
        productId: p.id,
        type: "in",
        quantity: data.quantity,
        unitCost: data.costPrice,
        reason: "purchase",
        note: "Opening stock",
        createdBy: actor.id,
      });
    const value = data.quantity * data.costPrice;
    if (value > 0 && data.countAsCapital !== false)
      await tx.insert(equityEntries).values({
        businessId: actor.businessId,
        type: "contribution",
        amount: value,
        date: todayISO(),
        note: `Opening stock: ${data.quantity} × ${data.name}`,
        productId: p.id,
        createdBy: actor.id,
      });
    return p.id;
  });
}

/** Edit details. Quantity only changes through stock in/out (keeps history honest). */
export async function updateProduct(actor: Actor, id: number, data: ProductData) {
  requireOwner(actor);
  const p = await getOwnProduct(actor.businessId, id);
  await assertNameFree(actor.businessId, data.name, p.id);
  await db
    .update(products)
    .set({
      name: data.name,
      costPrice: data.costPrice,
      sellingPrice: data.sellingPrice,
      lowStockThreshold: data.lowStockThreshold,
      expiryDate: data.expiryDate ?? null,
    })
    .where(eq(products.id, p.id));
  return p;
}

/** Only products that were never sold (cash or credit) can be deleted. */
export async function deleteProduct(actor: Actor, id: number) {
  requireOwner(actor);
  const p = await getOwnProduct(actor.businessId, id);
  const [[sold], [rungUp], [credit], [bought]] = await Promise.all([
    db.select({ n: count() }).from(revenues).where(eq(revenues.productId, p.id)),
    // voided and cancelled sales have no revenue but still list the product
    db.select({ n: count() }).from(saleItems).where(eq(saleItems.productId, p.id)),
    db.select({ n: count() }).from(creditSales).where(eq(creditSales.productId, p.id)),
    db.select({ n: count() }).from(supplierPurchases).where(eq(supplierPurchases.productId, p.id)),
  ]);
  if (sold.n > 0 || rungUp.n > 0 || credit.n > 0)
    throw new AppError(
      `"${p.name}" has sales history and can't be deleted. Set its stock to zero instead.`,
    );
  if (bought.n > 0)
    throw new AppError(
      `"${p.name}" was bought from a supplier and can't be deleted. Cancel the purchase first, or set its stock to zero.`,
    );
  // A sale recorded meanwhile makes the product delete fail its foreign key → all rolled back.
  await db.transaction(async (tx) => {
    await tx.delete(stockMovements).where(eq(stockMovements.productId, p.id));
    await tx
      .delete(alerts)
      .where(and(eq(alerts.businessId, actor.businessId), eq(alerts.entityRef, `product:${p.id}`)));
    await tx.delete(products).where(eq(products.id, p.id));
  });
  return p;
}

/** Lock a product so its stock and cost can't change until the transaction ends. */
async function lockProduct(tx: Tx, businessId: number, id: number) {
  const [p] = await tx
    .select()
    .from(products)
    .where(and(eq(products.id, id), eq(products.businessId, businessId)))
    .for("no key update");
  return p ?? notFound("Product");
}

/**
 * Receive stock; optionally record the purchase as an Inventory Purchase expense.
 * With a supplier it also goes on their profile, and `payLater` makes it a debt
 * (the expense is then recorded when the supplier is paid).
 */
export async function stockIn(actor: Actor, data: StockInData) {
  requireOwner(actor);
  if (data.payLater && !(data.supplierId && data.dueDate))
    throw new AppError("Choose a supplier and a due date to pay later.");
  const supplier = data.supplierId
    ? await requireActiveSupplier(actor.businessId, data.supplierId)
    : null;
  const amount = data.unitCost * data.quantity;
  const note = [supplier?.name, data.note].filter(Boolean).join(" — ") || null;
  const categoryId =
    data.recordExpense && !data.payLater
      ? await inventoryPurchaseCategoryId(actor.businessId)
      : null;
  return db.transaction(async (tx) => {
    // the average cost is computed from this quantity and cost
    const p = await lockProduct(tx, actor.businessId, data.productId);
    const quantity = p.quantity + data.quantity;
    await tx
      .update(products)
      .set({
        quantity,
        costPrice: averageCost(
          { quantity: p.quantity, unitCost: p.costPrice },
          data.quantity,
          data.unitCost,
        ),
      })
      .where(eq(products.id, p.id));
    let expenseId: number | null = null;
    if (categoryId) {
      const [e] = await tx
        .insert(expenses)
        .values({
          businessId: actor.businessId,
          amount,
          date: data.date,
          categoryId,
          description: `Stock in: ${data.quantity} × ${p.name}${note ? ` — ${note}` : ""}`,
          paymentMethod: "cash",
          isStockPurchase: true,
          createdBy: actor.id,
        })
        .returning({ id: expenses.id });
      expenseId = e.id;
    }
    await tx.insert(stockMovements).values({
      businessId: actor.businessId,
      productId: p.id,
      type: "in",
      quantity: data.quantity,
      unitCost: data.unitCost,
      reason: "purchase",
      note,
      refId: expenseId,
      createdBy: actor.id,
    });
    if (supplier) {
      const [purchase] = await tx
        .insert(supplierPurchases)
        .values({
          businessId: actor.businessId,
          supplierId: supplier.id,
          productId: p.id,
          quantity: data.quantity,
          amount,
          remainingBalance: data.payLater ? amount : 0,
          date: data.date,
          dueDate: data.payLater ? data.dueDate : null,
          note: data.note,
          createdBy: actor.id,
        })
        .returning({ id: supplierPurchases.id });
      if (expenseId)
        await tx.insert(supplierPayments).values({
          businessId: actor.businessId,
          purchaseId: purchase.id,
          expenseId,
          amount,
          date: data.date,
          method: "cash",
          createdBy: actor.id,
        });
    }
    return { quantity, expenseId, name: p.name };
  });
}

/**
 * Remove stock that wasn't sold (damage, loss, supplier return). A return of a known
 * purchase also lowers what you owe for it, or what you paid.
 */
export async function stockOut(actor: Actor, data: StockOutData) {
  requireOwner(actor);
  if (data.reason === "return" && data.purchaseId) {
    const { purchase: _, ...r } = await returnToSupplier(actor, {
      ...data,
      purchaseId: data.purchaseId,
    });
    return r;
  }
  return db.transaction(async (tx) => {
    const p = await lockProduct(tx, actor.businessId, data.productId);
    if (p.quantity < data.quantity)
      throw new AppError(`Insufficient stock: only ${p.quantity} ${p.name} left.`);
    const quantity = p.quantity - data.quantity;
    await tx.update(products).set({ quantity }).where(eq(products.id, p.id));
    await tx.insert(stockMovements).values({
      businessId: actor.businessId,
      productId: p.id,
      type: "out",
      quantity: data.quantity,
      unitCost: p.costPrice,
      reason: data.reason,
      note: data.note,
      createdBy: actor.id,
    });
    return { quantity, name: p.name, owedLess: 0, refunded: 0, receipts: [] as string[] };
  });
}

export async function productHistory(actor: Actor, productId: number) {
  requireOwner(actor);
  const p = await getOwnProduct(actor.businessId, productId);
  const movements = await db
    .select({
      id: stockMovements.id,
      type: stockMovements.type,
      quantity: stockMovements.quantity,
      reason: stockMovements.reason,
      note: stockMovements.note,
      createdAt: stockMovements.createdAt,
      byName: user.name,
    })
    .from(stockMovements)
    .leftJoin(user, eq(user.id, stockMovements.createdBy))
    .where(eq(stockMovements.productId, p.id))
    .orderBy(desc(stockMovements.createdAt), desc(stockMovements.id))
    .limit(100);
  return { product: { id: p.id, name: p.name, quantity: p.quantity }, movements };
}

// ---------------------------------------------------------------- stagnant stock

const stagnantRef = (productId: number) => `product:${productId}`;

/** Snoozed (dismissed) stagnant alerts, keyed by product id → snooze end. */
export async function snoozedStagnant(businessId: number, now = new Date()) {
  const rows = await db
    .select({ entityRef: alerts.entityRef, snoozeUntil: alerts.snoozeUntil })
    .from(alerts)
    .where(
      and(
        eq(alerts.businessId, businessId),
        eq(alerts.type, "stagnant_stock"),
        gt(alerts.snoozeUntil, now),
      ),
    );
  return new Map(
    rows.map((r) => [Number(r.entityRef.replace("product:", "")), r.snoozeUntil as Date]),
  );
}

export async function listStagnant(actor: Actor, now = new Date()) {
  requireOwner(actor);
  const [all, snoozed] = await Promise.all([
    listProducts(actor),
    snoozedStagnant(actor.businessId, now),
  ]);
  return all
    .flatMap(({ stagnant, ...p }) =>
      stagnant
        ? [
            {
              id: p.id,
              name: p.name,
              quantity: p.quantity,
              costPrice: p.costPrice,
              sellingPrice: p.sellingPrice,
              lastSaleDate: p.lastSaleDate,
              ...stagnant,
              snoozedUntil: snoozed.get(p.id) ?? null,
            },
          ]
        : [],
    )
    .sort((a, b) => b.days - a.days);
}

/** Hide a stagnant alert for 7 days; it comes back if the product still hasn't sold. */
export async function dismissStagnant(actor: Actor, productId: number, now = new Date()) {
  requireOwner(actor);
  const p = await getOwnProduct(actor.businessId, productId);
  const snoozeUntil = addDays(now, STAGNANT_SNOOZE_DAYS);
  await db
    .insert(alerts)
    .values({
      businessId: actor.businessId,
      type: "stagnant_stock",
      severity: "warning",
      message: `${p.name} has not sold recently`,
      entityRef: stagnantRef(p.id),
      dismissedAt: now,
      snoozeUntil,
      isRead: true,
    })
    .onConflictDoUpdate({
      target: [alerts.businessId, alerts.type, alerts.entityRef],
      set: { dismissedAt: now, snoozeUntil, isRead: true },
    });
  return { name: p.name, snoozeUntil };
}
