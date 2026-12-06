import { useEffect, useRef, useState } from "react";
import { apiRequest } from "@/shared/lib/apiClient";
import { formatTicketNumber } from "@/shared/lib/ticketNumber";
import { subscribeToQueueChanges } from "../../queue/services/queueAdminService";

interface StationQueueTicket {
  ticketNumber: number;
  position?: number | null;
  status?: string;
}

interface NowServingData {
  stationBoard: {
    status: "available" | "waiting" | "called" | "in_service";
    current: StationQueueTicket | null;
    nextUp: StationQueueTicket[];
  }[];
  waitingArea?: StationQueueTicket[];
}

function getTvTickets(display: NowServingData | null) {
  const serving = new Set<number>();
  const waiting: StationQueueTicket[] = [...(display?.waitingArea ?? [])];
  for (const station of display?.stationBoard ?? []) {
    if (station.current) serving.add(station.current.ticketNumber);
    station.nextUp.forEach((ticket, index) => {
      if (ticket.status === "called" || (!ticket.status && index === 0 && station.status === "called")) {
        serving.add(ticket.ticketNumber);
      } else {
        waiting.push(ticket);
      }
    });
  }
  waiting.sort((left, right) =>
    (left.position ?? Number.MAX_SAFE_INTEGER) - (right.position ?? Number.MAX_SAFE_INTEGER)
    || left.ticketNumber - right.ticketNumber);
  return {
    serving: [...serving],
    waiting: [...new Set(waiting.map((ticket) => ticket.ticketNumber))].filter((ticket) => !serving.has(ticket)),
  };
}

function TvQueueColumn({ title, kind, tickets, emptyMessage, highlightedTickets }: {
  title: string;
  kind: "serving" | "waiting";
  tickets: number[];
  emptyMessage: string;
  highlightedTickets: Set<number>;
}) {
  return (
    <section className="flex min-h-0 min-w-0 flex-col" aria-label={title}>
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--app-border)] pb-2">
        <h2 className={`text-sm font-bold uppercase tracking-[0.12em] sm:text-base ${kind === "serving" ? "text-emerald-700" : "text-sky-800"}`}>
          {title}
        </h2>
        <span className="rounded-full bg-[var(--app-surface-soft)] px-2.5 py-1 text-xs font-bold tabular-nums text-ink">
          {tickets.length}
        </span>
      </header>
      {tickets.length === 0 ? (
        <p className="flex min-h-32 flex-1 items-center justify-center px-2 text-center text-sm text-ink/50">{emptyMessage}</p>
      ) : (
        <ul className="mt-3 grid min-h-0 flex-1 content-start grid-cols-1 gap-3 overflow-y-auto sm:grid-cols-2 2xl:grid-cols-3">
          {tickets.map((ticket) => (
            <li key={ticket} className={`flex min-h-20 items-center justify-center rounded-lg border bg-[var(--app-surface)] p-3 shadow-sm sm:min-h-28 ${kind === "serving" ? "border-emerald-500/40" : "border-sky-500/40"} ${highlightedTickets.has(ticket) ? "ring-4 ring-amber-400" : ""}`}>
              <strong className="text-3xl font-bold tabular-nums text-ink sm:text-5xl">{formatTicketNumber(ticket)}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function AdminTvPage() {
  const [display, setDisplay] = useState<NowServingData | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [alertMessage, setAlertMessage] = useState("");
  const [highlightedTickets, setHighlightedTickets] = useState<Set<number>>(new Set());
  const previousTickets = useRef<Set<number> | null>(null);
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
        const serving = getTvTickets(data).serving;
        const previous = previousTickets.current;
        const newTickets = previous ? serving.filter((ticket) => !previous.has(ticket)) : [];
        previousTickets.current = new Set(serving);
        if (newTickets.length > 0) {
          setHighlightedTickets((current) => new Set([...current, ...newTickets]));
          const timeout = window.setTimeout(() => {
            setHighlightedTickets((current) => new Set([...current].filter((ticket) => !newTickets.includes(ticket))));
            activeTimeouts.delete(timeout);
          }, 8_000);
          activeTimeouts.add(timeout);
          setAlertMessage(newTickets.map(formatTicketNumber).join(", "));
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

  const tickets = getTvTickets(display);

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
                title="Called or serving"
                kind="serving"
                tickets={tickets.serving}
                emptyMessage="No customers are being served."
                highlightedTickets={highlightedTickets}
              />
              <TvQueueColumn
                title="Waiting line"
                kind="waiting"
                tickets={tickets.waiting}
                emptyMessage="No customers are waiting."
                highlightedTickets={highlightedTickets}
              />
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
