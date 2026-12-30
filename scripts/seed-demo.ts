/**
 * Demo business with ~60 days of realistic data, for trying the app.
 *   pnpm db:seed:demo      → the database in DATABASE_URL (.env.local)
 * Re-running deletes and recreates ONLY the demo business (matched by the
 * demo owner's email). Logins come from DEMO_* in .env.local / .env.example.
 */
import { addDays, format, parseISO } from "date-fns";
import { eq } from "drizzle-orm";

import { db, pool } from "../src/db/index.ts";
import {
  PREDEFINED_CATEGORIES,
  account,
  activityLogs,
  alerts,
  payments,
  businesses,
  categories,
  creditPayments,
  creditSales,
  customers,
  equityEntries,
  expenses,
  products,
  recurringExpenses,
  revenues,
  stockMovements,
  supplierPayments,
  supplierPurchases,
  suppliers,
  user,
} from "../src/db/schema/index.ts";
import { todayISO } from "../src/domain/dates.ts";
import { hashPassword } from "../src/server/password.ts";
import { syncAlerts } from "../src/server/services/alerts.ts";

const OWNER_EMAIL = (process.env.DEMO_OWNER_EMAIL ?? "demo-owner@biztrack.test").toLowerCase();
const OWNER_PASSWORD = process.env.DEMO_OWNER_PASSWORD;
const CASHIER_EMAIL = (
  process.env.DEMO_CASHIER_EMAIL ?? "demo-cashier@biztrack.test"
).toLowerCase();
const CASHIER_PASSWORD = process.env.DEMO_CASHIER_PASSWORD;
if (
  !OWNER_PASSWORD ||
  !CASHIER_PASSWORD ||
  OWNER_PASSWORD.length < 8 ||
  CASHIER_PASSWORD.length < 8
)
  throw new Error(
    "Set DEMO_OWNER_PASSWORD and DEMO_CASHIER_PASSWORD (8+ chars) in .env.local — see .env.example",
  );

const DAYS = 60;
const today = todayISO();
const day = (offset: number) => format(addDays(parseISO(today), offset), "yyyy-MM-dd");
/** A timestamp on a given day (Addis 10:00–19:00 ≈ 07:00–16:00 UTC). */
const at = (date: string, hourUtc = 9) =>
  new Date(`${date}T${String(hourUtc).padStart(2, "0")}:15:00Z`);

// Deterministic pseudo-random so every reseed looks the same.
let seed = 42;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2 ** 31;
  return seed / 2 ** 31;
};
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
const between = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));

// ---------------------------------------------------------------- reset

const [existing] = await db
  .select({ businessId: user.businessId })
  .from(user)
  .where(eq(user.email, OWNER_EMAIL));
if (existing?.businessId) {
  // Delete children first: some FKs (e.g. revenues → categories) don't cascade.
  const b = existing.businessId;
  await db.transaction(async (tx) => {
    for (const table of [
      supplierPayments,
      supplierPurchases,
      suppliers,
      stockMovements,
      creditPayments,
      payments,
      alerts,
      activityLogs,
      revenues,
      expenses,
      recurringExpenses,
      equityEntries,
      creditSales,
      customers,
      products,
      categories,
    ])
      await tx.delete(table).where(eq(table.businessId, b));
    await tx.delete(user).where(eq(user.businessId, b)); // sessions/accounts cascade
    await tx.delete(businesses).where(eq(businesses.id, b));
  });
  console.info("Removed previous demo business.");
}
for (const email of [OWNER_EMAIL, CASHIER_EMAIL])
  await db.delete(user).where(eq(user.email, email));

// ---------------------------------------------------------------- business & users

const [biz] = await db
  .insert(businesses)
  .values({ name: "Dire Dawa Mini Market", currency: "ETB", createdAt: at(day(-DAYS - 5)) })
  .returning({ id: businesses.id });
const businessId = biz.id;

async function makeUser(
  email: string,
  name: string,
  role: "owner" | "cashier",
  password: string,
  phone: string,
) {
  const id = crypto.randomUUID();
  await db.insert(user).values({
    id,
    email,
    name,
    role,
    businessId,
    phone,
    emailVerified: true,
    createdAt: at(day(-DAYS - 5)),
    lastActiveAt: new Date(),
  });
  await db.insert(account).values({
    id: crypto.randomUUID(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await hashPassword(password),
  });
  return id;
}
const ownerId = await makeUser(OWNER_EMAIL, "Hanna Tesfaye", "owner", OWNER_PASSWORD, "0911234567");
const cashierId = await makeUser(
  CASHIER_EMAIL,
  "Dawit Alemu",
  "cashier",
  CASHIER_PASSWORD,
  "0922345678",
);

await db
  .insert(categories)
  .values([
    ...PREDEFINED_CATEGORIES.map((c) => ({ ...c, businessId, isPredefined: true })),
    { businessId, name: "Packaging", type: "expense" as const },
    { businessId, name: "Delivery service", type: "revenue" as const },
  ]);
const cats = await db.select().from(categories).where(eq(categories.businessId, businessId));
const cat = (name: string) => {
  const c = cats.find((x) => x.name === name);
  if (!c) throw new Error(`missing category ${name}`);
  return c.id;
};

// ---------------------------------------------------------------- products

type P = {
  name: string;
  cost: number;
  price: number;
  finalQty: number;
  low: number;
  perDay: [number, number];
  expiry?: string;
  stagnant?: boolean;
};
const catalog: P[] = [
  { name: "Sugar 1kg", cost: 9_500, price: 11_000, finalQty: 34, low: 10, perDay: [2, 6] },
  { name: "Rice 5kg", cost: 52_000, price: 60_000, finalQty: 12, low: 5, perDay: [0, 2] },
  { name: "Cooking Oil 3L", cost: 68_000, price: 78_000, finalQty: 4, low: 5, perDay: [1, 3] }, // low stock
  { name: "Teff Flour 5kg", cost: 55_000, price: 65_000, finalQty: 18, low: 6, perDay: [0, 2] },
  { name: "Pasta 500g", cost: 4_000, price: 5_000, finalQty: 60, low: 15, perDay: [3, 9] },
  { name: "Coffee 500g", cost: 26_000, price: 32_000, finalQty: 22, low: 6, perDay: [1, 3] },
  { name: "Laundry Soap", cost: 2_500, price: 3_500, finalQty: 45, low: 12, perDay: [2, 5] },
  {
    name: "Fresh Milk 1L",
    cost: 5_500,
    price: 7_000,
    finalQty: 9,
    low: 6,
    perDay: [2, 6],
    expiry: day(4),
  }, // expiring
  { name: "Eggs (tray of 30)", cost: 21_000, price: 25_000, finalQty: 0, low: 3, perDay: [0, 2] }, // out of stock
  {
    name: "AA Batteries (4 pack)",
    cost: 12_000,
    price: 15_000,
    finalQty: 24,
    low: 5,
    perDay: [0, 0],
    stagnant: true,
  },
];

type SaleRow = {
  productIdx: number;
  qty: number;
  date: string;
  by: string;
  method: "cash" | "telebirr" | "bank_transfer";
};
const sales: SaleRow[] = [];
for (let d = -DAYS + 1; d <= 0; d++) {
  const date = day(d);
  catalog.forEach((p, idx) => {
    if (p.stagnant || (p.finalQty === 0 && d > -3)) return; // eggs ran out 3 days ago
    const n = between(p.perDay[0], p.perDay[1]) + (new Date(date).getDay() === 6 ? 1 : 0); // busier Saturdays
    if (n <= 0) return;
    sales.push({
      productIdx: idx,
      qty: n,
      date,
      by: rand() < 0.45 ? cashierId : ownerId,
      method: pick(["cash", "cash", "cash", "telebirr", "telebirr", "bank_transfer"]),
    });
  });
}

const creditQty: Record<number, number> = { 1: 2, 3: 1, 5: 3, 2: 1 }; // productIdx → qty sold on credit (below)
const productIds: number[] = [];
const [wholesaler] = await db
  .insert(suppliers)
  .values([
    {
      businessId,
      name: "Kezira Wholesale",
      phone: "0915667788",
      email: "orders@kezira.example.com",
      address: "Kezira, Dire Dawa",
      registeredAt: at(day(-50)),
    },
    {
      businessId,
      name: "Haile Coffee Traders",
      phone: "0925778899",
      address: "Harar Road, Dire Dawa",
      registeredAt: at(day(-50)),
    },
  ])
  .returning({ id: suppliers.id });
/** Products whose last delivery is still owed to the wholesaler → days until due. */
const unpaidDelivery: Record<number, number> = { 1: 2, 4: -3 };
for (const [idx, p] of catalog.entries()) {
  const sold =
    sales.filter((s) => s.productIdx === idx).reduce((t, s) => t + s.qty, 0) +
    (creditQty[idx] ?? 0);
  const restock = p.stagnant ? 0 : Math.round(sold * 0.6); // a mid-period delivery
  const opening = p.finalQty + sold - restock;
  const lastSale = sales.filter((s) => s.productIdx === idx).at(-1)?.date;
  const restocks = (
    [
      [day(-40), Math.ceil(restock / 2)],
      [day(-10), Math.floor(restock / 2)],
    ] as const
  ).filter(([, qty]) => qty > 0);
  const [row] = await db
    .insert(products)
    .values({
      businessId,
      name: p.name,
      quantity: p.finalQty,
      costPrice: p.cost,
      sellingPrice: p.price,
      lowStockThreshold: p.low,
      expiryDate: p.expiry ?? null,
      lastSaleDate: lastSale ? at(lastSale, 15) : null,
      createdAt: at(day(p.stagnant ? -52 : -DAYS)),
    })
    .returning({ id: products.id });
  await db.insert(stockMovements).values({
    businessId,
    productId: row.id,
    type: "in",
    quantity: opening,
    unitCost: p.cost,
    reason: "purchase",
    note: "Opening stock",
    createdBy: ownerId,
    createdAt: at(day(p.stagnant ? -52 : -DAYS), 6),
  });
  // two deliveries from the wholesaler, ~40 and ~10 days ago
  for (const [restockDay, qty] of restocks) {
    const dueIn = restockDay === day(-10) ? unpaidDelivery[idx] : undefined;
    const amount = qty * p.cost;
    const [purchase] = await db
      .insert(supplierPurchases)
      .values({
        businessId,
        supplierId: wholesaler.id,
        productId: row.id,
        quantity: qty,
        amount,
        remainingBalance: dueIn == null ? 0 : amount,
        date: restockDay,
        dueDate: dueIn == null ? null : day(dueIn),
        createdBy: ownerId,
        createdAt: at(restockDay, 6),
      })
      .returning({ id: supplierPurchases.id });
    await db.insert(stockMovements).values({
      businessId,
      productId: row.id,
      type: "in",
      quantity: qty,
      unitCost: p.cost,
      reason: "purchase",
      note: "Kezira Wholesale",
      createdBy: ownerId,
      createdAt: at(restockDay, 6),
    });
    if (dueIn != null) continue;
    const [e] = await db
      .insert(expenses)
      .values({
        businessId,
        amount,
        date: restockDay,
        categoryId: cat("Inventory Purchase"),
        description: `Stock in: ${qty} × ${p.name} — Kezira Wholesale`,
        paymentMethod: "bank_transfer",
        isStockPurchase: true,
        createdBy: ownerId,
        createdAt: at(restockDay, 6),
      })
      .returning({ id: expenses.id });
    await db.insert(supplierPayments).values({
      businessId,
      purchaseId: purchase.id,
      expenseId: e.id,
      amount,
      date: restockDay,
      method: "bank_transfer",
      createdBy: ownerId,
      createdAt: at(restockDay, 6),
    });
  }
  productIds.push(row.id);
}

// ---------------------------------------------------------------- sales (revenue)

const salesIncome = cat("Sales Income");
const saleTime = (i: number) => at(sales[i].date, 7 + (i % 9));
// Postgres returns multi-row inserts in the order the rows were given.
const revenueIds = await db
  .insert(revenues)
  .values(
    sales.map((s, i) => ({
      businessId,
      amount: s.qty * catalog[s.productIdx].price,
      date: s.date,
      categoryId: salesIncome,
      source: "Shop sales",
      paymentMethod: s.method,
      productId: productIds[s.productIdx],
      quantity: s.qty,
      cost: s.qty * catalog[s.productIdx].cost,
      createdBy: s.by,
      createdAt: saleTime(i),
    })),
  )
  .returning({ id: revenues.id });
await db.insert(stockMovements).values(
  sales.map((s, i) => ({
    businessId,
    productId: productIds[s.productIdx],
    type: "out" as const,
    quantity: s.qty,
    unitCost: catalog[s.productIdx].cost,
    reason: "sale" as const,
    refId: revenueIds[i].id,
    createdBy: s.by,
    createdAt: saleTime(i),
  })),
);
// a few delivery-service revenues
await db.insert(revenues).values(
  [-40, -26, -12, -5].map((d) => ({
    businessId,
    amount: between(300, 800) * 100,
    date: day(d),
    categoryId: cat("Delivery service"),
    source: "Delivery",
    description: "Home delivery fees",
    paymentMethod: "telebirr" as const,
    createdBy: ownerId,
    createdAt: at(day(d), 14),
  })),
);

// ---------------------------------------------------------------- expenses

const exp = (
  offset: number,
  amount: number,
  category: string,
  description: string,
  method: "cash" | "telebirr" | "bank_transfer" = "cash",
) => ({
  businessId,
  amount,
  date: day(offset),
  categoryId: cat(category),
  description,
  paymentMethod: method,
  createdBy: ownerId,
  createdAt: at(day(offset), 8),
});
const expenseRows = [
  exp(-58, 450_000, "Rent", "Shop rent", "bank_transfer"),
  exp(-28, 450_000, "Rent", "Shop rent", "bank_transfer"),
  exp(-55, 120_000, "Wages", "Helper salary"),
  exp(-25, 120_000, "Wages", "Helper salary"),
  exp(-50, 38_500, "Utilities", "Electricity (EEU)", "telebirr"),
  exp(-20, 41_200, "Utilities", "Electricity (EEU)", "telebirr"),
  exp(-45, 9_900, "Utilities", "Water bill", "telebirr"),
  exp(-15, 9_900, "Utilities", "Water bill", "telebirr"),
  exp(-33, 18_000, "Packaging", "Plastic bags (1000)"),
  exp(-8, 6_500, "Packaging", "Paper wrap"),
];
for (let w = -DAYS + 3; w <= 0; w += 7)
  expenseRows.push(exp(w, between(80, 160) * 100, "Transport", "Bajaj to market"));
await db.insert(expenses).values(expenseRows);

await db.insert(equityEntries).values([
  {
    businessId,
    type: "contribution",
    amount: 5_000_000,
    date: day(-DAYS - 5),
    note: "Starting capital",
    createdBy: ownerId,
  },
  {
    businessId,
    type: "drawing",
    amount: 300_000,
    date: day(-14),
    note: "Family expenses",
    createdBy: ownerId,
  },
]);

// ---------------------------------------------------------------- customers & credit

async function customer(name: string, phone: string, email: string | null, address: string) {
  const [c] = await db
    .insert(customers)
    .values({ businessId, name, phone, email, address, registeredAt: at(day(-50)) })
    .returning({ id: customers.id });
  return c.id;
}
async function loan(
  customerId: number,
  productIdx: number,
  qty: number,
  takenDay: number,
  dueDay: number,
  payments: [number, number][],
) {
  const amount = qty * catalog[productIdx].price;
  const paid = payments.reduce((t, [, a]) => t + a, 0);
  const remaining = amount - paid;
  const status =
    remaining <= 0 ? "paid" : dueDay < 0 ? "overdue" : paid > 0 ? "partial" : "pending";
  const [{ id: creditSaleId }] = await db
    .insert(creditSales)
    .values({
      businessId,
      customerId,
      productId: productIds[productIdx],
      quantity: qty,
      amount,
      remainingBalance: remaining,
      cost: qty * catalog[productIdx].cost,
      dueDate: day(dueDay),
      status,
      createdBy: ownerId,
      createdAt: at(day(takenDay), 10),
    })
    .returning({ id: creditSales.id });
  await db.insert(stockMovements).values({
    businessId,
    productId: productIds[productIdx],
    type: "out",
    quantity: qty,
    unitCost: catalog[productIdx].cost,
    reason: "credit_sale",
    note: "Credit sale",
    refId: creditSaleId,
    createdBy: ownerId,
    createdAt: at(day(takenDay), 10),
  });
  for (const [payDay, amt] of payments) {
    await db.insert(revenues).values({
      businessId,
      amount: amt,
      date: day(payDay),
      categoryId: salesIncome,
      source: "Credit payment",
      description: "Payment on credit",
      paymentMethod: "cash",
      creditSaleId,
      cost: Math.floor((amt * qty * catalog[productIdx].cost) / amount),
      createdBy: ownerId,
      createdAt: at(day(payDay), 11),
    });
    await db.insert(creditPayments).values({
      businessId,
      creditSaleId,
      amount: amt,
      date: day(payDay),
      method: "cash",
      createdBy: ownerId,
      createdAt: at(day(payDay), 11),
    });
  }
}
const almaz = await customer(
  "Almaz Bekele",
  "0911223344",
  "almaz@example.com",
  "Kezira, Dire Dawa",
);
const kebede = await customer("Kebede Girma", "0933445566", null, "Sabian, Dire Dawa");
const meron = await customer(
  "Meron Hailu",
  "0944556677",
  "meron@example.com",
  "Legehare, Dire Dawa",
);
const yonas = await customer("Yonas Abebe", "0955667788", null, "Ganda Kore, Dire Dawa");
await loan(almaz, 1, 2, -40, -26, [
  [-30, 60_000],
  [-27, 60_000],
]); // paid on time
await loan(kebede, 3, 1, -35, -6, [[-20, 20_000]]); // overdue, partly paid
await loan(meron, 5, 3, -10, 2, []); // due in 2 days
await loan(yonas, 2, 1, -5, 12, [[-2, 30_000]]); // partly paid, not due

// ---------------------------------------------------------------- recurring bills

await db.insert(recurringExpenses).values([
  {
    businessId,
    name: "Shop rent",
    amount: 450_000,
    categoryId: cat("Rent"),
    recurrence: "monthly",
    nextDueDate: day(2),
    anchorDay: parseISO(day(2)).getDate(),
  },
  {
    businessId,
    name: "Helper salary",
    amount: 120_000,
    categoryId: cat("Wages"),
    recurrence: "monthly",
    nextDueDate: day(5),
    anchorDay: parseISO(day(5)).getDate(),
  },
  {
    businessId,
    name: "Bajaj to market",
    amount: 12_000,
    categoryId: cat("Transport"),
    recurrence: "weekly",
    nextDueDate: day(6),
  },
]);

// ---------------------------------------------------------------- alerts (shown in the bell)

const job = await syncAlerts(businessId);
console.info(`\nDemo business ready: Dire Dawa Mini Market (id ${businessId})`);
console.info(
  `  ${sales.length} sales over ${DAYS} days, ${expenseRows.length} expenses, 4 credit customers`,
);
console.info(
  `  ${job.created} alerts created. Owner: ${OWNER_EMAIL} · Cashier: ${CASHIER_EMAIL} (passwords in .env.local)`,
);
console.info("  Sign in at /login\n");
await pool.end();
