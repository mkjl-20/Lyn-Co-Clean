import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { PanelLeft } from "lucide-react";
import { AdminSidebar } from "./AdminSidebar";
import { SalonLogoImage } from "@/shared/components/SalonLogoImage";
import { DEFAULT_SALON_LOGO_SRC, useSalonBranding } from "@/shared/context/SalonBrandingContext";
import { useFeedback } from "@/shared/components/FeedbackContext";
import { apiRequest } from "@/shared/lib/apiClient";

interface ScheduledBackupStatus {
  enabled: boolean;
  timeZone: string;
  lastRunAt: string | null;
  lastRunStatus: "success" | "skipped" | "error" | null;
  lastRunMessage: string | null;
}

export function AdminLayout() {
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const { logoDataUrl } = useSalonBranding();
  const { notify } = useFeedback();
  const logoSrc = logoDataUrl || DEFAULT_SALON_LOGO_SRC;

  useEffect(() => {
    let active = true;
    let statusErrorNotified = false;
    const notifiedRunKeys = new Set<string>();
    const refreshBackupStatus = async () => {
      try {
        const { schedule } = await apiRequest<{ schedule: ScheduledBackupStatus }>("/api/admin/workspace/backup/status");
        if (!active) return;
        statusErrorNotified = false;
        if (!schedule.enabled || !schedule.lastRunAt || !schedule.lastRunStatus) return;

        const dateOptions: Intl.DateTimeFormatOptions = {
          timeZone: schedule.timeZone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        };
        const formatDate = (date: Date) => new Intl.DateTimeFormat("en-CA", dateOptions).format(date);
        const runDate = formatDate(new Date(schedule.lastRunAt));
        if (runDate !== formatDate(new Date())) return;

        const notificationKey = `lynq:backup:${schedule.timeZone}:${runDate}:${schedule.lastRunStatus}`;
        let alreadyNotified = notifiedRunKeys.has(notificationKey);
        try {
          if (window.sessionStorage.getItem(notificationKey) === "1") {
            alreadyNotified = true;
          }
        } catch (error) {
          console.error("Unable to read backup notification state.", error);
        }
        if (alreadyNotified) return;

        notifiedRunKeys.add(notificationKey);
        try {
          window.sessionStorage.setItem(notificationKey, "1");
        } catch (error) {
          console.error("Unable to save backup notification state.", error);
        }
        const alreadyExists = schedule.lastRunStatus === "skipped" && /already exist/i.test(schedule.lastRunMessage ?? "");
        const kind = schedule.lastRunStatus === "success" || alreadyExists ? "success" : "error";
        notify(kind, schedule.lastRunMessage ?? "The scheduled system backup finished.");
      } catch (error) {
        console.error("Scheduled backup status refresh failed:", error);
        if (active && !statusErrorNotified) {
          notify("error", error instanceof Error ? error.message : "Unable to check the scheduled backup status.");
          statusErrorNotified = true;
        }
      }
    };

    void refreshBackupStatus();
    const interval = window.setInterval(() => void refreshBackupStatus(), 30_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [notify]);

  return (
    <div className="admin-root flex h-dvh overflow-hidden">
      {isMobileOpen && <button type="button" aria-label="Close admin navigation" onClick={() => setIsMobileOpen(false)} className="fixed inset-0 z-40 bg-ink/30 md:hidden" />}
      <AdminSidebar
        isMobileOpen={isMobileOpen}
        onMobileClose={() => setIsMobileOpen(false)}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-transparent">
        <header className="admin-mobile-header z-30 flex h-14 shrink-0 items-center gap-3 border-b border-[var(--admin-border)] px-4 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              aria-label="Expand admin navigation"
              onClick={() => setIsMobileOpen(true)}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-transparent text-[var(--app-ink)] transition-colors hover:bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] md:hidden"
            >
              <PanelLeft size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
            <SalonLogoImage
              src={logoSrc}
              alt="Lyn & Co Salon and Spa"
              className="h-8 w-32 object-contain object-left md:hidden"
            />
            <NavLink
              to="/lyn-co/admin"
              end
              className="hidden rounded-md text-sm font-semibold text-[var(--app-ink)] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--app-accent)] md:inline-flex"
            >
              Admin workspace
            </NavLink>
          </div>
        </header>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <Outlet />
        </div>
      </div>
    </div>
  );
}
