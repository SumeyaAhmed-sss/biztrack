import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { logActivity } from "./activity";
import { actorOf, ownerMiddleware } from "./middleware";
import * as suppliers from "./services/suppliers";
import { deleteReceipt } from "./storage";
import { supplierPaymentSchema, supplierSchema } from "./supplier.schemas";

const idSchema = z.object({ id: z.number().int().positive() });

export const listSuppliersFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .handler(({ context }) => suppliers.listSuppliers(actorOf(context)));

export const getSupplierFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(({ data, context }) => suppliers.getSupplier(actorOf(context), data.id));

export const createSupplierFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(supplierSchema)
  .handler(async ({ data, context }) => {
    const id = await suppliers.createSupplier(actorOf(context), data);
    await logActivity(context.user, "supplier.created", { id, name: data.name });
    return { id };
  });

export const updateSupplierFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(supplierSchema.extend(idSchema.shape))
  .handler(async ({ data, context }) => {
    const { id, ...values } = data;
    await suppliers.updateSupplier(actorOf(context), id, values);
    await logActivity(context.user, "supplier.updated", { id, name: values.name });
  });

export const deleteSupplierFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const s = await suppliers.deleteSupplier(actorOf(context), data.id);
    await logActivity(context.user, s.archived ? "supplier.archived" : "supplier.deleted", {
      id: s.id,
      name: s.name,
    });
    return { archived: s.archived };
  });

export const paySupplierFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(supplierPaymentSchema)
  .handler(async ({ data, context }) => {
    const r = await suppliers.paySupplier(actorOf(context), data);
    await logActivity(context.user, "supplier.payment_recorded", {
      purchaseId: data.purchaseId,
      amount: data.amount,
      method: data.method,
      remaining: r.remainingBalance,
    });
    return r;
  });

export const cancelPurchaseFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const { purchase, receipts } = await suppliers.cancelPurchase(actorOf(context), data.id);
    for (const path of receipts) await deleteReceipt(path);
    await logActivity(context.user, "supplier.purchase_cancelled", {
      id: purchase.id,
      supplierId: purchase.supplierId,
      productId: purchase.productId,
      quantity: purchase.quantity,
      amount: purchase.amount,
      remaining: purchase.remainingBalance,
    });
  });
