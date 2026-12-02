import { useCallback, useEffect, useState } from "react";
import { CreditCard, ListOrdered } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../../../../shared/context/useAuth";
import { DashboardMetricCard } from "../../../../../shared/components/DashboardMetricCard";
import { DashboardSkeletonGrid } from "../../../../../shared/components/DashboardSkeletonGrid";
import { StatusBadge } from "../../../../../shared/components/StatusBadge";
import { formatTicketNumber } from "../../../../../shared/lib/ticketNumber";
import { fetchStaffQueue, subscribeToQueueChanges, type QueueEntryRow } from "../../../../admin/features/queue/services/queueAdminService";
import { formatStaffRoles, hasStaffRole } from "@/shared/lib/staffRoles";

export default function StaffDashboardPage() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const [entries, setEntries] = useState<QueueEntryRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const currentUserId = currentUser?.id;
  const isReceptionist = hasStaffRole(currentUser?.staffRole, "receptionist");
  const roleLabel = currentUser?.staffRole ? formatStaffRoles(currentUser.staffRole) : "Staff";

  const loadQueue = useCallback(async () => {
    if (!currentUserId) return;
    try {
      setEntries(await fetchStaffQueue(currentUserId, isReceptionist));
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to load your queue.");
    } finally {
      setIsLoading(false);
    }
  }, [currentUserId, isReceptionist]);

  useEffect(() => {
    // Load initial queue data and subscribe to external realtime updates.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadQueue();
    return subscribeToQueueChanges(() => void loadQueue());
  }, [loadQueue]);

  if (!currentUser) {
    return (
      <div className="pastel-pink-gradient-page flex min-h-full items-center justify-center p-4">
        <DashboardSkeletonGrid count={1} variant="panel" label="Loading staff account" className="w-full max-w-sm" />
      </div>
    );
  }

  const waitingCount = entries.filter((entry) => entry.status === "waiting").length;
  const servingCount = entries.filter((entry) => entry.status === "in_service").length;
  const assignedServiceCount = entries.reduce(
    (count, entry) => count + entry.services.filter((item) => item.canStaffHandle && item.status === "pending").length,
    0,
  );

  return (
    <main className="staff-dashboard-page pastel-pink-gradient-page mx-auto min-h-full max-w-5xl px-4 pb-8 pt-6 sm:px-6 sm:pt-8 lg:px-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="ui-page-title">Staff Dashboard</h1>
          <p className="mt-1 text-sm text-[var(--app-ink-muted)]">{currentUser.fullName}</p>
        </div>
        <span className="rounded-full border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--app-ink-muted)]">
          {roleLabel}
        </span>
      </header>

      {isLoading ? (
        <DashboardSkeletonGrid count={3} label="Loading queue counts" className="mb-6 grid-cols-2 gap-3 lg:grid-cols-3" />
      ) : (
        <section className="staff-metrics-grid mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3" aria-label="Queue counts">
          <DashboardMetricCard label="Waiting visits" value={waitingCount} />
          <DashboardMetricCard label="In service" value={servingCount} />
          <DashboardMetricCard
            label={isReceptionist ? "Active visits" : "Services for you"}
            value={isReceptionist ? entries.length : assignedServiceCount}
          />
        </section>
      )}

      <div className="w-full">
        <section className="staff-dashboard-panel min-w-0 overflow-hidden rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)]" aria-labelledby="staff-dashboard-queue-title">
          <div className="flex items-center justify-between gap-3 border-b border-[var(--app-border)] px-4 py-4 sm:px-5">
            <div className="min-w-0">
              <h2 id="staff-dashboard-queue-title" className="ui-section-title">
                {isReceptionist ? "Queue" : "Your queue"}
              </h2>
            </div>
            <span className="shrink-0 rounded-full bg-[var(--app-surface-soft)] px-3 py-1.5 text-xs font-semibold tabular-nums text-[var(--app-ink)]" aria-live="polite">
              {isLoading ? "Loading" : `${entries.length} active`}
            </span>
          </div>

          {errorMessage ? (
            <div className="flex min-h-48 flex-wrap items-center justify-center gap-3 p-5 text-center" role="alert">
              <p className="w-full text-sm">{errorMessage}</p>
              <button type="button" onClick={() => void loadQueue()} className="ui-button-secondary min-h-11 rounded-lg px-4 text-sm font-semibold">
                Retry
              </button>
            </div>
          ) : isLoading ? (
            <DashboardSkeletonGrid count={3} variant="queue" label="Loading staff queue" className="gap-0 p-4" />
          ) : entries.length === 0 ? (
            <div className="flex min-h-48 items-center justify-center px-5 text-center">
              <div>
                <p className="text-sm font-semibold text-[var(--app-ink)]">
                  {isReceptionist ? "No customers in the live queue" : "No customers in your queue"}
                </p>
              </div>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--app-border)]">
              {entries.slice(0, 5).map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--app-surface-soft)] text-xs font-bold tabular-nums text-[var(--app-ink)]">
                      {formatTicketNumber(entry.ticketNumber)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[var(--app-ink)]">{entry.customerName}</p>
                      <p className="mt-0.5 text-xs text-[var(--app-ink-muted)]">
                        {entry.status === "waiting" ? `Position ${entry.position ?? "—"}` : "Visit in progress"}
                      </p>
                    </div>
                  </div>
                  <StatusBadge status={entry.status}>
                    {entry.status === "waiting" ? "Waiting" : "In service"}
                  </StatusBadge>
                </li>
              ))}
            </ul>
          )}

          <div className={`grid gap-2 border-t border-[var(--app-border)] bg-[var(--app-surface-soft)]/50 p-3 sm:p-4 ${isReceptionist ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
            <button
              type="button"
              onClick={() => navigate("/lyn-co/staff/queue")}
              className="ui-button-secondary inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold"
            >
              <ListOrdered size={17} aria-hidden="true" />
              {isReceptionist ? "Manage queue" : "View full queue"}
            </button>
            {isReceptionist && (
              <button
                type="button"
                onClick={() => navigate("/lyn-co/staff/pos")}
                className="dashboard-primary-action min-h-11 w-full rounded-lg px-4 py-2.5 text-sm font-semibold"
              >
                <CreditCard size={17} aria-hidden="true" />
                POS &amp; transactions
              </button>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
