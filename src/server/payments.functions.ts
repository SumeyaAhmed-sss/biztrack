import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { logActivity } from "./activity";
import { actorOf, ownerMiddleware } from "./middleware";
import * as pay from "./services/payments";
import { amountSchema } from "./transactions.schemas";

const idSchema = z.object({ id: z.number().int().positive() });

/** Owners only learn whether online payments are available (keys are admin-managed). */
export const getChapaStatusFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .handler(() => pay.chapaStatus());

export const createPaymentLinkFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(
    z.object({ creditSaleId: z.number().int().positive(), amount: amountSchema.optional() }),
  )
  .handler(async ({ data, context }) => {
    const r = await pay.createPaymentLink(actorOf(context), data);
    await logActivity(context.user, "payment.link_created", {
      paymentId: r.id,
      creditSaleId: data.creditSaleId,
      amount: r.amount,
    });
    return r;
  });

export const emailPaymentLinkFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema.extend({ to: z.string().trim().email().optional() }))
  .handler(async ({ data, context }) => {
    const r = await pay.emailPaymentLink(actorOf(context), data.id, data.to);
    await logActivity(context.user, "payment.link_emailed", { paymentId: data.id });
    return r;
  });

export const checkPaymentFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(({ data, context }) => pay.checkPayment(actorOf(context), data.id));

export const cancelPaymentLinkFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const r = await pay.cancelPaymentLink(actorOf(context), data.id);
    await logActivity(context.user, "payment.link_cancelled", { paymentId: data.id });
    return r;
  });

export const markRefundedFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(
    idSchema.extend({ returnStock: z.boolean().optional(), extraOnly: z.boolean().optional() }),
  )
  .handler(async ({ data, context }) => {
    const p = await pay.markRefunded(actorOf(context), data.id, {
      returnStock: data.returnStock,
      extraOnly: data.extraOnly,
    });
    await logActivity(context.user, "payment.marked_refunded", {
      paymentId: p.id,
      amount: p.amount,
      returnStock: data.returnStock,
    });
  });

export const listPaymentsFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(z.object({ creditSaleId: z.number().int().positive().optional() }))
  .handler(({ data, context }) => pay.listPayments(actorOf(context), data.creditSaleId));

/** Public (no sign-in): the customer's return page after paying on Chapa. */
export const getPublicPaymentFn = createServerFn({ method: "GET" })
  .validator(z.object({ txRef: z.string().max(64) }))
  .handler(({ data }) => pay.publicPaymentStatus(data.txRef));
