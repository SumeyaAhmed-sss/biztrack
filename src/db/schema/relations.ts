import { relations } from "drizzle-orm";

import { account, session, user } from "./auth.ts";
import { businesses } from "./business.ts";
import { creditPayments, creditSales, customers } from "./credit.ts";
import { products, stockMovements } from "./inventory.ts";
import { payments } from "./payments.ts";
import { saleItems, sales } from "./sales.ts";
import { categories, expenses, revenues } from "./transactions.ts";

export const businessRelations = relations(businesses, ({ many }) => ({
  users: many(user),
  categories: many(categories),
  products: many(products),
  customers: many(customers),
}));

export const userRelations = relations(user, ({ one, many }) => ({
  business: one(businesses, { fields: [user.businessId], references: [businesses.id] }),
  sessions: many(session),
  accounts: many(account),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.userId], references: [user.id] }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.userId], references: [user.id] }),
}));

export const categoryRelations = relations(categories, ({ many }) => ({
  expenses: many(expenses),
  revenues: many(revenues),
}));

export const expenseRelations = relations(expenses, ({ one }) => ({
  category: one(categories, { fields: [expenses.categoryId], references: [categories.id] }),
}));

export const revenueRelations = relations(revenues, ({ one }) => ({
  category: one(categories, { fields: [revenues.categoryId], references: [categories.id] }),
  product: one(products, { fields: [revenues.productId], references: [products.id] }),
  creditSale: one(creditSales, { fields: [revenues.creditSaleId], references: [creditSales.id] }),
  sale: one(sales, { fields: [revenues.saleId], references: [sales.id] }),
}));

export const productRelations = relations(products, ({ many }) => ({
  movements: many(stockMovements),
  creditSales: many(creditSales),
}));

export const stockMovementRelations = relations(stockMovements, ({ one }) => ({
  product: one(products, { fields: [stockMovements.productId], references: [products.id] }),
}));

export const customerRelations = relations(customers, ({ many }) => ({
  creditSales: many(creditSales),
}));

export const creditSaleRelations = relations(creditSales, ({ one, many }) => ({
  customer: one(customers, { fields: [creditSales.customerId], references: [customers.id] }),
  product: one(products, { fields: [creditSales.productId], references: [products.id] }),
  payments: many(creditPayments),
  onlinePayments: many(payments),
}));

export const creditPaymentRelations = relations(creditPayments, ({ one }) => ({
  creditSale: one(creditSales, {
    fields: [creditPayments.creditSaleId],
    references: [creditSales.id],
  }),
}));

export const paymentRelations = relations(payments, ({ one }) => ({
  creditSale: one(creditSales, { fields: [payments.creditSaleId], references: [creditSales.id] }),
  sale: one(sales, { fields: [payments.saleId], references: [sales.id] }),
}));

export const saleRelations = relations(sales, ({ many }) => ({
  items: many(saleItems),
  payments: many(payments),
  revenues: many(revenues),
}));

export const saleItemRelations = relations(saleItems, ({ one }) => ({
  sale: one(sales, { fields: [saleItems.saleId], references: [sales.id] }),
  product: one(products, { fields: [saleItems.productId], references: [products.id] }),
}));
