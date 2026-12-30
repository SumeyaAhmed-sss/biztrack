import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { logActivity } from "./activity";
import {
  creditSaleSchema,
  customerSchema,
  deleteLoanSchema,
  paymentSchema,
} from "./credit.schemas";
import { actorOf, ownerMiddleware } from "./middleware";
import * as credit from "./services/credit";

const idSchema = z.object({ id: z.number().int().positive() });

export const listCustomersFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(z.object({ q: z.string().trim().max(100).optional() }))
  .handler(({ data, context }) => credit.listCustomers(actorOf(context), data.q || undefined));

export const getCustomerFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(({ data, context }) => credit.getCustomer(actorOf(context), data.id));

export const createCustomerFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(customerSchema)
  .handler(async ({ data, context }) => {
    const id = await credit.createCustomer(actorOf(context), data);
    await logActivity(context.user, "customer.created", { id, name: data.name });
    return { id };
  });

export const updateCustomerFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(customerSchema.extend(idSchema.shape))
  .handler(async ({ data, context }) => {
    const { id, ...values } = data;
    await credit.updateCustomer(actorOf(context), id, values);
    await logActivity(context.user, "customer.updated", { id, name: values.name });
  });

export const deleteCustomerFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const c = await credit.deleteCustomer(actorOf(context), data.id);
    await logActivity(context.user, c.archived ? "customer.archived" : "customer.deleted", {
      id: c.id,
      name: c.name,
    });
    return { archived: c.archived };
  });

export const createCreditSaleFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(creditSaleSchema)
  .handler(async ({ data, context }) => {
    const r = await credit.createCreditSale(actorOf(context), data);
    await logActivity(context.user, "credit.sale_created", {
      id: r.id,
      customerId: data.customerId,
      productId: data.productId,
      quantity: data.quantity,
      amount: data.amount,
      dueDate: data.dueDate,
    });
    return r;
  });

export const recordPaymentFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(paymentSchema)
  .handler(async ({ data, context }) => {
    const r = await credit.recordPayment(actorOf(context), data);
    await logActivity(context.user, "credit.payment_recorded", {
      creditSaleId: data.creditSaleId,
      amount: data.amount,
      method: data.method,
      remaining: r.remainingBalance,
    });
    return r;
  });

export const undoPaymentFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const r = await credit.undoPayment(actorOf(context), data.id);
    await logActivity(context.user, "credit.payment_undone", {
      creditSaleId: r.creditSaleId,
      amount: r.amount,
      remaining: r.remainingBalance,
    });
    return r;
  });

export const deleteLoanFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(deleteLoanSchema)
  .handler(async ({ data, context }) => {
    const loan = await credit.deleteLoan(actorOf(context), data);
    // reason is logged for audit (spec: deletion with reason logging)
    await logActivity(context.user, "credit.loan_deleted", {
      id: loan.id,
      amount: loan.amount,
      remaining: loan.remainingBalance,
      reason: data.reason,
      returnStock: data.returnStock,
    });
  });
