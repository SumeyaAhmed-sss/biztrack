import { linkOptions } from "@tanstack/react-router";

/** Where the owner can act on an alert, from its ref ("stock:12", "credit:3", …). */
export function alertLink(a: { ref: string; customerId?: number; supplierId?: number }) {
  const [kind, id] = a.ref.split(":");
  switch (kind) {
    case "credit":
      return a.customerId
        ? linkOptions({ to: "/customers/$customerId", params: { customerId: a.customerId } })
        : linkOptions({ to: "/contacts" });
    case "supplier":
      return a.supplierId
        ? linkOptions({ to: "/suppliers/$supplierId", params: { supplierId: a.supplierId } })
        : linkOptions({ to: "/contacts", search: { tab: "suppliers" } });
    case "sale":
      return linkOptions({ to: "/sales/history", search: { sale: Number(id) } });
    case "recurring":
      return linkOptions({ to: "/recurring" });
    case "product": // slow-moving stock
      return linkOptions({ to: "/inventory/stagnant" });
    default:
      return linkOptions({ to: "/inventory" });
  }
}
