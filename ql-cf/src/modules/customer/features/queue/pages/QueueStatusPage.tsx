import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { useLocation, useParams, useSearchParams, Link } from "react-router-dom";
import { CheckCircle2, Clock3, MapPin, TicketCheck, Users } from "lucide-react";
import { supabaseClient } from "@/shared/lib/supabaseClient";
import { useSalonBranding } from "@/shared/context/SalonBrandingContext";
import { BackButton } from "@/shared/components/BackButton";
import { QueueProgress } from "@/shared/components/QueueProgress";
import { formatTicketNumber } from "@/shared/lib/ticketNumber";
import { buildCustomerTrackingUrl } from "@/shared/lib/queueQr";
import { cancelQueueEntry, fetchQueueStatus } from "../services/joinQueueService";
import { CustomerSalonMap } from "../components/CustomerSalonMap";
import { useFeedback } from "@/shared/components/FeedbackContext";

interface QueueStatusData {
  id: string;
  ticket_number: number;
  customer_name: string;
  status: "waiting" | "in_service" | "completed" | "cancelled" | "no_show";
  position: number | null;
  estimated_duration: number;
  promotion_id: string | null;
  promo_code: string | null;
  promotion_name: string | null;
  promotion_discount_type: "percentage" | "fixed" | null;
  promotion_discount_value: number | null;
  discount_percentage: number | null;
  original_price: number | null;
  discount_amount: number;
  final_price: number | null;
  predicted_wait_min: number | null;
  additional_notes: string | null;
  created_at: string;
  receipt: {
    subtotal: number;
    discountAmount: number;
    totalAmount: number;
    paymentMethod: string;
    paidAt: string;
    services: { name: string; quantity: number; price: number }[];
  } | null;
  receiptUnavailable?: boolean;
  assigned_service_seats: {
    id: string;
    serviceName: string;
    status: string;
    customerStage: string;
    startedAt: string | null;
    completedAt: string | null;
    staffStationLabel: string | null;
    assignedStaffName: string | null;
    staffUpdate: string | null;
    staffUpdatedAt: string | null;
    serviceSeatLabel: string | null;
  }[];
}

const STATUS_LABELS: Record<QueueStatusData["status"], string> = {
  waiting: "Waiting",
  in_service: "You're being served",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "Marked as no-show",
};

function CancelledTicketStamp() {
  return (
    <span
      role="status"
      className="pointer-events-none absolute inset-x-[-1.5rem] top-1/2 z-10 -translate-y-1/2 -rotate-12 border-y-2 border-dashed border-rose-700 bg-rose-100/90 py-2 text-center font-display text-xl font-bold tracking-[0.3em] text-rose-800 shadow-sm sm:text-2xl"
    >
      CANCELLED
    </span>
  );
}

export function QueueStatusPage() {
  const { confirm, notify } = useFeedback();
  const location = useLocation();
  const { entryId: routeEntryId } = useParams<{ entryId: string }>();
  const [searchParams] = useSearchParams();
  const entryId = routeEntryId ?? searchParams.get("track") ?? undefined;
  const isTicketView = location.pathname.includes("/queue-ticket/");
  const isKioskRoute = location.pathname.startsWith("/kiosk/");
  const { queueUrl } = useSalonBranding();
  const ticketQrTarget = useMemo(() => {
    if (!entryId) return { url: null, error: null };
    try {
      return {
        url: buildCustomerTrackingUrl(queueUrl || window.location.origin, entryId),
        error: null,
      };
    } catch (error) {
      return {
        url: null,
        error: error instanceof Error
          ? error.message
          : "Ticket QR code is unavailable. You can still use the ticket number.",
      };
    }
  }, [entryId, queueUrl]);

  const [entry, setEntry] = useState<QueueStatusData | null>(null);
  const [peopleAhead, setPeopleAhead] = useState<number | null>(null);
  const [ewtMinutes, setEwtMinutes] = useState<number | null>(null);
  const [ewtUnavailable, setEwtUnavailable] = useState(false);
  const [waitReason, setWaitReason] = useState<"no_eligible_staff" | undefined>();
  const [isLoading, setIsLoading] = useState(true);
  const [isCancelling, setIsCancelling] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ticketQrCode, setTicketQrCode] = useState<{ url: string; dataUrl: string } | null>(null);
  const [ticketQrError, setTicketQrError] = useState<{ url: string; message: string } | null>(null);
  const statusRequestInFlight = useRef(false);
  const loadedEntryId = useRef<string | null>(null);
  const cancelledEntryId = useRef<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (statusRequestInFlight.current) return;
    if (!entryId) {
      setErrorMessage("Invalid queue entry.");
      setIsLoading(false);
      return;
    }

    statusRequestInFlight.current = true;
    setErrorMessage(null);

    try {
      const data = await fetchQueueStatus(entryId, loadedEntryId.current !== entryId);
      loadedEntryId.current = entryId;
      const queueEntry = data.entry as QueueStatusData;
      const locallyCancelled = cancelledEntryId.current === entryId;
      setEntry(locallyCancelled ? { ...queueEntry, status: "cancelled", position: null } : queueEntry);
      setPeopleAhead(locallyCancelled ? null : data.peopleAhead);
      const currentWait = data.wait.ewtMinutes;
      setWaitReason(data.wait.reason);
      if (!locallyCancelled && typeof currentWait === "number" && Number.isFinite(currentWait) && currentWait >= 0) {
        setEwtMinutes(currentWait);
        setEwtUnavailable(false);
      } else {
        setEwtMinutes(null);
        setEwtUnavailable(true);
      }
    } catch (error) {
      console.error("Queue status error:", error);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to load your queue status."
      );
    } finally {
      statusRequestInFlight.current = false;
      setIsLoading(false);
    }
  }, [entryId]);

  useEffect(() => {
    // Load initial queue data and subscribe to external realtime updates.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadStatus();

    const channel = supabaseClient
      .channel(`queue-status-${entryId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "queue_entries",
          filter: `id=eq.${entryId}`,
        },
        () => {
          loadStatus();
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "queue_entry_services",
          filter: `queue_entry_id=eq.${entryId}`,
        },
        () => {
          loadStatus();
        }
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          loadStatus();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.error("Queue status realtime connection failed:", status);
        }
      });
    const timer = window.setInterval(() => void loadStatus(), 15_000);
    window.addEventListener("online", loadStatus);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", loadStatus);
      supabaseClient.removeChannel(channel);
    };
  }, [entryId, loadStatus]);

  useEffect(() => {
    let active = true;
    const trackingUrl = ticketQrTarget.url;
    if (!isTicketView || !trackingUrl) return;

    QRCode.toDataURL(trackingUrl, {
      width: 192,
      margin: 1,
      errorCorrectionLevel: "M",
    }).then((dataUrl) => {
      if (active) {
        setTicketQrCode({ url: trackingUrl, dataUrl });
        setTicketQrError(null);
      }
    }).catch((error: unknown) => {
      console.error("Queue ticket QR generation failed:", error);
      if (active) setTicketQrError({
        url: trackingUrl,
        message: "Ticket QR code is unavailable. You can still use the ticket number.",
      });
    });

    return () => {
      active = false;
    };
  }, [isTicketView, ticketQrTarget.url]);

  async function handleCancel() {
    if (!entryId) return;
    if (!await confirm({
      title: "Leave the queue?",
      message: "Your place in the queue will be released, and this can't be undone.",
      confirmLabel: "Cancel visit",
      cancelLabel: "Keep my place",
      destructive: true,
      confirmButtonVariant: "danger",
      layout: "destructive",
    })) return;
    setIsCancelling(true);
    try {
      await cancelQueueEntry(entryId);
      cancelledEntryId.current = entryId;
      setEntry((current) => current ? { ...current, status: "cancelled", position: null } : current);
      setPeopleAhead(null);
      setEwtMinutes(null);
      setEwtUnavailable(true);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to cancel.");
    } finally {
      setIsCancelling(false);
    }
  }

  if (isLoading) {
    return (
      <div className="customer-gradient-page flex min-h-screen items-center justify-center p-3 sm:p-6">
        <div className="w-full max-w-lg rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5 text-[var(--app-ink)] shadow-xl sm:p-8">
          <div className="animate-pulse space-y-4">
            <div className="mx-auto h-4 w-40 rounded bg-gray-200" />
            <div className="mx-auto h-7 w-48 rounded bg-gray-200" />
            <div className="h-48 rounded-xl bg-gray-200" />
          </div>
        </div>
      </div>
    );
  }

  if (errorMessage || !entry) {
    return (
      <div className="customer-gradient-page flex min-h-screen items-center justify-center p-3 sm:p-6">
        <div className="w-full max-w-lg rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5 text-center shadow-xl sm:p-8">
          {!isKioskRoute && (
            <div className="mb-5 flex justify-start">
              <BackButton to="/" label="Back to customer queue" />
            </div>
          )}
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-clay/10">
            <span className="text-xl text-[var(--app-accent)]">!</span>
          </div>

          <h1 className="mt-4 text-lg font-semibold text-[var(--app-ink)]">
            Queue Status Unavailable
          </h1>

          <p role="alert" className="dashboard-error-message mt-2">
            {errorMessage ?? "Something went wrong."}
          </p>

          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              void loadStatus();
            }}
            className="mt-5 min-h-11 rounded-full bg-[var(--app-accent-strong)] px-5 py-2.5 text-sm font-semibold text-[var(--app-on-primary)] hover:opacity-90"
          >
            Try again
          </button>

          <Link
            to={isKioskRoute ? "/kiosk" : "/"}
            className="mt-3 inline-flex min-h-11 items-center rounded-full border border-[var(--app-border)] px-5 py-2.5 text-sm font-medium text-[var(--app-ink)] transition hover:bg-[var(--app-accent-soft)]"
          >
            {isKioskRoute ? "Return to kiosk" : "Join the Queue"}
          </Link>
        </div>
      </div>
    );
  }

  const isCancelled = entry.status === "cancelled";
  const canCancel = entry.status === "waiting";
  const hasInServiceItem = entry.assigned_service_seats.some((service) => service.status === "in_service");
  const hasCalledItem = entry.assigned_service_seats.some((service) => service.customerStage === "called");
  const customerStage = entry.status === "completed"
    ? "completed"
    : entry.status === "in_service" || hasInServiceItem
      ? "in_service"
      : entry.status === "waiting" && hasCalledItem
        ? "called"
        : entry.status;
  const ticketHeading = customerStage === "called"
    ? "You've been called"
    : customerStage === "in_service"
      ? "Service in progress"
      : customerStage === "completed"
        ? "Completed service ticket"
        : entry.status === "no_show"
          ? STATUS_LABELS[entry.status]
          : "Queue ticket";
  const ticketStatusLabel = customerStage === "called"
    ? "Called"
    : STATUS_LABELS[entry.status];
  const serviceSeatLabel = entry.assigned_service_seats.find(
    (item) => item.serviceSeatLabel
  )?.serviceSeatLabel;
  const customerStation = entry.assigned_service_seats.find(
    (item) => item.staffStationLabel || item.assignedStaffName
  );
  const joinedAt = new Date(entry.created_at).toLocaleString("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const displayWait = customerStage === "called" || customerStage === "in_service"
    ? "0 min"
    : customerStage !== "waiting"
      ? "—"
      : ewtMinutes === null
        ? typeof entry.predicted_wait_min === "number" && Number.isFinite(entry.predicted_wait_min) && entry.predicted_wait_min >= 0
          ? `About ${Math.ceil(entry.predicted_wait_min)} min at check-in`
          : waitReason === "no_eligible_staff"
            ? "Awaiting staff availability"
            : ewtUnavailable ? "Not available yet" : "Updating…"
        : `About ${Math.ceil(ewtMinutes)} min`;
  const position = entry.position === null
    ? peopleAhead === null ? "—" : String(peopleAhead + 1)
    : String(entry.position);
  const services = entry.assigned_service_seats;
  const queueStatusPath = `${isKioskRoute ? "/kiosk" : ""}/queue-status/${entry.id}`;
  const queueTicketPath = `${isKioskRoute ? "/kiosk" : ""}/queue-ticket/${entry.id}`;

  return (
    <div className={`customer-gradient-page min-h-screen text-[var(--app-ink)] ${
      isTicketView
        ? "customer-ticket-page flex flex-col items-center justify-center px-6 py-8 sm:px-10"
        : "customer-status-page px-4 py-5 sm:px-6 sm:py-8"
    }`}>
      <main id={isTicketView ? "queue-ticket" : "queue-status"} className={`mx-auto w-full ${isTicketView ? "max-w-2xl" : "max-w-3xl"} space-y-5`}>
        {!isTicketView && (
        <section className="overflow-hidden rounded-[1.75rem] border border-[var(--app-border)] bg-[var(--app-surface)] shadow-[var(--app-shadow)]">
          <div className="booking-queue-number-card relative p-5 sm:p-8">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] opacity-75">Lyn &amp; Co Salon and Spa</p>
            <h1 className="mt-2 font-display text-3xl font-semibold sm:text-4xl">
              {entry.status === "waiting" ? "You're in the queue" : ticketHeading}
            </h1>
            <div className="mt-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="flex items-center gap-2 text-sm font-medium opacity-80">
                  <TicketCheck size={18} aria-hidden="true" />
                  Queue number
                </p>
                <p className="mt-1 font-display text-6xl font-semibold leading-none tracking-tight sm:text-7xl">
                  {formatTicketNumber(entry.ticket_number)}
                </p>
              </div>
              {!isCancelled && <span className="inline-flex min-h-9 items-center gap-2 rounded-full border border-current/25 bg-current/10 px-4 text-sm font-semibold">
                <CheckCircle2 size={16} aria-hidden="true" />
                {ticketStatusLabel}
              </span>}
            </div>
            {entry.status === "cancelled" && <CancelledTicketStamp />}
          </div>

          <div className="p-5 sm:p-8">
            {!isCancelled && <div className="grid grid-cols-3 gap-2 sm:gap-3">
              <article className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 text-center sm:p-4">
                <Users size={20} className="mx-auto text-[var(--app-accent)]" aria-hidden="true" />
                <p className="mt-2 text-xs text-[var(--app-ink-muted)]">Position</p>
                <p className="mt-1 text-lg font-semibold text-[var(--app-ink)]">{position}</p>
              </article>
              <article className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 text-center sm:p-4">
                <Clock3 size={20} className="mx-auto text-[var(--app-accent)]" aria-hidden="true" />
                <p className="mt-2 text-xs text-[var(--app-ink-muted)]">Estimated wait</p>
                <p className="mt-1 text-sm font-semibold text-[var(--app-ink)]">{displayWait}</p>
              </article>
              <article className="rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 text-center sm:p-4">
                <MapPin size={20} className="mx-auto text-[var(--app-accent)]" aria-hidden="true" />
                <p className="mt-2 text-xs text-[var(--app-ink-muted)]">Queue status</p>
                <p className="mt-1 text-sm font-semibold text-[var(--app-ink)]">{STATUS_LABELS[entry.status]}</p>
              </article>
            </div>}

            <section className="mt-5 rounded-2xl border border-[var(--app-border)] p-4 sm:p-5" aria-labelledby="visit-details-title">
              <h2 id="visit-details-title" className="font-display text-xl font-semibold">Visit details</h2>
              <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-[var(--app-ink-muted)]">Customer</dt>
                  <dd className="mt-1 font-semibold">{entry.customer_name}</dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--app-ink-muted)]">Joined</dt>
                  <dd className="mt-1 font-semibold">{joinedAt}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-[var(--app-ink-muted)]">Services</dt>
                  <dd className="mt-1 font-semibold">
                    {services.length ? services.map((service) => service.serviceName).filter((name, index, list) => list.indexOf(name) === index).join(" · ") : "Service details will appear here"}
                  </dd>
                </div>
                {(customerStation || serviceSeatLabel) && (
                  <div className="sm:col-span-2">
                    <dt className="text-xs text-[var(--app-ink-muted)]">Station / stylist</dt>
                    <dd className="mt-1 font-semibold">
                      {[customerStation?.staffStationLabel, customerStation?.assignedStaffName, serviceSeatLabel].filter(Boolean).join(" · ")}
                    </dd>
                  </div>
                )}
              </dl>
              {entry.additional_notes && (
                <p className="mt-4 rounded-xl bg-[var(--app-accent-soft)] p-3 text-sm leading-relaxed">
                  {entry.additional_notes}
                </p>
              )}
              {entry.promo_code && entry.original_price !== null && entry.final_price !== null && (
                <div className="mt-4 border-t border-[var(--app-border)] pt-3">
                  <h3 className="text-sm font-semibold">Promotion applied</h3>
                  <dl className="mt-2 space-y-1.5 text-xs text-[var(--app-ink-muted)]">
                    <div className="flex justify-between gap-3"><dt>{entry.promotion_name ?? entry.promo_code}</dt><dd>{entry.promo_code}</dd></div>
                    <div className="flex justify-between gap-3"><dt>Discount</dt><dd>{entry.discount_percentage !== null
                      ? `${Number(entry.discount_percentage).toFixed(2).replace(/\.?0+$/, "")}%`
                      : entry.promotion_discount_type === "percentage"
                        ? `${Number(entry.promotion_discount_value ?? 0)}%`
                        : `₱${Number(entry.promotion_discount_value ?? entry.discount_amount).toFixed(2)}`}</dd></div>
                    <div className="flex justify-between gap-3 font-semibold text-[var(--app-ink)]"><dt>Final price</dt><dd>₱{Number(entry.final_price).toFixed(2)}</dd></div>
                  </dl>
                </div>
              )}
            </section>

            {!isCancelled && <div className="mt-5 rounded-2xl bg-[var(--app-accent-soft)] p-4 text-center" aria-live="polite" aria-atomic="true">
              <p className="text-sm font-semibold text-[var(--app-ink)]">
                {entry.status === "waiting" && peopleAhead !== null
                  ? peopleAhead === 0 ? "You're next" : `${peopleAhead} ${peopleAhead === 1 ? "customer" : "customers"} ahead`
                  : "We'll update this page as the queue moves"}
              </p>
              {entry.status === "waiting" && <p className="mt-1 text-xs text-[var(--app-ink-muted)]">We'll update this page as the queue moves.</p>}
              {entry.status === "in_service" && entry.assigned_service_seats
                .filter((service) => service.staffUpdate)
                .map((service) => (
                  <p key={service.id} className="mt-2 text-xs text-[var(--app-ink-muted)]" aria-live="polite">
                    {service.serviceName}: {service.staffUpdate}
                  </p>
                ))}
              {entry.status === "completed" && <p className="mt-1 text-xs text-[var(--app-ink-muted)]">Service completed.</p>}
              {entry.status === "no_show" && <p className="mt-1 text-xs text-[var(--app-ink-muted)]">Marked no-show.</p>}
            </div>}

            {!isCancelled && <QueueProgress
              status={entry.status}
              customerStage={customerStage}
              services={services.map((service) => ({
                id: service.id,
                name: service.serviceName,
                status: service.status,
                customerStage: service.customerStage,
              }))}
            />}

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {entry.status !== "cancelled" && (
                <Link
                  to={queueTicketPath}
                  className="inline-flex min-h-12 flex-1 items-center justify-center rounded-full bg-[var(--app-accent-strong)] px-5 text-sm font-semibold text-[var(--app-on-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
                >
                  View queue ticket
                </Link>
              )}
              {canCancel && (
                <button
                  type="button"
                  onClick={handleCancel}
                  disabled={isCancelling}
                  className="ui-action-cancel min-h-12 flex-1 rounded-full border px-5 text-sm font-semibold transition disabled:opacity-50"
                >
                  {isCancelling ? "Leaving…" : "Leave the queue"}
                </button>
              )}
              <Link
                to={isKioskRoute ? "/kiosk" : "/join-queue"}
                className="inline-flex min-h-12 items-center justify-center rounded-full border border-[var(--app-border)] px-5 text-sm font-semibold text-[var(--app-ink)] transition hover:bg-[var(--app-accent-soft)] sm:col-span-2"
              >
                Join another queue
              </Link>
            </div>
          </div>
        </section>
        )}

        {isTicketView && <section className="mx-auto w-full max-w-lg rounded-[1.75rem] border border-[var(--app-border)] bg-[var(--app-surface)] p-5 shadow-[var(--app-shadow)] sm:p-8" aria-labelledby="queue-ticket-title">
          <div className="relative text-center">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[var(--app-accent)]">Lyn &amp; Co Salon and Spa</p>
            <h1 id="queue-ticket-title" className="mt-2 font-display text-2xl font-semibold">Queue ticket</h1>
            <p className="mt-4 text-xs font-medium uppercase tracking-wide text-[var(--app-ink-muted)]">Ticket number</p>
            <p className="mt-1 font-display text-5xl font-semibold">{formatTicketNumber(entry.ticket_number)}</p>
            {!isCancelled && <p className="mt-2 inline-flex min-h-8 items-center rounded-full bg-[var(--app-accent-soft)] px-4 text-sm font-semibold">{ticketStatusLabel}</p>}
            {entry.status === "cancelled" && <CancelledTicketStamp />}
          </div>

          {!isCancelled && <div className="mt-5 grid grid-cols-3 gap-2 rounded-2xl border border-[var(--app-border)] p-3 text-center sm:gap-3 sm:p-4">
            <div>
              <p className="text-xs text-[var(--app-ink-muted)]">Position</p>
              <p className="mt-1 font-semibold">{position}</p>
            </div>
            <div>
              <p className="text-xs text-[var(--app-ink-muted)]">Estimated wait</p>
              <p className="mt-1 text-sm font-semibold">{displayWait}</p>
            </div>
            <div>
              <p className="text-xs text-[var(--app-ink-muted)]">Queue status</p>
              <p className="mt-1 text-sm font-semibold">{STATUS_LABELS[entry.status]}</p>
            </div>
          </div>}

          <div className="mx-auto mt-5 flex min-h-72 w-full max-w-80 items-center justify-center rounded-3xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4">
            {ticketQrCode?.url === ticketQrTarget.url ? (
              <img src={ticketQrCode.dataUrl} alt={`QR code for queue ticket ${entry.ticket_number}`} className="h-64 w-64 max-w-full rounded-xl" />
            ) : ticketQrTarget.error || ticketQrError?.url === ticketQrTarget.url ? (
              <p role="status" className="text-sm text-[var(--app-ink-muted)]">{ticketQrTarget.error ?? ticketQrError?.message}</p>
            ) : (
              <p role="status" className="text-sm text-[var(--app-ink-muted)]">Preparing your QR code…</p>
            )}
          </div>
          <p className="mt-4 text-sm text-[var(--app-ink-muted)]">Show this QR code at the salon kiosk to check in.</p>

          <div className="mt-5 border-t border-dashed border-[var(--app-border)] pt-4">
            <dl className="space-y-3 text-left text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-[var(--app-ink-muted)]">Visit</dt>
                <dd className="text-right font-semibold">{entry.customer_name} · Joined {joinedAt}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[var(--app-ink-muted)]">Services</dt>
                <dd className="text-right font-semibold">{services.length ? services.map((service) => service.serviceName).filter((name, index, list) => list.indexOf(name) === index).join(", ") : "Service details will appear here"}</dd>
              </div>
            </dl>
          </div>

          <div className="mt-6 flex flex-col gap-3">
            {ticketQrCode?.url === ticketQrTarget.url ? (
              <a
                href={ticketQrCode.dataUrl}
                download={`lyn-and-co-queue-${entry.ticket_number}.png`}
                className="inline-flex min-h-12 items-center justify-center rounded-full bg-[var(--app-accent-strong)] px-5 text-sm font-semibold text-[var(--app-on-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
              >
                Download QR
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="min-h-12 rounded-full bg-[var(--app-accent-strong)] px-5 text-sm font-semibold text-[var(--app-on-primary)] opacity-50"
              >
                Download QR
              </button>
            )}
            <Link to={queueStatusPath} className="inline-flex min-h-12 items-center justify-center rounded-full border border-[var(--app-border)] px-5 text-sm font-semibold text-[var(--app-ink)]">
              Back to status ticket
            </Link>
          </div>
        </section>}
      </main>
      {(customerStage === "waiting" || customerStage === "called") && <CustomerSalonMap />}
    </div>
  );
}
