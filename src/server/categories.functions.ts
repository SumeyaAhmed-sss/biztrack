import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { logActivity } from "./activity";
import { actorOf, businessMiddleware, ownerMiddleware } from "./middleware";
import * as categories from "./services/categories";
import { categorySchema, idSchema } from "./transactions.schemas";

export const listCategoriesFn = createServerFn({ method: "GET" })
  .middleware([businessMiddleware])
  .validator(z.object({ type: z.enum(["expense", "revenue"]).optional() }).optional())
  .handler(({ data, context }) => categories.listCategories(context.businessId, data?.type));

export const createCategoryFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(categorySchema)
  .handler(async ({ data, context }) => {
    const id = await categories.createCategory(actorOf(context), data);
    await logActivity(context.user, "category.created", { id, ...data });
    return { id };
  });

export const renameCategoryFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema.extend({ name: categorySchema.shape.name }))
  .handler(async ({ data, context }) => {
    const c = await categories.renameCategory(actorOf(context), data.id, data.name);
    await logActivity(context.user, "category.renamed", { id: c.id, from: c.name, to: data.name });
  });

export const deleteCategoryFn = createServerFn({ method: "POST" })
  .middleware([ownerMiddleware])
  .validator(idSchema)
  .handler(async ({ data, context }) => {
    const c = await categories.deleteCategory(actorOf(context), data.id);
    await logActivity(context.user, "category.deleted", { id: c.id, name: c.name });
  });
