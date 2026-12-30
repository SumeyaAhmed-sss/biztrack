import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { logActivity } from "./activity";
import { actorOf, businessMiddleware, ownerMiddleware } from "./middleware";
import * as sales from "./services/sales";
import { listSaleProducts } from "./services/transactions";
import {
  cartSaleSchema,
  phoneSchema,
  salesFiltersSchema,
  voidSaleSchema,
} from "./transactions.schemas";

const idSchema = z.object({ id: z.number().int().positive() });

// ---------------------------------------------------------------- cashier (owner + cashier)

export const getCashierPageFn = createServerFn({ method: "GET" })
  .middleware([businessMiddleware])
  .handler(async ({ context }) => {
    const actor = actorOf(context);
    const [list, stock] = await Promise.all([
      sales.listCashierSales(actor),
      listSaleProducts(actor),
    ]);
    return { ...list, ...stock };
  });

export const createSaleFn = createServerFn({ method: "POST" })
  .middleware([businessMiddleware])
  .validator(cartSaleSchema)
  .handler(async ({ data, context }) => {
    const r = await sales.createSale(actorOf(context), data);
    await logActivity(context.user, "sale.recorded", {
      id: r.id,
      method: data.paymentMethod,
      items: data.items.length,
      status: r.status,
    });
    return r;
  });

export const resendSaleSmsFn = createServerFn({ method: "POST" })
  .middleware([businessMiddleware])
  .validator(idSchema.extend({ phone: phoneSchema.optional() }))
  .handler(async ({ data, context }) => {
    const r = await sales.resendSaleSms(actorOf(context), data.id, data.phone);
    await logActivity(context.user, "sale.sms_resent", { id: data.id, sent: r.smsSent });
    return r;
  });

export const checkSalePaymentFn = createServerFn({ method: "POST" })
  .middleware([businessMiddleware])
  .validator(idSchema)
  .handler(({ data, context }) => sales.checkSalePayment(actorOf(context), data.id));

export const cancelSaleFn = createServerFn({ method: "POST" })
  .middleware([businessMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const r = await sales.cancelSale(actorOf(context), data.id);
    await logActivity(context.user, "sale.cancelled", { id: data.id });
    return r;
  });

export const listSalesHistoryFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(salesFiltersSchema)
  .handler(({ data, context }) => sales.listSalesHistory(actorOf(context), data));

/** Owner only: undo a paid sale. */
export const voidSaleFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(voidSaleSchema)
  .handler(async ({ data, context }) => {
    const { id, ...how } = data;
    const s = await sales.voidSale(actorOf(context), id, how);
    await logActivity(context.user, "sale.voided", { id, amount: s.total, ...how });
  });

export const switchSaleToCashFn = createServerFn({ method: "POST" })
  .middleware([businessMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const r = await sales.switchSaleToCash(actorOf(context), data.id);
    await logActivity(context.user, "sale.switched_to_cash", { id: data.id });
    return r;
  });
