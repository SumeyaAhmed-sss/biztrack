import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { logActivity } from "./activity";
import {
  newProductSchema,
  productSchema,
  productSearchSchema,
  stockInSchema,
  stockOutSchema,
} from "./inventory.schemas";
import { actorOf, ownerMiddleware } from "./middleware";
import * as inventory from "./services/inventory";
import { listProductPurchases } from "./services/suppliers";
import { deleteReceipt } from "./storage";

const productId = z.object({ id: z.number().int().positive() });

export const listProductsFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(productSearchSchema)
  .handler(({ data, context }) => inventory.listProducts(actorOf(context), data.q || undefined));

export const createProductFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(newProductSchema)
  .handler(async ({ data, context }) => {
    const id = await inventory.createProduct(actorOf(context), data);
    await logActivity(context.user, "product.created", {
      id,
      name: data.name,
      quantity: data.quantity,
    });
    return { id };
  });

export const updateProductFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(productSchema.and(productId))
  .handler(async ({ data, context }) => {
    const { id, ...values } = data;
    await inventory.updateProduct(actorOf(context), id, values);
    await logActivity(context.user, "product.updated", { id, name: values.name });
  });

export const deleteProductFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(productId)
  .handler(async ({ data, context }) => {
    const p = await inventory.deleteProduct(actorOf(context), data.id);
    await logActivity(context.user, "product.deleted", { id: p.id, name: p.name });
  });

export const stockInFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(stockInSchema)
  .handler(async ({ data, context }) => {
    const r = await inventory.stockIn(actorOf(context), data);
    await logActivity(context.user, "stock.in", {
      productId: data.productId,
      quantity: data.quantity,
      expenseId: r.expenseId,
      ...(data.supplierId && { supplierId: data.supplierId, payLater: Boolean(data.payLater) }),
    });
    return r;
  });

export const stockOutFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(stockOutSchema)
  .handler(async ({ data, context }) => {
    const { receipts, ...r } = await inventory.stockOut(actorOf(context), data);
    for (const path of receipts) await deleteReceipt(path);
    await logActivity(context.user, "stock.out", {
      productId: data.productId,
      quantity: data.quantity,
      reason: data.reason,
      ...(data.reason === "return" && data.purchaseId && { purchaseId: data.purchaseId }),
    });
    return r;
  });

export const productPurchasesFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(productId)
  .handler(({ data, context }) => listProductPurchases(actorOf(context), data.id));

export const productHistoryFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .validator(productId)
  .handler(({ data, context }) => inventory.productHistory(actorOf(context), data.id));

export const listStagnantFn = createServerFn({ method: "GET" })
  .middleware([ownerMiddleware])
  .handler(({ context }) => inventory.listStagnant(actorOf(context)));

export const dismissStagnantFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(productId)
  .handler(async ({ data, context }) => {
    const r = await inventory.dismissStagnant(actorOf(context), data.id);
    await logActivity(context.user, "alert.stagnant_dismissed", { productId: data.id });
    return r;
  });
