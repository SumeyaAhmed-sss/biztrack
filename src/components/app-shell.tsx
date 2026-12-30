import { Link, useRouterState } from "@tanstack/react-router";
import {
  ActivityIcon,
  ArrowLeftIcon,
  ArrowLeftRightIcon,
  BarChart3Icon,
  DatabaseBackupIcon,
  HomeIcon,
  LayoutDashboardIcon,
  LogOutIcon,
  type LucideIcon,
  PackageIcon,
  SettingsIcon,
  ShoppingBagIcon,
  SlidersHorizontalIcon,
  StoreIcon,
  UsersIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { LogoMark } from "#/components/brand";
import { InShellContext } from "#/components/loading";
import { NotificationBell } from "#/components/notification-bell";
import { ThemeMenu, ThemeSwitch } from "#/components/theme";
import { Avatar, AvatarFallback } from "#/components/ui/avatar";
import { Button } from "#/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "#/components/ui/sidebar";
import type { UserRole } from "#/db/schema/auth";
import { useIdleLogout } from "#/hooks/use-idle-logout";
import { signOutAndLeave } from "#/lib/sign-out";
import { cn } from "cn";
import type { SessionInfo } from "#/server/auth.functions";

type Path =
  | "/dashboard"
  | "/sales"
  | "/sales/history"
  | "/transactions"
  | "/recurring"
  | "/receipts"
  | "/equity"
  | "/inventory"
  | "/inventory/stagnant"
  | "/contacts"
  | "/payments"
  | "/reports"
  | "/settings"
  | "/categories"
  | "/team"
  | "/activity"
  | "/admin"
  | "/admin/businesses"
  | "/admin/logs"
  | "/admin/backups"
  | "/admin/settings";

type SubItem = { to: Path; label: string };
type NavItem = {
  to: Path;
  label: string;
  icon: LucideIcon;
  roles: UserRole[];
  /** Pages that live under this section. Shown only while the section is open. */
  children?: SubItem[];
  /** Other addresses that belong to this section (detail pages). */
  profiles?: string[];
  /** Active only on this exact address, not on pages below it. */
  exact?: boolean;
};

/**
 * Main destinations, filtered by role. Supporting pages (recurring bills, receipts, capital,
 * slow stock, online payments) nest under the section they belong to. Cashiers, categories
 * and the activity log are tabs of the one Manage page.
 */
const NAV: NavItem[] = [
  { to: "/dashboard", label: "Home", icon: HomeIcon, roles: ["owner"] },
  {
    to: "/inventory",
    label: "Products",
    icon: PackageIcon,
    roles: ["owner"],
    children: [{ to: "/inventory/stagnant", label: "Slow-moving stock" }],
  },
  {
    to: "/sales",
    label: "Sell",
    icon: ShoppingBagIcon,
    roles: ["owner", "cashier"],
    children: [{ to: "/sales/history", label: "Sales history" }],
  },
  {
    to: "/transactions",
    label: "Transactions",
    icon: ArrowLeftRightIcon,
    roles: ["owner"],
    children: [
      { to: "/recurring", label: "Recurring bills" },
      { to: "/receipts", label: "Receipts" },
      { to: "/equity", label: "Capital & withdrawals" },
    ],
  },
  {
    to: "/contacts",
    label: "Customers & suppliers",
    icon: UsersIcon,
    roles: ["owner"],
    children: [{ to: "/payments", label: "Online payments" }],
    profiles: ["/customers", "/suppliers"],
  },
  { to: "/reports", label: "Reports", icon: BarChart3Icon, roles: ["owner"] },
  {
    to: "/team",
    label: "Manage",
    icon: SlidersHorizontalIcon,
    roles: ["owner"],
    profiles: ["/categories", "/activity"],
  },
  { to: "/admin", label: "Overview", icon: LayoutDashboardIcon, roles: ["admin"], exact: true },
  { to: "/admin/businesses", label: "Businesses", icon: StoreIcon, roles: ["admin"] },
  { to: "/admin/logs", label: "Logs", icon: ActivityIcon, roles: ["admin"] },
  { to: "/admin/backups", label: "Backups", icon: DatabaseBackupIcon, roles: ["admin"] },
];

const SETTINGS: NavItem = {
  to: "/settings",
  label: "Settings",
  icon: SettingsIcon,
  roles: ["owner", "cashier"],
};

const ADMIN_SETTINGS: NavItem = { ...SETTINGS, to: "/admin/settings", roles: ["admin"] };

const HOME: Record<UserRole, Path> = { owner: "/dashboard", cashier: "/sales", admin: "/admin" };

const IDLE_MS = 30 * 60 * 1000;

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

const under = (path: string, to: string) => path === to || path.startsWith(`${to}/`);

function NavLink({ item, role, path }: { item: NavItem; role: UserRole; path: string }) {
  const { setOpenMobile } = useSidebar();
  const children = role === "owner" ? (item.children ?? []) : [];
  const childActive = children.find((c) => under(path, c.to));
  const sectionOpen =
    (item.exact ? path === item.to : under(path, item.to)) ||
    childActive != null ||
    Boolean(item.profiles?.some((p) => under(path, p)));
  const close = () => setOpenMobile(false);

  return (
    <li>
      <Link
        to={item.to}
        activeOptions={{ exact: true }}
        onClick={close}
        data-active={sectionOpen || undefined}
        aria-current={sectionOpen && !childActive ? "page" : undefined}
        className={cn(
          "flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm font-medium text-sidebar-foreground transition-colors",
          "hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
          "focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none",
          sectionOpen &&
            !childActive &&
            "bg-sidebar-accent text-sidebar-accent-foreground shadow-card",
          sectionOpen && "font-semibold text-sidebar-accent-foreground",
        )}
      >
        <item.icon
          className={cn(
            "size-[18px] shrink-0 opacity-70",
            sectionOpen && "text-primary opacity-100",
          )}
          strokeWidth={2}
        />
        {item.label}
      </Link>
      {sectionOpen && children.length > 0 && (
        <ul className="mt-0.5 mb-1 flex flex-col gap-0.5">
          {children.map((c) => {
            const active = childActive?.to === c.to;
            return (
              <li key={c.to}>
                <Link
                  to={c.to}
                  onClick={close}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex h-8 items-center rounded-lg pr-2.5 pl-[2.375rem] text-[0.8125rem] text-muted-foreground transition-colors",
                    "hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
                    "focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none",
                    active &&
                      "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-card",
                  )}
                >
                  {c.label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

function AccountMenu({ session }: { session: SessionInfo }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="h-9 gap-2 rounded-full pr-1 pl-1 sm:pr-3"
          aria-label="Account"
        >
          <Avatar className="size-7">
            <AvatarFallback className="bg-primary text-[11px] font-semibold text-primary-foreground">
              {initials(session.user.name)}
            </AvatarFallback>
          </Avatar>
          <span className="hidden max-w-32 truncate text-sm font-medium sm:inline">
            {session.user.name.split(" ")[0]}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="font-normal">
          <div className="truncate text-sm font-semibold">{session.user.name}</div>
          <div className="truncate text-xs text-muted-foreground">{session.user.email}</div>
        </DropdownMenuLabel>
        <div className="px-2 pt-1 pb-2">
          <ThemeSwitch />
        </div>
        <DropdownMenuSeparator />
        {session.user.role !== "admin" && (
          <DropdownMenuItem asChild>
            <Link to="/settings">
              <SettingsIcon /> Settings
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => void signOutAndLeave("/login")}>
          <LogOutIcon /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Sidebar layout for everyone signed in: owners, cashiers and the admin. */
export function AppShell({ session, children }: { session: SessionInfo; children: ReactNode }) {
  useIdleLogout(IDLE_MS);
  const role = session.user.role;
  const path = useRouterState({ select: (s) => s.location.pathname });
  const items = NAV.filter((n) => n.roles.includes(role));
  const businessName = session.business?.name ?? "BizTrack";

  return (
    <SidebarProvider className="bg-canvas">
      <Sidebar collapsible="offcanvas" className="border-r-0">
        <SidebarHeader className="px-3 pt-4 pb-2">
          <Link
            to={HOME[role]}
            activeOptions={{ exact: true }}
            className="flex items-center gap-2.5 rounded-lg px-1 py-1 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none"
          >
            <LogoMark />
            <span className="min-w-0">
              <span className="block truncate text-sm leading-tight font-semibold text-sidebar-accent-foreground">
                {businessName}
              </span>
              <span className="block text-xs leading-tight text-muted-foreground">
                {role === "admin" ? "Admin" : "BizTrack"}
              </span>
            </span>
          </Link>
        </SidebarHeader>
        <SidebarContent className="px-3 py-2">
          <nav aria-label="Main">
            <ul className="flex flex-col gap-0.5">
              {items.map((item) => (
                <NavLink key={item.to} item={item} role={role} path={path} />
              ))}
            </ul>
          </nav>
        </SidebarContent>
        <SidebarFooter className="px-3 pb-4">
          <ul>
            <NavLink item={role === "admin" ? ADMIN_SETTINGS : SETTINGS} role={role} path={path} />
          </ul>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="bg-canvas">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-1 bg-canvas/85 px-3 backdrop-blur-md md:px-6">
          <SidebarTrigger className="size-9 md:hidden" aria-label="Open menu" />
          <span className="truncate text-sm font-semibold md:hidden">{businessName}</span>
          <div className="ml-auto flex items-center gap-1">
            {role === "owner" && <NotificationBell />}
            <ThemeMenu />
            <AccountMenu session={session} />
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-2 pb-16 md:px-8">
          <InShellContext value={true}>{children}</InShellContext>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

/**
 * Page title row. One title, actions on the right.
 * `description` is for live data or a rule the title can't tell, never a restatement of it.
 * `back` renders a small link above the title for detail pages.
 */
export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { to: Path; search?: { tab?: "suppliers" }; label: string };
}) {
  return (
    <div
      className={cn(
        // same height with or without buttons, so content starts at the same place on every page
        "mb-6 flex min-h-11 flex-wrap justify-between gap-x-4 gap-y-3 pt-2",
        description ? "items-end" : "items-center",
      )}
    >
      <div className="min-w-0">
        {back && (
          <Link
            to={back.to}
            search={back.search}
            className="mb-1.5 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeftIcon className="size-3.5" /> {back.label}
          </Link>
        )}
        <h1 className="text-2xl leading-tight font-semibold">{title}</h1>
        {description && <p className="mt-1 max-w-prose text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** First row of a tab: a rule worth knowing on the left, its actions on the right. */
export function TabIntro({
  description,
  actions,
}: {
  description: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <p className="max-w-prose text-muted-foreground">{description}</p>
      {actions}
    </div>
  );
}
