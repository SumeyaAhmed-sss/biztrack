import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { HandCoinsIcon, SearchIcon, UserPlusIcon } from "lucide-react";
import { useState } from "react";
import { z } from "zod";

import { PageHeader } from "#/components/app-shell";
import { MetricsTablePending } from "#/components/loading";
import { ContactDialog } from "#/components/contacts/contact-dialog";
import { CreditSaleDialog } from "#/components/credit/credit-dialogs";
import { Metric, MetricStrip } from "#/components/metric";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card, CardContent } from "#/components/ui/card";
import { Input } from "#/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "#/components/ui/tabs";
import type { DueFlag } from "#/domain/credit";
import { useMoney } from "#/hooks/use-money";
import { customersQuery, suppliersQuery } from "#/lib/queries";

const TABS = ["customers", "suppliers"] as const;

export const Route = createFileRoute("/_app/_owner/contacts")({
  validateSearch: z.object({ tab: z.enum(TABS).optional().catch(undefined) }),
  loader: ({ context: { queryClient } }) =>
    Promise.all([
      queryClient.ensureQueryData(customersQuery()),
      queryClient.ensureQueryData(suppliersQuery()),
    ]),
  head: () => ({ meta: [{ title: "Customers & suppliers · BizTrack" }] }),
  pendingComponent: MetricsTablePending,
  component: ContactsPage,
});

type Row = {
  id: number;
  name: string;
  phone: string;
  outstanding: number;
  nextDue: string | null;
  dueFlag: DueFlag;
};

function debtOf(rows: Row[]) {
  return {
    total: rows.reduce((s, r) => s + r.outstanding, 0),
    people: rows.filter((r) => r.outstanding > 0).length,
    overdue: rows.filter((r) => r.dueFlag === "overdue").length,
  };
}

function ContactsPage() {
  const tab = Route.useSearch().tab ?? "customers";
  const navigate = useNavigate();
  const money = useMoney();
  const { data: customers } = useSuspenseQuery(customersQuery());
  const { data: suppliers } = useSuspenseQuery(suppliersQuery());
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [selling, setSelling] = useState(false);

  const isCustomers = tab === "customers";
  const noun = isCustomers ? "customer" : "supplier";
  const rows: Row[] = isCustomers ? customers : suppliers;
  const q = search.trim().toLowerCase();
  const shown = rows.filter((r) => r.name.toLowerCase().includes(q) || r.phone.includes(q));
  const owedToYou = debtOf(customers);
  const youOwe = debtOf(suppliers);

  const openProfile = (id: number) =>
    isCustomers
      ? navigate({ to: "/customers/$customerId", params: { customerId: id } })
      : navigate({ to: "/suppliers/$supplierId", params: { supplierId: id } });

  return (
    <>
      <PageHeader
        title="Customers & suppliers"
        actions={
          <>
            <Button variant={isCustomers ? "outline" : "default"} onClick={() => setAdding(true)}>
              <UserPlusIcon /> Add {noun}
            </Button>
            {isCustomers && (
              <Button onClick={() => setSelling(true)}>
                <HandCoinsIcon /> Record credit sale
              </Button>
            )}
          </>
        }
      />

      <MetricStrip className="mb-6 lg:grid-cols-4">
        <Metric
          label="Owed to you"
          value={money(owedToYou.total)}
          hint={`${owedToYou.people} of ${customers.length} customers`}
        />
        <Metric
          label="Customers overdue"
          value={<span className="figure">{owedToYou.overdue}</span>}
          tone={owedToYou.overdue > 0 ? "negative" : undefined}
        />
        <Metric
          label="You owe"
          value={money(youOwe.total)}
          hint={`${youOwe.people} of ${suppliers.length} suppliers`}
        />
        <Metric
          label="Suppliers overdue"
          value={<span className="figure">{youOwe.overdue}</span>}
          tone={youOwe.overdue > 0 ? "negative" : undefined}
        />
      </MetricStrip>

      <Card className="gap-0 py-0">
        <div className="flex flex-wrap items-center gap-3 border-b p-3">
          <Tabs
            value={tab}
            onValueChange={(v) => {
              setSearch("");
              void navigate({
                to: "/contacts",
                search: { tab: v === "suppliers" ? "suppliers" : undefined },
                replace: true,
              });
            }}
          >
            <TabsList>
              <TabsTrigger value="customers" className="px-3">
                Customers ({customers.length})
              </TabsTrigger>
              <TabsTrigger value="suppliers" className="px-3">
                Suppliers ({suppliers.length})
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="relative w-full max-w-sm sm:ml-auto sm:w-72">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              placeholder="Search by name or phone"
              aria-label={`Search ${noun}s`}
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        <CardContent className="p-0">
          {shown.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-8 text-center text-muted-foreground">
              {q ? (
                <p>
                  No {noun}s match “{search.trim()}”.
                </p>
              ) : (
                <>
                  <p>
                    {isCustomers
                      ? "No customers yet. Add the people you sell to on credit."
                      : "No suppliers yet. Add who you buy from, then choose them when you receive stock."}
                  </p>
                  <Button onClick={() => setAdding(true)}>
                    <UserPlusIcon /> Add your first {noun}
                  </Button>
                </>
              )}
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{isCustomers ? "Customer" : "Supplier"}</TableHead>
                  <TableHead className="hidden sm:table-cell">Phone</TableHead>
                  <TableHead className="text-right">
                    {isCustomers ? "Owes you" : "You owe"}
                  </TableHead>
                  <TableHead>Next due</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((r) => (
                  <TableRow
                    key={`${tab}-${r.id}`}
                    className="cursor-pointer"
                    onClick={() => void openProfile(r.id)}
                  >
                    <TableCell>
                      <ProfileLink isCustomer={isCustomers} row={r} />
                      <div className="text-xs text-muted-foreground sm:hidden">{r.phone}</div>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{r.phone}</TableCell>
                    <TableCell className="figure text-right font-medium">
                      {r.outstanding > 0 ? money(r.outstanding) : "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {r.nextDue ? (
                        <span className="inline-flex items-center gap-2">
                          {format(parseISO(r.nextDue), "d MMM yyyy")}
                          {r.dueFlag === "overdue" && <Badge variant="danger">Overdue</Badge>}
                          {r.dueFlag === "due_soon" && <Badge variant="warning">Due soon</Badge>}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <ContactDialog
        kind={noun}
        open={adding}
        onOpenChange={setAdding}
        onCreated={(id) => void openProfile(id)}
      />
      <CreditSaleDialog open={selling} onOpenChange={setSelling} />
    </>
  );
}

function ProfileLink({ isCustomer, row }: { isCustomer: boolean; row: Row }) {
  const props = {
    className: "font-medium underline-offset-4 hover:underline",
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    children: row.name,
  };
  return isCustomer ? (
    <Link to="/customers/$customerId" params={{ customerId: row.id }} {...props} />
  ) : (
    <Link to="/suppliers/$supplierId" params={{ supplierId: row.id }} {...props} />
  );
}
