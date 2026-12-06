import { useCallback, useEffect, useRef, useState } from "react";
import { UserRound } from "lucide-react";
import { apiRequest } from "@/shared/lib/apiClient";
import { StatusBadge } from "@/shared/components/StatusBadge";
import { DashboardSkeletonGrid } from "@/shared/components/DashboardSkeletonGrid";
import { formatTicketNumber } from "@/shared/lib/ticketNumber";
import { subscribeToQueueChanges } from "../services/queueAdminService";

interface StationQueueCustomer {
  id: string;
  ticketNumber: number;
  customerName: string;
  serviceSeatLabel: string | null;
  serviceName: string;
  customerTypeTags: string[];
  status: string;
}

interface StationQueue {
  id: string;
  label: string;
  category: string;
  staffName?: string | null;
  status: "available" | "waiting" | "called" | "in_service";
  current: StationQueueCustomer | null;
  nextUp: StationQueueCustomer[];
  waitingCount: number;
}

interface StationQueueResponse {
  stationBoard: StationQueue[];
  waitingArea?: StationQueueCustomer[];
}

export function StationQueueBoard({
  onSelectCustomer,
  refreshVersion,
}: {
  onSelectCustomer: (serviceItemId: string) => void;
  refreshVersion: number;
}) {
  const [stations, setStations] = useState<StationQueue[]>([]);
  const [waitingArea, setWaitingArea] = useState<StationQueueCustomer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const refreshInFlight = useRef(false);
  const refreshPending = useRef(false);

  const refresh = useCallback(async function refreshQueueRequest() {
    if (refreshInFlight.current) {
      refreshPending.current = true;
      return;
    }

    refreshInFlight.current = true;
    try {
      const data = await apiRequest<StationQueueResponse>("/api/forecast/now-serving");
      setStations(data.stationBoard);
      setWaitingArea(data.waitingArea ?? []);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to load station queues.");
    } finally {
      setIsLoading(false);
      refreshInFlight.current = false;
      if (refreshPending.current) {
        refreshPending.current = false;
        void refreshQueueRequest();
      }
    }
  }, []);

  useEffect(() => {
    const initialRefresh = window.setTimeout(() => void refresh(), 0);
    const unsubscribe = subscribeToQueueChanges(refresh);
    const timer = window.setInterval(() => void refresh(), 30_000);
    return () => {
      refreshPending.current = false;
      window.clearTimeout(initialRefresh);
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [refresh, refreshVersion]);

  return (
    <section className="admin-stations-panel rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5 shadow-[var(--app-shadow)]" aria-busy={isLoading}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-semibold text-ink">Live queue by station</h2>
        <p className="text-sm text-ink/55">Live updates · 30-second fallback refresh</p>
      </div>
      {errorMessage ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3" role="alert">
          <p className="text-sm text-clay">{errorMessage}</p>
          <button type="button" onClick={() => void refresh()} className="min-h-11 rounded-md px-3 text-sm font-semibold text-sage-deep">Retry</button>
        </div>
      ) : isLoading ? (
        <DashboardSkeletonGrid count={3} variant="queue" label="Loading station queues" className="mt-4 sm:grid-cols-2 xl:grid-cols-3" />
      ) : stations.length === 0 && waitingArea.length === 0 ? (
        <p className="mt-4 text-sm text-ink/55">No active stations.</p>
      ) : (
        <div className={`mt-4 grid items-start gap-4 ${stations.length > 0 ? "xl:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]" : ""}`}>
          <ul className="admin-station-grid grid gap-4 sm:grid-cols-2">
          {stations.length === 0 && (
            <li className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 text-sm text-ink/55">
              No active stations.
            </li>
          )}
          {stations.map((station) => {
            const currentCustomer = station.current;
            return (
            <li key={station.id} className="admin-station-card group rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 transition duration-150">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-base font-semibold text-ink">{station.label}</h3>
                  <p className="text-sm text-ink/55">{station.category}</p>
                  <p className="mt-1 text-xs font-medium text-ink/65">{station.staffName ?? "Staff unassigned"}</p>
                </div>
                <StatusBadge status={station.status} className="shrink-0 px-3 py-1.5 text-sm">
                  {station.status === "in_service" ? "In service" : station.status === "called" ? "Called" : station.status === "waiting" ? "Waiting" : "Available"}
                </StatusBadge>
              </div>

              <div className="admin-station-current mt-4 rounded-lg bg-[var(--app-canvas)] p-3 transition-colors">
                <p className="text-xs font-semibold uppercase tracking-wide text-ink/70">Now serving</p>
                {currentCustomer ? (
                  <div className="mt-2 flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sage-light text-sage-deep">
                      <UserRound size={20} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectCustomer(currentCustomer.id)}
                        aria-label={`View visit details for ${currentCustomer.customerName}`}
                        className="min-h-11 w-full text-left font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
                      >
                        {formatTicketNumber(currentCustomer.ticketNumber)} · {currentCustomer.customerName}
                      </button>
                      <p className="text-sm text-ink/60">{currentCustomer.serviceName}</p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {currentCustomer.customerTypeTags.map((tag) => (
                          <span key={tag} className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-ink/65">{tag}</span>
                        ))}
                      </div>
                      <p className="mt-1 text-sm font-semibold text-sage-deep">Seat: {currentCustomer.serviceSeatLabel ?? "Not assigned"}</p>
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-ink/55">No customer being served.</p>
                )}
              </div>

              <div className="admin-station-waiting mt-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-ink/70">Waiting line</p>
                  <span className="text-sm text-ink/55">{station.waitingCount} waiting</span>
                </div>
                {station.nextUp.length > 0 ? (
                  <ol className="admin-station-line mt-2 space-y-2 border-l-2 border-mist pl-3">
                    {station.nextUp.map((customer, index) => (
                      <li key={customer.id} className="flex items-start gap-3 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2.5 transition-colors hover:border-[var(--app-accent)]/40 hover:bg-[var(--app-surface-soft)]">
                        <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sage-light text-sage-deep">
                          <UserRound size={18} aria-hidden="true" />
                          <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-sage-deep text-[9px] font-bold text-white">{index + 1}</span>
                        </span>
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => onSelectCustomer(customer.id)}
                            aria-label={`View visit details for ${customer.customerName}`}
                            className="min-h-11 w-full truncate text-left font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
                          >
                            {index === 0 ? "Next · " : ""}{formatTicketNumber(customer.ticketNumber)} · {customer.customerName}
                          </button>
                          <p className="text-sm text-ink/60">{customer.serviceName}</p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {customer.customerTypeTags.map((tag) => (
                              <span key={tag} className="rounded-full bg-sage-light px-2 py-0.5 text-[10px] font-semibold text-sage-deep">{tag}</span>
                            ))}
                            {customer.status === "called" && (
                              <span className="rounded-full bg-gold-light px-2 py-0.5 text-[10px] font-semibold text-ink">Called</span>
                            )}
                          </div>
                          <p className="text-sm font-semibold text-sage-deep">Seat: {customer.serviceSeatLabel ?? "Not assigned"}</p>
                          {customer.customerTypeTags.includes("Appointment") && (
                            <button type="button" onClick={() => onSelectCustomer(customer.id)} className="ui-button-secondary mt-2 min-h-9 rounded-md px-3 text-xs font-semibold">
                              Open appointment
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="mt-2 text-sm text-ink/55">No customers waiting for this station.</p>
                )}
                {station.waitingCount > station.nextUp.length && (
                  <p className="mt-2 text-right text-sm text-ink/55">+{station.waitingCount - station.nextUp.length} more in line</p>
                )}
              </div>
            </li>
            );
          })}
          </ul>
          <section aria-labelledby="waiting-area-title" className="admin-station-card rounded-xl border border-dashed border-[var(--app-border)] bg-[var(--app-surface-soft)] p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="waiting-area-title" className="font-semibold text-ink">Waiting area</h3>
                <p className="text-sm text-ink/55">Awaiting staff and station assignment</p>
              </div>
              <span className="shrink-0 rounded-full bg-[var(--app-surface)] px-3 py-1 text-sm text-ink/55">
                {waitingArea.length} waiting
              </span>
            </div>
            {waitingArea.length > 0 ? (
              <ol className="admin-station-line mt-3 space-y-2 border-l-2 border-mist pl-3">
                {waitingArea.map((customer, index) => (
                  <li key={customer.id} className="flex items-start gap-3 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 py-2.5">
                    <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sage-light text-sage-deep">
                      <UserRound size={18} aria-hidden="true" />
                      <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-sage-deep text-[9px] font-bold text-white">{index + 1}</span>
                    </span>
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onSelectCustomer(customer.id)}
                        aria-label={`View visit details for ${customer.customerName}`}
                        className="min-h-11 w-full truncate text-left font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
                      >
                        {formatTicketNumber(customer.ticketNumber)} · {customer.customerName}
                      </button>
                      <p className="text-sm text-ink/60">{customer.serviceName}</p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {customer.customerTypeTags.map((tag) => (
                          <span key={tag} className="rounded-full bg-sage-light px-2 py-0.5 text-[10px] font-semibold text-sage-deep">{tag}</span>
                        ))}
                        {customer.status === "called" && (
                          <span className="rounded-full bg-gold-light px-2 py-0.5 text-[10px] font-semibold text-ink">Called</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectCustomer(customer.id)}
                        className="mt-2 min-h-9 rounded-md border border-[var(--app-border)] px-3 text-xs font-semibold text-sage-deep hover:bg-[var(--app-surface-soft)]"
                      >
                        {customer.customerTypeTags.includes("Appointment") ? "Open appointment" : "Assign staff & seat"}
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-3 text-sm text-ink/55">No customers waiting without a preferred staff member.</p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}
