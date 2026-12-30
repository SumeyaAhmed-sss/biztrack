import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { LockIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { TabPending } from "#/components/loading";
import { ConfirmDialog } from "#/components/confirm-dialog";
import { FormError, TextField } from "#/components/form-fields";
import { Button } from "#/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "#/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "#/components/ui/dialog";
import { Form } from "#/components/ui/form";
import { categoriesQuery } from "#/lib/queries";
import { errorMessage } from "#/lib/session";
import {
  createCategoryFn,
  deleteCategoryFn,
  listCategoriesFn,
  renameCategoryFn,
} from "#/server/categories.functions";

export const Route = createFileRoute("/_app/_owner/_manage/categories")({
  loader: ({ context }) => context.queryClient.ensureQueryData(categoriesQuery()),
  head: () => ({ meta: [{ title: "Categories · BizTrack" }] }),
  pendingComponent: TabPending,
  component: CategoriesPage,
});

type Category = Awaited<ReturnType<typeof listCategoriesFn>>[number];

type Kind = "expense" | "revenue";

type DialogState = { mode: "create"; type: Kind } | { mode: "rename"; category: Category } | null;

function CategoriesPage() {
  const { data } = useSuspenseQuery(categoriesQuery());
  const [dialog, setDialog] = useState<DialogState>(null);
  const [toDelete, setToDelete] = useState<Category | null>(null);
  const qc = useQueryClient();

  const remove = useMutation({
    mutationFn: (id: number) => deleteCategoryFn({ data: { id } }),
    onSuccess: async () => {
      toast.success("Category deleted");
      setToDelete(null);
      await qc.invalidateQueries({ queryKey: ["categories"] });
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setToDelete(null);
    },
  });

  return (
    <>
      <div className="grid gap-6 lg:grid-cols-2">
        {(["expense", "revenue"] as const).map((type) => (
          <Card key={type}>
            <CardHeader className="flex flex-row items-center justify-between gap-2">
              <CardTitle>
                {type === "expense" ? "Expense categories" : "Revenue categories"}
              </CardTitle>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDialog({ mode: "create", type })}
              >
                <PlusIcon /> Add
              </Button>
            </CardHeader>
            <CardContent>
              <ul className="divide-y">
                {data
                  .filter((c) => c.type === type)
                  .map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium">
                          {c.name}
                          {c.isPredefined && (
                            <LockIcon
                              className="size-3.5 text-muted-foreground"
                              aria-label="Built-in"
                            />
                          )}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {c.usage} transaction{c.usage === 1 ? "" : "s"}
                          {c.bills > 0 && ` · ${c.bills} recurring bill${c.bills === 1 ? "" : "s"}`}
                        </div>
                      </div>
                      {!c.isPredefined && (
                        <div className="flex gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Rename ${c.name}`}
                            onClick={() => setDialog({ mode: "rename", category: c })}
                          >
                            <PencilIcon />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Delete ${c.name}`}
                            disabled={c.usage + c.bills > 0}
                            title={
                              c.usage + c.bills > 0
                                ? "In use. Move its transactions and bills first."
                                : undefined
                            }
                            onClick={() => setToDelete(c)}
                          >
                            <Trash2Icon />
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>

      <CategoryDialog state={dialog} onClose={() => setDialog(null)} />
      <ConfirmDialog
        open={toDelete != null}
        onOpenChange={(o) => !o && setToDelete(null)}
        title={`Delete "${toDelete?.name}"?`}
        pending={remove.isPending}
        onConfirm={() => toDelete && remove.mutate(toDelete.id)}
      />
    </>
  );
}

const nameSchema = z.object({
  name: z.string().trim().min(2, "Use at least 2 characters").max(100, "Name is too long"),
});

function CategoryDialog({ state, onClose }: { state: DialogState; onClose: () => void }) {
  const qc = useQueryClient();
  const form = useForm<z.input<typeof nameSchema>>({
    resolver: zodResolver(nameSchema),
    defaultValues: { name: "" },
  });

  useEffect(() => {
    if (state) form.reset({ name: state.mode === "rename" ? state.category.name : "" });
  }, [state, form]);

  const save = useMutation({
    mutationFn: async ({ name }: { name: string }) => {
      if (state?.mode === "rename") {
        await renameCategoryFn({ data: { id: state.category.id, name } });
      } else if (state?.mode === "create") {
        await createCategoryFn({ data: { name, type: state.type } });
      }
    },
    onSuccess: async () => {
      toast.success(state?.mode === "rename" ? "Category renamed" : "Category added");
      onClose();
      await qc.invalidateQueries({ queryKey: ["categories"] });
    },
  });

  return (
    <Dialog
      open={state != null}
      onOpenChange={(o) => {
        if (!o) {
          onClose();
          save.reset();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {state?.mode === "rename"
              ? "Rename category"
              : `New ${state?.mode === "create" ? state.type : ""} category`}
          </DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
            className="flex flex-col gap-4"
            noValidate
          >
            <FormError message={save.error ? errorMessage(save.error) : null} />
            <TextField control={form.control} name="name" label="Name" autoFocus />
            <Button type="submit" disabled={save.isPending}>
              Save
            </Button>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
