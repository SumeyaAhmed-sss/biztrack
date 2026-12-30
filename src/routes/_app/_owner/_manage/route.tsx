import { Link, Outlet, createFileRoute } from "@tanstack/react-router";

import { PageHeader } from "#/components/app-shell";

/** One "Manage" page with a tab each for cashiers, categories and the activity log. */
export const Route = createFileRoute("/_app/_owner/_manage")({
  component: ManageLayout,
});

const TABS = [
  { to: "/team", label: "Cashiers" },
  { to: "/categories", label: "Categories" },
  { to: "/activity", label: "Activity log" },
] as const;

function ManageLayout() {
  return (
    <>
      <PageHeader title="Manage" />
      <nav aria-label="Manage" className="mb-5 flex gap-5 overflow-x-auto border-b">
        {TABS.map((t) => (
          <Link
            key={t.to}
            to={t.to}
            className="shrink-0 border-b-2 border-transparent py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            activeProps={{ className: "border-primary! text-foreground!" }}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <Outlet />
    </>
  );
}
