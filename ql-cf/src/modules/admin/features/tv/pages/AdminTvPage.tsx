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
  waitingArea?: StationQueueCustomer[];
}

interface StationQueueCustomer {
  id: string;
  ticketNumber: number;
  customerName: string;
  assignedStaffName: string | null;
  serviceSeatLabel: string | null;
  serviceName: string;
  remainingMinutes?: number;
  position?: number | null;
}

interface TvQueueCustomer extends StationQueueCustomer {
  stationId: string | null;
  stationLabel: string | null;
}

function TvQueueColumn({
  title,
  kind,
  customers,
  totalCount,
  emptyMessage,
  highlightedStations,
}: {
  title: string;
  kind: "serving" | "waiting";
  customers: TvQueueCustomer[];
  totalCount: number;
  emptyMessage: string;
  highlightedStations: Set<string>;
}) {
  const hiddenCount = Math.max(totalCount - customers.length, 0);

  return (
    <section className="flex min-h-0 min-w-0 flex-col" aria-label={title}>
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--app-border)] pb-2">
        <h2 className={`text-sm font-bold uppercase tracking-[0.12em] sm:text-base ${kind === "serving" ? "text-emerald-700" : "text-sky-800"}`}>
          {title}
        </h2>
        <span className="rounded-full bg-[var(--app-surface-soft)] px-2.5 py-1 text-xs font-bold tabular-nums text-ink">
          {totalCount}
        </span>
      </header>
      {customers.length === 0 ? (
        <p className="flex min-h-32 flex-1 items-center justify-center px-2 text-center text-sm text-ink/50">
          {emptyMessage}
        </p>
      ) : (
        <div className="mt-3 grid min-h-0 flex-1 content-start grid-cols-1 gap-3 overflow-y-auto sm:grid-cols-2 2xl:grid-cols-3">
          {customers.map((customer) => (
            <article
              key={customer.id}
              className={`flex aspect-square min-w-0 flex-col overflow-hidden rounded-lg border bg-[var(--app-surface)] p-3 shadow-sm sm:p-4 ${
                kind === "serving" ? "border-emerald-500/40" : "border-sky-500/40"
              } ${customer.stationId && highlightedStations.has(customer.stationId) ? "ring-4 ring-amber-400" : ""}`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className={`text-[9px] font-bold uppercase tracking-[0.12em] sm:text-[10px] ${kind === "serving" ? "text-emerald-700" : "text-sky-800"}`}>
                  {kind === "serving" ? "Serving" : "Waiting"}
                </span>
                <strong className="shrink-0 text-xl font-bold tabular-nums text-ink sm:text-2xl">
                  {formatTicketNumber(customer.ticketNumber)}
                </strong>
              </div>
              <p className="mt-1 truncate text-sm font-bold text-ink sm:text-base">{customer.customerName}</p>
              <p className="truncate text-[10px] text-ink/55 sm:text-xs">{customer.serviceName}</p>
              <dl className="mt-auto grid grid-cols-2 gap-x-2 gap-y-1.5 pt-2">
                <div className="min-w-0">
                  <dt className="text-[8px] font-semibold uppercase tracking-wide text-ink/45 sm:text-[9px]">Staff</dt>
                  <dd className="truncate text-[10px] font-semibold text-ink sm:text-xs">{customer.assignedStaffName ?? "Unassigned"}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[8px] font-semibold uppercase tracking-wide text-ink/45 sm:text-[9px]">Station</dt>
                  <dd className="truncate text-[10px] font-semibold text-ink sm:text-xs">{customer.stationLabel ?? "Unassigned"}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-[8px] font-semibold uppercase tracking-wide text-ink/45 sm:text-[9px]">Seat</dt>
                  <dd className="truncate text-[10px] font-semibold text-ink sm:text-xs">{customer.serviceSeatLabel ?? "Not assigned"}</dd>
                </div>
              </dl>
            </article>
          ))}
        </div>
      )}
      {hiddenCount > 0 && (
        <p className="shrink-0 pt-2 text-center text-xs text-ink/55">+{hiddenCount} more in line</p>
      )}
    </section>
  );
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

  const servingCustomers: TvQueueCustomer[] = display?.stationBoard.flatMap((station) => (
    station.current
      ? [{
        ...station.current,
        assignedStaffName: station.current.assignedStaffName ?? station.staffName,
        stationId: station.id,
        stationLabel: station.label,
      }]
      : []
  )) ?? [];
  const waitingCustomers: TvQueueCustomer[] = [
    ...(display?.stationBoard.flatMap((station) => station.nextUp.map((customer) => ({
      ...customer,
      stationId: station.id,
      stationLabel: station.label,
    }))) ?? []),
    ...(display?.waitingArea ?? []).map((customer) => ({
      ...customer,
      stationId: null,
      stationLabel: null,
    })),
  ].sort((left, right) =>
    (left.position ?? Number.MAX_SAFE_INTEGER) - (right.position ?? Number.MAX_SAFE_INTEGER)
    || left.ticketNumber - right.ticketNumber
  );
  const totalWaitingCount = display
    ? display.stationBoard.reduce((count, station) => count + station.waitingCount, 0) + (display.waitingArea?.length ?? 0)
    : 0;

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
            <div role="status" aria-label="Loading live queue" className="grid min-h-0 flex-1 grid-cols-2 gap-3">
              {["Serving", "Waiting"].map((title) => (
                <section key={title} aria-label={`${title} line`} className="min-w-0">
                  <h2 className="border-b border-[var(--app-border)] pb-2 text-sm font-bold uppercase tracking-wide">{title}</h2>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {[0, 1].map((index) => (
                      <div key={index} aria-hidden="true" className="aspect-square animate-pulse rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-soft)]" />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-3 sm:gap-5">
              <TvQueueColumn
                title="Serving now"
                kind="serving"
                customers={servingCustomers}
                totalCount={servingCustomers.length}
                emptyMessage="No customers are being served."
                highlightedStations={highlightedStations}
              />
              <TvQueueColumn
                title="Waiting line"
                kind="waiting"
                customers={waitingCustomers}
                totalCount={totalWaitingCount}
                emptyMessage="No customers are waiting."
                highlightedStations={highlightedStations}
              />
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
