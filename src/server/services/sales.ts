/**
 * Cashier checkout: a cart of items paid in cash (paid at once) or online
 * through a Chapa link sent to the customer by SMS.
 *
 * Stock is reserved when the sale is rung up; revenue is only recorded once
 * the money is in (immediately for cash, on Chapa confirmation otherwise).
 */
import { and, asc, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";

import { type Tx, db } from "#/db";
import {
  businesses,
  payments,
  products,
  revenues,
  saleItems,
  sales,
  stockMovements,
  user,
} from "#/db/schema";
import { todayISO } from "#/domain/dates";
import { formatMoney } from "#/domain/money";

import { AppError } from "../app-error";
import { sendSms } from "../textbee";
import {
  type CartSaleData,
  ONLINE_SALE_METHODS,
  type SalePaymentMethod,
  type SalesFilters,
} from "../transactions.schemas";
import { type Actor, notFound, requireOwner } from "./actor";
import { salesIncomeCategoryId } from "./categories";
import {
  chapaSecretKey,
  checkBeforeClosing,
  confirmPayment,
  createSalePaymentLink,
  expireLinks,
} from "./payments";
import { localDate } from "./profit";
import { smsCredentials } from "./sms";
import { writeOffGoods } from "./write-off";

const isOnline = (m: SalePaymentMethod) => ONLINE_SALE_METHODS.includes(m);

type Line = {
  productId: number | null;
  description: string | null;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  lineTotal: number;
};

// ---------------------------------------------------------------- helpers

async function getOwnSale(businessId: number, id: number) {
  const [s] = await db
    .select()
    .from(sales)
    .where(and(eq(sales.id, id), eq(sales.businessId, businessId)));
  return s ?? notFound("Sale");
}

/**
 * Lock a sale for the rest of the transaction and return it if it is still
 * waiting for payment, or null if it was settled or cancelled meanwhile.
 */
async function lockPending(tx: Tx, saleId: number) {
  const [s] = await tx.select().from(sales).where(eq(sales.id, saleId)).for("update");
  return s?.status === "pending" ? s : null;
}

/** One Sales Income revenue row per item, so product reports keep working. */
async function writeRevenues(
  tx: Tx,
  sale: { businessId: number; createdBy: string },
  saleId: number,
  lines: Line[],
  paymentMethod: SalePaymentMethod,
  categoryId: number,
) {
  if (lines.length === 0) return;
  await tx.insert(revenues).values(
    lines.map((i) => ({
      businessId: sale.businessId,
      amount: i.lineTotal,
      date: todayISO(),
      categoryId,
      source: "Shop sales",
      description: i.description,
      paymentMethod,
      productId: i.productId,
      quantity: i.productId ? i.quantity : null,
      cost: i.unitCost * i.quantity,
      saleId,
      createdBy: sale.createdBy,
    })),
  );
}

/** Items of a sale, in product order so concurrent stock updates never deadlock. */
const linesOf = (tx: Tx, saleId: number): Promise<Line[]> =>
  tx
    .select({
      productId: saleItems.productId,
      description: saleItems.description,
      quantity: saleItems.quantity,
      unitPrice: saleItems.unitPrice,
      unitCost: saleItems.unitCost,
      lineTotal: saleItems.lineTotal,
    })
    .from(saleItems)
    .where(eq(saleItems.saleId, saleId))
    .orderBy(asc(saleItems.productId), asc(saleItems.id));

/** Take sold goods out of stock. The caller has locked the product and checked its quantity. */
async function takeStock(
  tx: Tx,
  actor: Actor,
  saleId: number,
  item: { productId: number; quantity: number; unitCost: number },
) {
  await tx
    .update(products)
    .set({ quantity: sql`${products.quantity} - ${item.quantity}`, lastSaleDate: new Date() })
    .where(and(eq(products.id, item.productId), eq(products.businessId, actor.businessId)));
  await tx.insert(stockMovements).values({
    businessId: actor.businessId,
    productId: item.productId,
    type: "out",
    quantity: item.quantity,
    unitCost: item.unitCost,
    reason: "sale",
    refId: saleId,
    createdBy: actor.id,
  });
}

/** Put a sale's stock back (cancelled or voided sale). */
async function returnStock(
  tx: Tx,
  actor: Actor,
  saleId: number,
  note = `Sale #${saleId} cancelled`,
) {
  for (const i of await linesOf(tx, saleId)) {
    if (!i.productId) continue;
    await tx
      .update(products)
      .set({ quantity: sql`${products.quantity} + ${i.quantity}` })
      .where(and(eq(products.id, i.productId), eq(products.businessId, actor.businessId)));
    await tx.insert(stockMovements).values({
      businessId: actor.businessId,
      productId: i.productId,
      type: "in",
      quantity: i.quantity,
      unitCost: i.unitCost,
      reason: "return",
      note,
      refId: saleId,
      createdBy: actor.id,
    });
  }
}

const closeOpenLinks = (tx: Tx, saleId: number) =>
  tx
    .update(payments)
    .set({ status: "failed" })
    .where(and(eq(payments.saleId, saleId), eq(payments.status, "pending")))
    .returning({ txRef: payments.txRef });

/** Latest still-open Chapa link of a sale, if any. */
async function openPaymentOf(saleId: number) {
  const [p] = await db
    .select()
    .from(payments)
    .where(and(eq(payments.saleId, saleId), eq(payments.status, "pending")))
    .orderBy(desc(payments.id))
    .limit(1);
  return p ?? null;
}

/**
 * Before cancelling or switching a pending sale, ask Chapa about every open
 * link: if the customer paid in the meantime, that wins. Returns whether a link
 * couldn't be checked; that must not leave the sale and its stock stuck.
 */
async function settleOpenLinks(saleId: number) {
  const open = await db
    .select({ txRef: payments.txRef })
    .from(payments)
    .where(and(eq(payments.saleId, saleId), eq(payments.status, "pending")));
  let unchecked = false;
  for (const p of open) {
    const check = await checkBeforeClosing(p.txRef);
    if (check === "paid")
      throw new AppError("The customer already paid this sale online — it's now marked paid.");
    if (check === "unchecked") unchecked = true;
  }
  return unchecked;
}

const smsText = (shop: string, amount: string, url: string) =>
  `${shop}: please pay ${amount} for your purchase. Pay online (telebirr, CBE Birr, card…) here: ${url}`;

/** Send (or resend) the payment SMS. Never throws: failures are stored on the sale. */
async function sendPaymentSms(saleId: number, checkoutUrl: string) {
  const [row] = await db
    .select({
      phone: sales.customerPhone,
      total: sales.total,
      shop: businesses.name,
      currency: businesses.currency,
    })
    .from(sales)
    .innerJoin(businesses, eq(businesses.id, sales.businessId))
    .where(eq(sales.id, saleId));
  try {
    if (!row?.phone) throw new AppError("No phone number on this sale.");
    const creds = await smsCredentials();
    const r = await sendSms(
      creds,
      row.phone,
      smsText(row.shop, formatMoney(row.total, row.currency), checkoutUrl),
    );
    await db
      .update(sales)
      .set({ smsError: null, smsSentAt: new Date() })
      .where(eq(sales.id, saleId));
    return { smsSent: true, simulated: r.simulated, smsError: null };
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).slice(0, 255);
    await db.update(sales).set({ smsError: msg }).where(eq(sales.id, saleId));
    return { smsSent: false, simulated: false, smsError: msg };
  }
}

// ---------------------------------------------------------------- checkout

export async function createSale(actor: Actor, data: CartSaleData) {
  const online = isOnline(data.paymentMethod);
  // Fail fast before touching stock if online payments can't work.
  if (online) await chapaSecretKey();

  // Merge repeated products so stock is checked once per product.
  const productQty = new Map<number, number>();
  const general: { amount: number; description: string }[] = [];
  for (const item of data.items) {
    if (item.productId != null)
      productQty.set(item.productId, (productQty.get(item.productId) ?? 0) + item.quantity);
    else if ("amount" in item) general.push({ amount: item.amount, description: item.description });
  }

  const categoryId = online ? null : await salesIncomeCategoryId(actor.businessId);

  // Any error below rolls the whole cart back.
  const { id, repeat } = await db.transaction(async (tx) => {
    // The same cart sent twice (double tap, lost reply) waits here, then finds
    // the first one instead of selling the goods again.
    if (data.clientKey) {
      await tx.execute(
        sql`select pg_advisory_xact_lock(${actor.businessId}, hashtext(${data.clientKey}))`,
      );
      const [first] = await tx
        .select()
        .from(sales)
        .where(and(eq(sales.businessId, actor.businessId), eq(sales.clientKey, data.clientKey)));
      if (first) return { id: first.id, repeat: first };
    }

    // Lock the products first (always in id order, so two carts can't deadlock):
    // a sale racing for the same items waits here and then sees the new stock.
    const rows =
      productQty.size > 0
        ? await tx
            .select({
              id: products.id,
              name: products.name,
              price: products.sellingPrice,
              cost: products.costPrice,
              quantity: products.quantity,
            })
            .from(products)
            .where(
              and(
                eq(products.businessId, actor.businessId),
                inArray(products.id, [...productQty.keys()]),
              ),
            )
            .orderBy(asc(products.id))
            .for("no key update")
        : [];

    const lines: Line[] = [];
    for (const [productId, quantity] of productQty) {
      const p = rows.find((r) => r.id === productId);
      if (!p) notFound("Product");
      if (p.quantity < quantity)
        throw new AppError(`Insufficient stock: only ${p.quantity} ${p.name} left.`);
      lines.push({
        productId,
        description: p.name,
        quantity,
        unitPrice: p.price,
        unitCost: p.cost,
        lineTotal: p.price * quantity,
      });
    }
    for (const g of general)
      lines.push({
        productId: null,
        description: g.description,
        quantity: 1,
        unitPrice: g.amount,
        unitCost: 0,
        lineTotal: g.amount,
      });

    const total = lines.reduce((sum, l) => sum + l.lineTotal, 0);
    if (total <= 0) throw new AppError("The sale total must be more than zero.");

    const [sale] = await tx
      .insert(sales)
      .values({
        businessId: actor.businessId,
        date: todayISO(),
        total,
        paymentMethod: data.paymentMethod,
        status: online ? "pending" : "paid",
        customerPhone: online ? (data.customerPhone ?? null) : null,
        paidAt: online ? null : new Date(),
        clientKey: data.clientKey ?? null,
        createdBy: actor.id,
      })
      .returning({ id: sales.id });
    await tx.insert(saleItems).values(lines.map((l) => ({ ...l, saleId: sale.id })));
    for (const { productId, quantity, unitCost } of lines)
      if (productId) await takeStock(tx, actor, sale.id, { productId, quantity, unitCost });
    if (categoryId != null)
      await writeRevenues(
        tx,
        { businessId: actor.businessId, createdBy: actor.id },
        sale.id,
        lines,
        data.paymentMethod,
        categoryId,
      );
    return { id: sale.id, repeat: null };
  });

  if (repeat)
    return {
      id,
      status: repeat.status,
      smsSent: repeat.smsSentAt != null,
      smsError: repeat.smsError,
      simulated: false,
    };

  if (!online) return { id, status: "paid" as const, smsSent: false, smsError: null };

  // Payment link: if Chapa refuses, undo the sale so stock isn't stuck.
  let link: Awaited<ReturnType<typeof createSalePaymentLink>>;
  try {
    link = await createSalePaymentLink(actor, id);
  } catch (err) {
    await db.transaction(async (tx) => {
      if (!(await lockPending(tx, id))) return;
      await returnStock(tx, actor, id);
      // free the key: trying the same cart again must create a new sale
      await tx.update(sales).set({ status: "cancelled", clientKey: null }).where(eq(sales.id, id));
    });
    throw err;
  }
  const sms = await sendPaymentSms(id, link.checkoutUrl);
  return { id, status: "pending" as const, checkoutUrl: link.checkoutUrl, ...sms };
}

/**
 * Called by confirmPayment once Chapa says a sale's link was paid.
 * Runs in the caller's transaction, so the payment and the sale settle together.
 * Returns false if the sale was no longer pending.
 */
export async function markSalePaid(tx: Tx, saleId: number): Promise<boolean> {
  const s = await lockPending(tx, saleId);
  if (!s) return false; // settled concurrently
  const categoryId = await salesIncomeCategoryId(s.businessId, tx);
  await tx.update(sales).set({ status: "paid", paidAt: new Date() }).where(eq(sales.id, saleId));
  await writeRevenues(
    tx,
    s,
    saleId,
    await linesOf(tx, saleId),
    s.paymentMethod as SalePaymentMethod,
    categoryId,
  );
  return true;
}

/**
 * Undo a paid sale: remove its revenue and either put the goods back or count
 * them as a loss. An online payment is refunded in Chapa by the owner; here it
 * is marked refunded.
 */
export async function voidSale(
  actor: Actor,
  saleId: number,
  data: { reason: string; returnStock: boolean },
) {
  requireOwner(actor);
  return db.transaction(async (tx) => {
    const [s] = await tx
      .select()
      .from(sales)
      .where(and(eq(sales.id, saleId), eq(sales.businessId, actor.businessId)))
      .for("update");
    if (!s) notFound("Sale");
    if (s.status !== "paid") throw new AppError("Only paid sales can be voided.");
    const note = `Sale #${s.id} voided: ${data.reason}`;
    await tx.delete(revenues).where(eq(revenues.saleId, s.id));
    if (data.returnStock) await returnStock(tx, actor, s.id, note);
    else
      for (const l of await linesOf(tx, s.id))
        if (l.productId)
          await writeOffGoods(tx, actor, {
            productId: l.productId,
            quantity: l.quantity,
            cost: l.unitCost * l.quantity,
            note,
            refId: s.id,
          });
    await tx.update(sales).set({ status: "refunded" }).where(eq(sales.id, s.id));
    // On a cash sale, a paid link is a late double payment that still has to be refunded.
    if (isOnline(s.paymentMethod as SalePaymentMethod))
      await tx
        .update(payments)
        .set({ status: "refunded" })
        .where(and(eq(payments.saleId, s.id), eq(payments.status, "success")));
    return { id: s.id, total: s.total, paymentMethod: s.paymentMethod };
  });
}

// ---------------------------------------------------------------- pending sale actions

export async function resendSaleSms(actor: Actor, saleId: number, phone?: string) {
  const s = await getOwnSale(actor.businessId, saleId);
  if (s.status !== "pending") throw new AppError("This sale isn't waiting for payment.");
  if (phone) await db.update(sales).set({ customerPhone: phone }).where(eq(sales.id, s.id));
  const open = await openPaymentOf(s.id);
  const url = open?.checkoutUrl ?? (await createSalePaymentLink(actor, s.id)).checkoutUrl;
  return sendPaymentSms(s.id, url);
}

export async function checkSalePayment(actor: Actor, saleId: number) {
  const s = await getOwnSale(actor.businessId, saleId);
  if (s.status !== "pending") return { status: s.status };
  const open = await db
    .select({ txRef: payments.txRef })
    .from(payments)
    .where(and(eq(payments.saleId, s.id), eq(payments.status, "pending")));
  for (const p of open) await confirmPayment(p.txRef, "owner");
  const [now] = await db.select({ status: sales.status }).from(sales).where(eq(sales.id, s.id));
  return { status: now.status };
}

/** Customer won't pay: cancel the link(s) and return the stock. */
export async function cancelSale(actor: Actor, saleId: number) {
  const s = await getOwnSale(actor.businessId, saleId);
  if (s.status !== "pending") throw new AppError("Only unpaid sales can be cancelled.");
  const unchecked = await settleOpenLinks(s.id);
  const closed = await db.transaction(async (tx) => {
    if (!(await lockPending(tx, s.id))) throw new AppError("This sale was just paid.");
    const links = await closeOpenLinks(tx, s.id);
    await returnStock(tx, actor, s.id);
    await tx.update(sales).set({ status: "cancelled" }).where(eq(sales.id, s.id));
    return links;
  });
  await expireLinks(closed.map((x) => x.txRef));
  return { unchecked };
}

/** Customer paid cash instead: close the link(s) and record a cash sale. */
export async function switchSaleToCash(actor: Actor, saleId: number) {
  const s = await getOwnSale(actor.businessId, saleId);
  if (s.status !== "pending") throw new AppError("Only unpaid sales can be switched to cash.");
  const unchecked = await settleOpenLinks(s.id);
  const categoryId = await salesIncomeCategoryId(s.businessId);
  const closed = await db.transaction(async (tx) => {
    if (!(await lockPending(tx, s.id))) throw new AppError("This sale was just paid.");
    const links = await closeOpenLinks(tx, s.id);
    await tx
      .update(sales)
      .set({ status: "paid", paymentMethod: "cash", paidAt: new Date() })
      .where(eq(sales.id, s.id));
    await writeRevenues(tx, s, s.id, await linesOf(tx, s.id), "cash", categoryId);
    return links;
  });
  await expireLinks(closed.map((x) => x.txRef));
  return { unchecked };
}

// ---------------------------------------------------------------- listing

const saleColumns = {
  id: sales.id,
  date: sales.date,
  total: sales.total,
  paymentMethod: sales.paymentMethod,
  status: sales.status,
  customerPhone: sales.customerPhone,
  smsError: sales.smsError,
  smsSentAt: sales.smsSentAt,
  paidAt: sales.paidAt,
  createdAt: sales.createdAt,
  createdByName: user.name,
};

async function withItems<T extends { id: number }>(rows: T[]) {
  const items = rows.length
    ? await db
        .select({
          saleId: saleItems.saleId,
          description: saleItems.description,
          quantity: saleItems.quantity,
          productId: saleItems.productId,
          lineTotal: saleItems.lineTotal,
        })
        .from(saleItems)
        .where(
          inArray(
            saleItems.saleId,
            rows.map((r) => r.id),
          ),
        )
        .orderBy(saleItems.id)
    : [];
  return rows.map((r) => ({ ...r, items: items.filter((i) => i.saleId === r.id) }));
}

/**
 * Today's sales, earlier ones whose money came in today, and any still unpaid.
 * Matches the revenue, which is dated on the day of payment.
 */
export async function listCashierSales(actor: Actor) {
  const today = todayISO();
  const where = and(
    eq(sales.businessId, actor.businessId),
    or(
      eq(sales.date, today),
      sql`${localDate(sales.paidAt)} = ${today}`,
      eq(sales.status, "pending"),
    ),
  );
  const [rows, [totals]] = await Promise.all([
    db
      .select(saleColumns)
      .from(sales)
      .leftJoin(user, eq(user.id, sales.createdBy))
      .where(where)
      .orderBy(desc(sales.id))
      .limit(300),
    // summed in SQL: a busy day can have more sales than the list shows
    db
      .select({
        paid: sql<number>`coalesce(sum(${sales.total}) filter (where ${sales.status} = 'paid'), 0)`.mapWith(
          Number,
        ),
        pending:
          sql<number>`coalesce(sum(${sales.total}) filter (where ${sales.status} = 'pending'), 0)`.mapWith(
            Number,
          ),
      })
      .from(sales)
      .where(where),
  ]);
  return {
    sales: await withItems(rows),
    total: totals?.paid ?? 0,
    pendingTotal: totals?.pending ?? 0,
  };
}

export const SALES_PAGE_SIZE = 50;

/** Every sale of the shop, newest first (owner). `id` shows just that sale. */
export async function listSalesHistory(actor: Actor, f: SalesFilters) {
  requireOwner(actor);
  const page = f.page ?? 1;
  const where = and(
    eq(sales.businessId, actor.businessId),
    ...(f.id
      ? [eq(sales.id, f.id)]
      : [
          f.from ? gte(sales.date, f.from) : undefined,
          f.to ? lte(sales.date, f.to) : undefined,
          f.status ? eq(sales.status, f.status) : undefined,
        ]),
  );
  const [rows, [totals]] = await Promise.all([
    db
      .select(saleColumns)
      .from(sales)
      .leftJoin(user, eq(user.id, sales.createdBy))
      .where(where)
      .orderBy(desc(sales.date), desc(sales.id))
      .limit(SALES_PAGE_SIZE + 1)
      .offset((page - 1) * SALES_PAGE_SIZE),
    db
      .select({
        count: sql<number>`count(*)`.mapWith(Number),
        paid: sql<number>`coalesce(sum(${sales.total}) filter (where ${sales.status} = 'paid'), 0)`.mapWith(
          Number,
        ),
      })
      .from(sales)
      .where(where),
  ]);
  return {
    sales: await withItems(rows.slice(0, SALES_PAGE_SIZE)),
    hasMore: rows.length > SALES_PAGE_SIZE,
    count: totals?.count ?? 0,
    total: totals?.paid ?? 0,
  };
}
