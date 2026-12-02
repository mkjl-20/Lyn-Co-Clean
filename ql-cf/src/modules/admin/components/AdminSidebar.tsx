import { NavLink, useLocation } from "react-router-dom";
import { useAuth } from "@/shared/context/useAuth";
import { DEFAULT_SALON_LOGO_SRC, useSalonBranding } from "@/shared/context/SalonBrandingContext";
import { SalonLogoImage } from "@/shared/components/SalonLogoImage";
import {
  ChartLine,
  CircleUserRound,
  CreditCard,
  Database,
  FileText,
  House,
  ListOrdered,
  Monitor,
  PanelLeft,
  Percent,
  Scissors,
  Settings,
  Star,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

const MENU_GROUPS = [
  {
    label: "Operations",
    items: [
      ["Overview", "/admin"],
      ["Queue Control", "/admin/queue"],
      ["TV Display", "/admin/tv"],
    ],
  },
  {
    label: "Insights",
    items: [
      ["Forecast & EWT", "/admin/analytics"],
      ["Reports", "/admin/module/reports"],
    ],
  },
  {
    label: "Salon",
    items: [
      ["Staff", "/admin/staff"],
      ["Service Catalog & Packages", "/admin/module/service-catalog"],
      ["Customers & VIP", "/admin/module/customer-tagging"],
      ["Promotions", "/admin/module/promotions-events"],
      ["POS & Transactions", "/admin/module/pos-transactions"],
    ],
  },
  {
    label: "System",
    items: [
      ["Audit Logs", "/admin/module/audit-logs"],
      ["Backup & Restore", "/admin/module/backup-restore"],
      ["Settings & Branding", "/admin/module/settings-branding"],
    ],
  },
];

const NAV_ICONS: Record<string, LucideIcon> = {
  Overview: House,
  Operations: House,
  Insights: ChartLine,
  Salon: Scissors,
  System: Settings,
  "Queue Control": ListOrdered,
  "TV Display": Monitor,
  "Forecast & EWT": ChartLine,
  Staff: UsersRound,
  "Service Catalog": Scissors,
  "Service Catalog & Packages": Scissors,
  "Customers & VIP": Star,
  Promotions: Percent,
  "POS & Transactions": CreditCard,
  Reports: FileText,
  "Backup & Restore": Database,
  "Settings & Branding": Settings,
  "Audit Logs": FileText,
};

function NavIcon({ label, className = "h-4 w-4" }: { label: string; className?: string }) {
  const Icon = NAV_ICONS[label] ?? CircleUserRound;
  return <Icon className={`${className} shrink-0`} strokeWidth={1.7} aria-hidden="true" />;
}

export function AdminSidebar({ isMobileOpen, onMobileClose }: { isMobileOpen: boolean; onMobileClose: () => void }) {
  const { pathname } = useLocation();
  const { currentUser } = useAuth();
  const { logoDataUrl } = useSalonBranding();
  const logoSrc = logoDataUrl || DEFAULT_SALON_LOGO_SRC;

  return (
    <aside className={`admin-sidebar fixed inset-y-0 left-0 z-50 h-dvh w-60 shrink-0 overflow-hidden border-r text-[var(--color-ink)] transition-transform duration-300 md:relative md:z-50 md:translate-x-0 ${isMobileOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0"}`}>
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b border-[var(--admin-border)] px-3 py-3">
          <div className="min-w-0 flex-1">
            <SalonLogoImage
              src={logoSrc}
              alt="Lyn & Co Salon and Spa"
              className="h-9 w-full object-contain object-left"
            />
          </div>
          <button
            type="button"
            onClick={onMobileClose}
            aria-label="Collapse admin navigation"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-transparent text-[var(--app-ink)] transition-colors hover:bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] md:hidden"
          >
            <PanelLeft size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-2" aria-label="Primary admin navigation">
          <div className="space-y-2">
            {MENU_GROUPS.map((group) => (
              <div key={group.label} className="py-0.5">
                <div className="flex items-center gap-2.5 px-3 py-1">
                  <span className="text-[9px] font-bold uppercase tracking-[0.14em] text-[var(--app-ink-muted)]">{group.label}</span>
                </div>
                <div className="space-y-1 px-1">
                  {group.items.map(([label, path]) => (
                    <NavLink
                      key={path}
                      to={path}
                      end={label === "Overview"}
                      onClick={onMobileClose}
                      className={({ isActive }) => {
                        const canonicalPath = path.replace(/^\/admin(?=\/|$)/, "/lyn-co/admin");
                        const active = isActive || pathname === canonicalPath;
                        return `admin-sidebar-link dashboard-icon-control flex min-h-11 items-center gap-3 rounded-lg px-3 text-[13px] font-medium transition-colors duration-200 ${active ? "is-active" : "text-[var(--app-ink-muted)] hover:bg-[var(--app-canvas)] hover:text-[var(--color-ink)]"}`;
                      }}
                    >
                      <NavIcon label={label} className="h-4 w-4" />
                      <span className="min-w-0 truncate">{label}</span>
                    </NavLink>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </nav>

        <div className="shrink-0 border-t border-[var(--admin-border)] p-3">
          <NavLink
            to="/admin/account"
            onClick={onMobileClose}
            className={({ isActive }) => {
              const active = isActive || pathname === "/lyn-co/admin/account";
              return `admin-sidebar-profile flex min-h-14 items-center gap-3 rounded-xl px-2.5 py-2 transition-colors ${active ? "is-active" : "text-[var(--app-ink-muted)] hover:bg-[var(--app-canvas)] hover:text-[var(--color-ink)]"}`;
            }}
          >
            <span className="admin-sidebar-avatar flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[var(--app-border)] bg-[var(--app-canvas)] text-[var(--color-ink)]">
              {currentUser?.avatarUrl
                ? <img src={currentUser.avatarUrl} alt="" className="h-full w-full object-cover" />
                : <CircleUserRound size={20} strokeWidth={1.7} aria-hidden="true" />}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{currentUser?.fullName || "Admin profile"}</span>
              <span className="block text-xs opacity-75">Admin profile</span>
            </span>
          </NavLink>
        </div>
      </div>
    </aside>
  );
}
