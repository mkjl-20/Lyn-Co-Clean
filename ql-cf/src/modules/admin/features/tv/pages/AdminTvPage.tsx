import { useEffect, useRef, useState } from "react";
import { apiRequest } from "@/shared/lib/apiClient";
import { formatTicketNumber } from "@/shared/lib/ticketNumber";
import { subscribeToQueueChanges } from "../../queue/services/queueAdminService";

interface NowServingData {
  stationBoard: {
    id: string;
    label: string;
    category: string;
    staffName: string | null;
    status: "available" | "waiting" | "called" | "in_service";
    current: StationQueueCustomer | null;
    nextUp: StationQueueCustomer[];
    waitingCount: number;
    estimatedWaitMinutes: number;
  }[];
}

interface StationQueueCustomer {
  id: string;
  ticketNumber: number;
  customerName: string;
  assignedStaffName: string | null;
  serviceSeatLabel: string | null;
  serviceName: string;
  remainingMinutes?: number;
}

export function AdminTvPage() {
  const [display, setDisplay] = useState<NowServingData | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [alertMessage, setAlertMessage] = useState("");
  const [highlightedStations, setHighlightedStations] = useState<Set<string>>(new Set());
  const previousTickets = useRef(new Map<string, number | null>());
  const soundEnabledRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    let requestInFlight = false;
    const activeTimeouts = new Set<number>();

    function playChime() {
      if (!soundEnabledRef.current) return;
      const AudioContextConstructor = window.AudioContext;
      if (!AudioContextConstructor) return;
      const context = new AudioContextConstructor();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.18, context.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.42);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.45);
      window.setTimeout(() => void context.close(), 600);
    }

    async function refresh() {
      if (requestInFlight) return;
      requestInFlight = true;
      try {
        const data = await apiRequest<NowServingData>("/api/forecast/now-serving?view=customer");
        if (!mounted) return;
        const changes = data.stationBoard.filter((station) => {
          const previousTicket = previousTickets.current.get(station.id);
          const nextTicket = station.current?.ticketNumber ?? null;
          return previousTickets.current.has(station.id) && nextTicket !== null && nextTicket !== previousTicket;
        });
        previousTickets.current = new Map(data.stationBoard.map((station) => [
          station.id,
          station.current?.ticketNumber ?? null,
        ]));
        if (changes.length > 0) {
          const changedIds = changes.map((station) => station.id);
          setHighlightedStations((current) => new Set([...current, ...changedIds]));
          const timeout = window.setTimeout(() => {
            setHighlightedStations((current) => new Set([...current].filter((id) => !changedIds.includes(id))));
            activeTimeouts.delete(timeout);
          }, 8_000);
          activeTimeouts.add(timeout);
          setAlertMessage(changes.map((station) => `${station.label}, ticket ${station.current ? formatTicketNumber(station.current.ticketNumber) : ""}`).join("; "));
          playChime();
        }
        setDisplay(data);
        setErrorMessage(null);
      } catch (error) {
        if (!mounted) return;
        setErrorMessage(error instanceof Error ? error.message : "Unable to load the live queue.");
      } finally {
        requestInFlight = false;
      }
    }

    void refresh();
    const timer = window.setInterval(() => void refresh(), 2_000);
    const unsubscribe = subscribeToQueueChanges(() => void refresh());
    window.addEventListener("online", refresh);
    return () => {
      mounted = false;
      window.clearInterval(timer);
      window.removeEventListener("online", refresh);
      unsubscribe();
      activeTimeouts.forEach(window.clearTimeout);
    };
  }, []);

  function toggleSound() {
    const next = !soundEnabled;
    soundEnabledRef.current = next;
    setSoundEnabled(next);
  }

  return (
    <main className="admin-tv-display tv-display tv-station-board tv-board h-full min-h-0 overflow-hidden p-4 text-ink sm:p-7">
      <div className="mx-auto flex h-full min-h-0 max-w-[1600px] flex-col">
        <header className="tv-board-controls flex shrink-0 justify-end">
          <button
            type="button"
            onClick={toggleSound}
            className="tv-board-sound min-h-10 rounded-lg px-3 text-xs font-semibold sm:px-4 sm:text-sm"
          >
            <span className={`tv-board-sound-indicator ${soundEnabled ? "is-on" : ""}`} aria-hidden="true" />
            {soundEnabled ? "Sound on" : "Enable sound"}
          </button>
        </header>

        {errorMessage && (
          <p role="alert" className="tv-board-error mt-4 rounded-lg px-4 py-3 text-sm">
            Queue temporarily unavailable. {errorMessage}
          </p>
        )}
        {alertMessage && <p className="sr-only" aria-live="assertive">Now serving updated: {alertMessage}</p>}

        <section className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden">
          {!display ? (
            <div role="status" aria-label="Loading live queue" className="mt-5 grid animate-pulse gap-3">
              {Array.from({ length: 3 }, (_, index) => (
                <div key={index} aria-hidden="true" className="grid min-h-32 gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 sm:grid-cols-[1fr_1.2fr_1.2fr] sm:p-4">
                  <div className="rounded-lg bg-[var(--app-surface-soft)]" />
                  <div className="rounded-lg bg-[var(--app-surface-soft)]" />
                  <div className="rounded-lg bg-[var(--app-surface-soft)]" />
                </div>
              ))}
            </div>
          ) : display.stationBoard.every((station) => !station.current && station.nextUp.length === 0) ? (
            <p className="tv-board-empty mt-5 text-lg">No customers are currently being served or waiting.</p>
          ) : (
            <div className="tv-queue-groups space-y-3 overflow-y-auto">
              {display.stationBoard
                .map((station) => (
                  <section
                    key={station.id}
                    className={`admin-tv-station-row tv-queue-group grid gap-3 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 transition-colors sm:p-4 ${highlightedStations.has(station.id) ? "is-highlighted" : ""}`}
                  >
                    <header className="flex min-w-0 items-center justify-between gap-3 xl:flex-col xl:items-start xl:justify-center">
                      <div className="min-w-0">
                        <h2 className="truncate text-lg font-bold text-ink sm:text-xl">{station.label}</h2>
                        <p className="text-xs font-medium text-ink/55 sm:text-sm">{station.category}</p>
                      </div>
                      <p className="shrink-0 text-right text-xs font-semibold text-ink/65 xl:text-left">
                        {station.staffName ?? station.current?.assignedStaffName ?? station.nextUp[0]?.assignedStaffName ?? "Staff unassigned"}
                      </p>
                    </header>

                    <div className="min-w-0 border-t border-[var(--app-border)] pt-2 xl:border-l xl:border-t-0 xl:pl-4 xl:pt-0">
                      <p className="text-[10px] font-bold tracking-[0.12em] text-emerald-700 sm:text-xs">IN SERVICE</p>
                      {station.current ? (
                        <div className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <strong className="text-2xl font-bold text-ink sm:text-3xl">{formatTicketNumber(station.current.ticketNumber)}</strong>
                          <span className="truncate text-sm font-semibold text-ink sm:text-base">{station.current.customerName.split(/\s+/)[0]}</span>
                          <span className="w-full truncate text-xs text-ink/55">{station.current.serviceName}</span>
                        </div>
                      ) : (
                        <p className="mt-1 text-sm text-ink/45">None</p>
                      )}
                    </div>

                    <div className="min-w-0 border-t border-[var(--app-border)] pt-2 xl:border-l xl:pt-0 xl:pl-4">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[10px] font-bold tracking-[0.12em] text-sky-800 sm:text-xs">WAITING</h3>
                        <span className="text-xs font-semibold text-ink/55">{station.waitingCount}</span>
                      </div>
                      {station.nextUp.length > 0 ? (
                        <ol className="mt-1 flex flex-wrap gap-2">
                          {station.nextUp.map((customer, index) => (
                            <li key={customer.id} className="flex min-w-[130px] items-center gap-2 rounded-lg border border-[var(--app-border)] bg-[var(--app-canvas)] px-2.5 py-1.5">
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-100 text-[10px] font-bold text-sky-900">{index + 1}</span>
                              <strong className="shrink-0 text-sm text-ink">{formatTicketNumber(customer.ticketNumber)}</strong>
                              <span className="truncate text-xs text-ink/70">{customer.customerName.split(/\s+/)[0]}</span>
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p className="mt-1 text-sm text-ink/45">None</p>
                      )}
                      {station.waitingCount > station.nextUp.length && (
                        <p className="mt-1 text-[10px] text-ink/50">+{station.waitingCount - station.nextUp.length} more</p>
                      )}
                    </div>
                  </section>
                ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
