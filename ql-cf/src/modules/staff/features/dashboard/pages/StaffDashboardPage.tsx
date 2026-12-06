import { useCallback, useEffect, useState } from "react";
import { ArrowRight, ClipboardList, Clock3, CreditCard, Scissors } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../../../../shared/context/useAuth";
import { StatusBadge } from "../../../../../shared/components/StatusBadge";
import { formatTicketNumber } from "../../../../../shared/lib/ticketNumber";
import { fetchStaffQueue, subscribeToQueueChanges, type QueueEntryRow } from "../../../../admin/features/queue/services/queueAdminService";
import { formatStaffRoles, hasStaffRole } from "@/shared/lib/staffRoles";
import "@/shared/components/operationsDashboard.css";

export default function StaffDashboardPage() {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const [entries, setEntries] = useState<QueueEntryRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const currentUserId = currentUser?.id;
  const staffRole = currentUser?.staffRole;
  const isReceptionist = hasStaffRole(staffRole, "receptionist");
  const roleLabel = currentUser?.staffRole ? formatStaffRoles(currentUser.staffRole) : "Staff";

  const loadQueue = useCallback(async () => {
    if (!currentUserId) return;
    try {
      setEntries(await fetchStaffQueue(currentUserId, isReceptionist, staffRole));
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to load your queue.");
    } finally {
      setIsLoading(false);
    }
  }, [currentUserId, isReceptionist, staffRole]);

  useEffect(() => {
    // Load initial queue data and subscribe to external realtime updates.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadQueue();
    return subscribeToQueueChanges(() => void loadQueue());
  }, [loadQueue]);

  const isDashboardLoading = isLoading || !currentUser;
  const waitingCount = entries.filter((entry) => entry.status === "waiting").length;
  const servingCount = entries.filter((entry) => entry.status === "in_service").length;
  const assignedServiceCount = entries.reduce(
    (count, entry) => count + entry.services.filter((item) => item.canStaffHandle && item.status === "pending").length,
    0,
  );

  return (
    <main className="operations-dashboard" aria-busy={isDashboardLoading}>
      <div className="operations-dashboard__content">
        <header className="operations-dashboard__header">
          <div>
            <h1>Staff Dashboard</h1>
            <p className="operations-dashboard__date">
              {currentUser ? `${currentUser.fullName} · ${roleLabel}` : (
                <span className="operations-dashboard__placeholder [--placeholder-width:9rem]" aria-hidden="true" />
              )}
            </p>
          </div>
          <button type="button" onClick={() => navigate("/lyn-co/staff/queue")} className="operations-dashboard__primary">
            {isReceptionist ? "Manage queue" : "View full queue"} <ArrowRight size={17} aria-hidden="true" />
          </button>
        </header>

        <section className="operations-dashboard__metrics operations-dashboard__metrics--staff" aria-label="Queue counts">
            {[
              { label: "Waiting visits", value: waitingCount, Icon: Clock3 },
              { label: "In service", value: servingCount, Icon: Scissors },
              { label: isReceptionist ? "Active visits" : "Services for you", value: isReceptionist ? entries.length : assignedServiceCount, Icon: ClipboardList },
            ].map(({ label, value, Icon }) => (
              <article key={label} className="operations-dashboard__metric">
                <span className="operations-dashboard__icon"><Icon size={19} aria-hidden="true" /></span>
                <p>{label}</p>
                <strong>
                  {isDashboardLoading ? (
                    <span className="operations-dashboard__placeholder operations-dashboard__value-placeholder" aria-hidden="true" />
                  ) : errorMessage ? "—" : value}
                </strong>
              </article>
            ))}
        </section>

        <div className={isReceptionist ? "operations-dashboard__columns" : undefined}>
          <section className="operations-dashboard__panel min-w-0 overflow-hidden" aria-labelledby="staff-dashboard-queue-title">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--app-border)] px-4 py-4 sm:px-5">
              <div className="min-w-0">
                <h2 id="staff-dashboard-queue-title" className="ui-section-title">
                  {isReceptionist ? "Queue" : "Your queue"}
                </h2>
              </div>
              <span className="shrink-0 rounded-full bg-[var(--app-surface-soft)] px-3 py-1.5 text-xs font-semibold tabular-nums text-[var(--app-ink)]" aria-live="polite">
                {errorMessage ? "Unavailable" : isDashboardLoading ? "Loading" : `${entries.length} active`}
              </span>
            </div>

            {errorMessage ? (
              <div className="flex min-h-48 flex-wrap items-center justify-center gap-3 p-5 text-center" role="alert">
                <p className="w-full text-sm">{errorMessage}</p>
                <button type="button" onClick={() => void loadQueue()} className="ui-button-secondary min-h-11 rounded-lg px-4 text-sm font-semibold">
                  Retry
                </button>
              </div>
            ) : isDashboardLoading ? (
              <ul aria-hidden="true" className="divide-y divide-[var(--app-border)]">
                {Array.from({ length: 3 }, (_, index) => (
                  <li key={index} className="operations-dashboard__queue-row">
                    <span className="operations-dashboard__ticket">
                      <span className="operations-dashboard__placeholder [--placeholder-width:1.4rem]" />
                    </span>
                    <div className="operations-dashboard__queue-lines">
                      <span className="operations-dashboard__placeholder [--placeholder-width:8rem]" />
                      <span className="operations-dashboard__placeholder [--placeholder-width:10rem]" />
                      <span className="operations-dashboard__placeholder" />
                    </div>
                    <span className="operations-dashboard__placeholder [--placeholder-height:1.4rem] [--placeholder-width:3.75rem] shrink-0 rounded-full" />
                  </li>
                ))}
              </ul>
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
                  <li key={entry.id} className="operations-dashboard__queue-row">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="operations-dashboard__ticket">
                        {formatTicketNumber(entry.ticketNumber)}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[var(--app-ink)]">{entry.customerName}</p>
                        {entry.services.length > 0 && (
                          <p className="mt-0.5 break-words text-xs text-[var(--app-ink-muted)]">
                            {entry.services.map((service) => service.name).join(", ")}
                          </p>
                        )}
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

            {!isDashboardLoading && !errorMessage && entries.length > 5 && (
              <p className="border-t border-[var(--app-border)] px-5 py-3 text-sm text-[var(--app-ink-muted)]">
                Showing 5 of {entries.length} active visits
              </p>
            )}
          </section>
          {isReceptionist && (
            <nav className="operations-dashboard__panel self-start" aria-labelledby="staff-front-desk">
              <h2 id="staff-front-desk" className="operations-dashboard__panel-title">Front desk</h2>
              <button type="button" onClick={() => navigate("/lyn-co/staff/pos")} className="operations-dashboard__task">
                <span className="operations-dashboard__icon"><CreditCard size={19} aria-hidden="true" /></span>
                <span><strong>POS &amp; transactions</strong><small>Open the point of sale</small></span>
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            </nav>
          )}
        </div>
      </div>
    </main>
  );
}
