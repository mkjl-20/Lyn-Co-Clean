import { useEffect, useState } from "react";
import { MapPinned, X } from "lucide-react";
import { mapServiceSeatsToLayout, SEAT_LAYOUT } from "@/shared/lib/salonMapLayout";
import { fetchPublicServiceSeats, type PublicServiceSeat } from "../services/joinQueueService";

type SeatStatus = PublicServiceSeat["status"] | "not_configured";

const SEAT_STATUS_COLORS: Record<SeatStatus, string> = {
  available: "var(--salon-seat-available)",
  reserved: "var(--salon-seat-reserved)",
  busy: "var(--salon-seat-in-use)",
  unavailable: "var(--salon-seat-unavailable)",
  not_configured: "var(--salon-seat-unconfigured)",
};

function getSeatStatusLabel(status: SeatStatus) {
  if (status === "available") return "Available";
  if (status === "reserved") return "Reserved";
  if (status === "busy") return "In use";
  if (status === "unavailable") return "Unavailable";
  return "Not configured";
}

function describeSeat(seat: PublicServiceSeat | undefined, status: SeatStatus) {
  if (status === "reserved") {
    return seat?.manualStatus === "reserved" ? "Reserved by the salon" : "Reserved for a queued visit";
  }
  if (status === "unavailable") {
    return seat?.isActive === false ? "Seat is inactive" : "Marked unavailable by the salon";
  }
  return getSeatStatusLabel(status);
}

export function CustomerSalonMap() {
  const [seats, setSeats] = useState<PublicServiceSeat[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [mapZoom, setMapZoom] = useState(1);
  const [isMapOpen, setIsMapOpen] = useState(false);

  useEffect(() => {
    let active = true;
    let refreshing = false;

    async function refreshSeats() {
      if (refreshing) return;
      refreshing = true;
      try {
        const updatedSeats = await fetchPublicServiceSeats();
        if (active) {
          setSeats(updatedSeats);
          setErrorMessage(null);
        }
      } catch (error) {
        if (active) {
          setErrorMessage(error instanceof Error ? error.message : "Unable to load salon seat availability.");
        }
      } finally {
        refreshing = false;
        if (active) setIsLoading(false);
      }
    }

    void refreshSeats();
    const intervalId = window.setInterval(() => void refreshSeats(), 20_000);
    window.addEventListener("focus", refreshSeats);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshSeats);
    };
  }, []);

  const seatsByLayout = mapServiceSeatsToLayout(seats);
  const seatCounts = seats.reduce((counts, seat) => {
    counts[seat.status] += 1;
    return counts;
  }, { available: 0, reserved: 0, busy: 0, unavailable: 0 });
  const allSeatsBooked = !isLoading && !errorMessage && seatCounts.available === 0
    && seatCounts.busy + seatCounts.reserved > 0;

  return (
    <>
      <aside
        id="customer-salon-map-panel"
        aria-labelledby="customer-salon-map-title"
        hidden={!isMapOpen}
        className="fixed bottom-40 right-3 z-40 max-h-[calc(100dvh-11rem)] w-[min(56rem,calc(100vw-1.5rem))] overflow-auto rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] shadow-2xl sm:bottom-40 sm:right-5"
      >
        <div className="min-w-0 p-3 sm:p-4">
          <h2 id="customer-salon-map-title" className="font-display text-base font-semibold text-ink">Find your way around</h2>
          <p className="mt-1 text-xs text-ink/60">Seat availability updates automatically.</p>
          {errorMessage && (
            <p role="alert" className="mt-2 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-xs text-danger">
              {errorMessage}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-ink/70">Map zoom: {Math.round(mapZoom * 100)}%</span>
            <div role="group" aria-label="Map zoom controls" className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setMapZoom((zoom) => Math.max(1, Math.round((zoom - 0.25) * 100) / 100))}
                disabled={mapZoom <= 1}
                aria-label="Zoom map out"
                className="min-h-11 min-w-11 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] text-lg font-semibold text-[var(--app-ink)] hover:bg-[var(--app-surface-soft)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                -
              </button>
              <button
                type="button"
                onClick={() => setMapZoom(1)}
                disabled={mapZoom === 1}
                aria-label="Reset map zoom"
                className="min-h-11 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] px-3 text-xs font-semibold text-[var(--app-ink)] hover:bg-[var(--app-surface-soft)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={() => setMapZoom((zoom) => Math.min(3, Math.round((zoom + 0.25) * 100) / 100))}
                disabled={mapZoom >= 3}
                aria-label="Zoom map in"
                className="min-h-11 min-w-11 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] text-lg font-semibold text-[var(--app-ink)] hover:bg-[var(--app-surface-soft)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                +
              </button>
            </div>
          </div>
          <div className="mt-3 rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)]">
            <svg
              viewBox="150 110 1400 1170"
              role="img"
              aria-label="Salon floor plan with service seats and their availability"
              className="block h-auto"
              style={{ width: `${mapZoom * 100}%`, maxWidth: "none" }}
            >
            <defs>
              <clipPath id="customer-salon-floor">
                <polygon points="195,930 690,400 1095,290 1220,150 1490,153 1495,540 1333,533 1335,1185 203,1165" />
              </clipPath>
            </defs>
            <rect x="150" y="110" width="1400" height="1170" fill="var(--app-surface)" />
            <polygon
              points="195,930 690,400 1095,290 1220,150 1490,153 1495,540 1333,533 1335,1185 203,1165"
              fill="var(--app-surface)"
              stroke="var(--app-ink)"
              strokeWidth="12"
              strokeLinejoin="round"
            />
            <g clipPath="url(#customer-salon-floor)">
              <polygon points="195,930 690,400 890,606 890,1000 335,1000 335,960 195,960" fill="var(--salon-map-area-hair)" />
              <polygon points="195,960 335,960 335,1005 1075,1005 1075,1190 195,1190" fill="var(--salon-map-area-lounge)" />
              <rect x="1165" y="545" width="170" height="515" fill="var(--salon-map-area-nail)" />
              <rect x="895" y="430" width="240" height="275" fill="var(--salon-map-area-desk)" />
              <rect x="1290" y="150" width="210" height="390" fill="var(--salon-map-area-shampoo)" />

              <g aria-label="Hair styling mirrors">
                {[[303, 815], [393, 719], [483, 622], [568, 531], [646, 447]].map(([x, y]) => (
                  <g key={`${x}-${y}`} transform={`translate(${x} ${y}) rotate(-47)`}>
                    <rect x="-34" y="-13" width="68" height="26" rx="4" fill="var(--app-info-soft)" stroke="var(--app-info)" strokeWidth="3" />
                    <line x1="-25" y1="0" x2="25" y2="0" stroke="var(--app-surface)" strokeWidth="2" />
                  </g>
                ))}
                {[770, 930].map((y) => (
                  <g key={y} transform={`translate(887 ${y})`}>
                    <rect x="-9" y="-35" width="18" height="70" rx="4" fill="var(--app-info-soft)" stroke="var(--app-info)" strokeWidth="3" />
                    <line x1="0" y1="-28" x2="0" y2="28" stroke="var(--app-surface)" strokeWidth="2" />
                  </g>
                ))}
              </g>

              <g aria-label="Salon area labels">
                <g transform="translate(650 840)">
                  <rect x="-100" y="-20" width="200" height="40" rx="20" fill="var(--app-accent-soft)" stroke="var(--app-ink)" strokeWidth="2" />
                  <text textAnchor="middle" dominantBaseline="central" fill="var(--app-ink)" fontSize="28" fontWeight="700">HAIR AREA</text>
                </g>
                <g transform="translate(1250 770)">
                  <rect x="-73" y="-20" width="146" height="40" rx="20" fill="var(--salon-map-area-nail)" stroke="var(--app-ink)" strokeWidth="2" />
                  <text textAnchor="middle" dominantBaseline="central" fill="var(--app-ink)" fontSize="19" fontWeight="700">NAIL AREA</text>
                </g>
                <g transform="translate(1395 470)">
                  <rect x="-99" y="-20" width="198" height="40" rx="20" fill="var(--salon-map-area-shampoo)" stroke="var(--app-ink)" strokeWidth="2" />
                  <text textAnchor="middle" dominantBaseline="central" fill="var(--app-ink)" fontSize="18" fontWeight="700">SHAMPOO AREA</text>
                </g>
                <g transform="translate(1015 485)">
                  <rect x="-105" y="-20" width="210" height="40" rx="20" fill="var(--salon-map-area-desk)" stroke="var(--app-ink)" strokeWidth="2" />
                  <text textAnchor="middle" dominantBaseline="central" fill="var(--app-ink)" fontSize="24" fontWeight="700">FRONT DESK</text>
                </g>
                <g transform="translate(625 1030)">
                  <rect x="-135" y="-20" width="270" height="40" rx="20" fill="var(--salon-map-area-lounge)" stroke="var(--app-ink)" strokeWidth="2" />
                  <text textAnchor="middle" dominantBaseline="central" fill="var(--app-ink)" fontSize="23" fontWeight="700">CUSTOMER LOUNGE</text>
                </g>
              </g>

              <g aria-label="Front desk counter">
                <rect x="925" y="545" width="180" height="28" rx="4" fill="var(--app-ink-muted)" />
                <rect x="936" y="578" width="158" height="68" rx="6" fill="var(--app-surface)" stroke="var(--app-ink-muted)" strokeWidth="5" />
              </g>

              {Object.entries(SEAT_LAYOUT).map(([layoutId, spot]) => {
                const serviceSeat = seatsByLayout.get(layoutId);
                const status: SeatStatus = serviceSeat?.status ?? "not_configured";
                const statusColor = SEAT_STATUS_COLORS[status];
                const number = layoutId.split("-")[1];
                const seatDescription = `${serviceSeat?.label ?? spot.label}: ${describeSeat(serviceSeat, status)}`;

                return (
                  <g
                    key={layoutId}
                    className={`customer-map-seat customer-map-seat-${status}`}
                    transform={`translate(${spot.x} ${spot.y}) rotate(${spot.rot})`}
                    aria-label={seatDescription}
                  >
                    <title>{seatDescription}</title>
                    {spot.area === "shampoo" ? (
                      <>
                        <rect x="-62" y="-44" width="124" height="88" rx="14" fill="var(--app-surface)" stroke={statusColor} strokeWidth="5" />
                        <rect x="-52" y="-34" width="104" height="68" rx="10" fill={statusColor} />
                        <rect x="-52" y="-34" width="30" height="68" rx="10" fill="var(--salon-seat-unavailable)" opacity="0.35" />
                      </>
                    ) : (
                      <>
                        <rect x="-34" y="-46" width="68" height="15" rx="7.5" fill={statusColor} stroke={statusColor} strokeWidth="3" />
                        <rect x="-30" y="-27" width="60" height="58" rx="16" fill={statusColor} stroke={statusColor} strokeWidth="3" />
                      </>
                    )}
                    <text
                      x="0"
                      y="1"
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="var(--app-on-primary)"
                      fontSize="21"
                      fontWeight="700"
                    >
                      {number}
                    </text>
                  </g>
                );
              })}
            </g>
            <line x1="1103" y1="1181" x2="1188" y2="1183" stroke="var(--app-surface)" strokeWidth="16" />
            <path d="M1100 1181L1100 1096A85 85 0 0 1 1185 1182" fill="none" stroke="var(--app-ink-muted)" strokeWidth="5" strokeDasharray="12 10" />
            <text x="1145" y="1220" textAnchor="middle" fill="var(--app-ink-muted)" fontSize="26" fontWeight="600">
              ENTRANCE
            </text>
            </svg>
          </div>
          <div className="mt-3 flex flex-wrap justify-center gap-x-3 gap-y-1.5 text-[10px] text-ink/70" aria-label="Seat availability legend">
            {(["available", "reserved", "busy", "unavailable", "not_configured"] as const).map((status) => (
              <span key={status} className="inline-flex items-center gap-1">
                <i className="size-2.5 rounded-full" style={{ backgroundColor: SEAT_STATUS_COLORS[status] }} />
                {getSeatStatusLabel(status)}
              </span>
            ))}
          </div>
          {allSeatsBooked && (
            <p role="status" className="mt-3 rounded-lg border border-[var(--app-border)] px-3 py-2 text-center text-sm font-semibold">
              All usable service seats are occupied or reserved. You can still join the waiting queue.
            </p>
          )}
          {seatCounts.reserved + seatCounts.unavailable > 0 && (
            <ul aria-label="Reserved and unavailable seats" className="mt-3 flex flex-wrap justify-center gap-2 text-xs text-ink/70">
              {seats.filter((seat) => seat.status === "reserved" || seat.status === "unavailable").map((seat) => (
                <li key={seat.id} className="rounded-lg border border-[var(--app-border)] px-2 py-1">
                  <strong>{seat.label}</strong> · {describeSeat(seat, seat.status)}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-center text-[11px] text-ink/55">Please check in at the front desk when you arrive.</p>
        </div>
      </aside>
      <button
        type="button"
        aria-controls="customer-salon-map-panel"
        aria-expanded={isMapOpen}
        aria-label={isMapOpen ? "Close salon map" : `Open salon map and seat availability${isLoading ? "" : `, ${seatCounts.available} available, ${seatCounts.unavailable} unavailable`}`}
        title={isMapOpen ? "Close salon map" : "Salon map and seat availability"}
        onClick={() => setIsMapOpen((open) => !open)}
        className={`fixed bottom-20 right-3 z-50 flex size-14 items-center justify-center rounded-full border border-[var(--app-border)] shadow-xl transition-all duration-200 hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] sm:bottom-20 sm:right-5 ${
          isMapOpen
            ? "bg-[var(--app-accent)] text-[var(--app-on-primary)]"
            : "bg-[var(--app-accent-soft)] text-[var(--app-accent)] hover:bg-[var(--app-accent)] hover:text-[var(--app-on-primary)]"
        }`}
      >
        {isMapOpen
          ? <X size={24} strokeWidth={2.5} aria-hidden="true" />
          : <MapPinned size={28} strokeWidth={2} aria-hidden="true" />}
      </button>
    </>
  );
}
