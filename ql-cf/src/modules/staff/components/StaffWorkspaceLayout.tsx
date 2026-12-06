import { CreditCard, House, ListOrdered, UserRound } from "lucide-react";
import { matchPath, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { PortalAccountMenu } from "@/shared/components/PortalAccountMenu";
import { SalonLogoImage } from "@/shared/components/SalonLogoImage";
import { DEFAULT_SALON_LOGO_SRC, useSalonBranding } from "@/shared/context/SalonBrandingContext";
import { useAuth } from "@/shared/context/useAuth";
import { formatStaffRoles, hasStaffRole } from "@/shared/lib/staffRoles";

export function StaffWorkspaceLayout() {
  const { currentUser, logout } = useAuth();
  const { logoDataUrl } = useSalonBranding();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  if (!currentUser) {
    return (
      <main className="h-dvh bg-[var(--app-canvas)] p-4 sm:p-6" role="status" aria-label="Loading workspace">
        <div aria-hidden="true" className="mx-auto max-w-7xl animate-pulse space-y-5">
          <div className="h-14 rounded-xl bg-[var(--app-surface)]" />
          <div className="grid gap-4 sm:grid-cols-3">
            {Array.from({ length: 3 }, (_, index) => (
              <div key={index} className="h-28 rounded-2xl bg-[var(--app-surface)]" />
            ))}
          </div>
          <div className="h-72 rounded-2xl bg-[var(--app-surface)]" />
        </div>
      </main>
    );
  }

  const user = currentUser;
  const isReceptionist = hasStaffRole(user.staffRole, "receptionist");
  const roleLabel = user.staffRole ? formatStaffRoles(user.staffRole) : "Staff";
  const queueLabel = isReceptionist ? "Queue desk" : "My queue";
  const navItems = [
    { label: "Overview", mobileLabel: "Home", to: "/lyn-co/staff", icon: House, end: true },
    { label: queueLabel, mobileLabel: "Queue", to: "/lyn-co/staff/queue", icon: ListOrdered, end: false },
    ...(isReceptionist
      ? [{ label: "POS & transactions", mobileLabel: "POS", to: "/lyn-co/staff/pos", icon: CreditCard, end: false }]
      : []),
    { label: "Profile & history", mobileLabel: "Profile", to: "/lyn-co/staff/profile", icon: UserRound, end: false },
  ];
  const activePage = navItems.find(({ to, end }) => matchPath({ path: to, end }, pathname));

  async function handleSignOut() {
    await logout();
    navigate("/lyn-co/login", { replace: true });
  }

  function renderAccountMenu() {
    return (
      <PortalAccountMenu
        fullName={user.fullName}
        identifier={`@${user.username}`}
        roleLabel={roleLabel}
        isActive={user.isActive}
        accountHref="/lyn-co/staff/profile"
        secondaryHref="/lyn-co/staff/profile#staff-service-history"
        secondaryLabel="Service history"
        onSignOut={handleSignOut}
      />
    );
  }

  return (
    <div className="staff-workspace flex h-dvh overflow-hidden bg-[var(--app-canvas)] text-[var(--app-ink)]">
      <aside className="hidden h-full w-60 shrink-0 flex-col border-r border-[var(--app-border)] bg-[var(--app-surface)] md:flex">
        <NavLink to="/lyn-co/staff" aria-label="Lyn & Co staff home" className="flex h-16 shrink-0 items-center border-b border-[var(--app-border)] px-4">
          <SalonLogoImage
            src={logoDataUrl || DEFAULT_SALON_LOGO_SRC}
            alt="Lyn & Co Salon and Spa"
            className="h-10 w-full object-contain object-left"
          />
        </NavLink>

        <nav aria-label={`${isReceptionist ? "Receptionist" : "Staff"} navigation`} className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
          <div className="space-y-1">
            {navItems.map(({ label, to, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) => `flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm transition-colors ${
                  isActive
                    ? "bg-[var(--app-surface-soft)] font-semibold text-[var(--app-ink)]"
                    : "text-[var(--app-ink-muted)] hover:bg-[var(--app-canvas)] hover:text-[var(--app-ink)]"
                }`}
              >
                <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
                <span className="truncate">{label}</span>
              </NavLink>
            ))}
          </div>
        </nav>

      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="z-30 flex h-14 shrink-0 items-center gap-3 border-b border-[var(--app-border)] bg-[var(--app-surface)] px-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <div className="hidden min-w-0 items-center gap-2 text-sm md:flex">
              <span className={activePage ? "shrink-0 text-[var(--app-ink-muted)]" : "font-semibold"}>
                {isReceptionist ? "Reception workspace" : "Staff workspace"}
              </span>
              {activePage && <><span aria-hidden="true">/</span><span className="truncate font-semibold">{activePage.label}</span></>}
            </div>
            <SalonLogoImage
              src={logoDataUrl || DEFAULT_SALON_LOGO_SRC}
              alt="Lyn & Co Salon and Spa"
              className="h-8 w-32 object-contain object-left md:hidden"
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {renderAccountMenu()}
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
          <Outlet />
        </div>

        <nav
          aria-label="Workspace navigation"
          className={`fixed inset-x-0 bottom-0 z-40 grid ${isReceptionist ? "grid-cols-4" : "grid-cols-3"} border-t border-[var(--app-border)] bg-[var(--app-surface)] px-2 pb-[env(safe-area-inset-bottom)] pt-1 md:hidden`}
        >
          {navItems.map(({ mobileLabel, to, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `flex min-h-14 flex-col items-center justify-center gap-1 rounded-lg px-1 text-[10px] font-medium transition-colors ${
                isActive ? "bg-[var(--app-surface-soft)] font-semibold text-[var(--app-ink)]" : "text-[var(--app-ink-muted)]"
              }`}
            >
              <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
              <span className="max-w-full truncate">{mobileLabel}</span>
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
