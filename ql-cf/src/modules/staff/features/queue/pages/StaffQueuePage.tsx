import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Bell, Coffee, Play } from "lucide-react";
import { useAuth } from "@/shared/context/useAuth";
import { PhilippinePhoneInput } from "@/shared/components/PhilippinePhoneInput";
import { StatusBadge } from "@/shared/components/StatusBadge";
import { QueueProgress } from "@/shared/components/QueueProgress";
import { formatTicketNumber } from "@/shared/lib/ticketNumber";
import { hasStaffRole } from "@/shared/lib/staffRoles";
import {
  completeServiceItem,
  callStaffServiceItem,
  fetchAvailableStations,
  fetchServiceSeatOptions,
  serviceLaneForCategory,
  type QueueEntryRow,
  type QueueEntryServiceItem,
  type AvailableStation,
  type ServiceSeatOption,
  startStaffServiceItem,
  fetchStaffQueue,
  fetchQueueReferencePhoto,
  subscribeToQueueChanges,
  fetchQueueAddOnServices,
  addServiceToQueue,
  updateServiceProgress,
  cancelStaffQueueEntry,
  addManualQueueEntry,
  type QueueAddOnService,
  fetchQueueCrowdStatus,
  type QueueCrowdStatus,
  fetchStaffAvailability,
  updateStaffAvailability,
  fetchStaffRebalanceRequests,
  respondToStaffRebalanceRequest,
  type StaffRebalanceRequest,
  type StaffAvailability,
  type QueueSmsResult,
} from "../../../../admin/features/queue/services/queueAdminService";
import { ServiceSeatMapPicker } from "../../../../admin/features/queue/components/SalonMap";
import { useSalonHours } from "@/shared/hooks/useSalonHours";
import { formatSalonTime, isAppointmentWithinSalonHours } from "@/shared/lib/salonHours";
import { useFeedback } from "@/shared/components/FeedbackContext";

function chairsForCall(seats: ServiceSeatOption[], station: AvailableStation, category: string) {
  const sharedHairSeat = serviceLaneForCategory(category) === "nails"
    ? seats.find((seat) => seat.sharedWithVisit
      && (serviceLaneForCategory(seat.category) === "hair" || serviceLaneForCategory(seat.label) === "hair"))
    : undefined;
  const requiredSeatId = sharedHairSeat?.id ?? station.defaultCustomerServiceSeatId;
  return seats.map((seat) => ({
    ...seat,
    isEligible: seat.isEligible && (!requiredSeatId || requiredSeatId === seat.id),
  }));
}

function isSelectableChair(seat: ServiceSeatOption) {
  return seat.isEligible && (seat.status === "free" || seat.sharedWithVisit);
}

export default function StaffQueuePage() {
  const { currentUser } = useAuth();
  const { notify } = useFeedback();
  const { salonHours, salonHoursError } = useSalonHours();
  const [entries, setEntries] = useState<QueueEntryRow[]>([]);
  const [queueSearch, setQueueSearch] = useState("");
  const [queueFilter, setQueueFilter] = useState<"all" | "waiting" | "in_service">("all");
  const [crowdStatus, setCrowdStatus] = useState<QueueCrowdStatus | null>(null);
  const [staffAvailability, setStaffAvailability] = useState<StaffAvailability>("available");
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [rebalanceRequests, setRebalanceRequests] = useState<StaffRebalanceRequest[]>([]);
  const [respondingToRebalanceId, setRespondingToRebalanceId] = useState<string | null>(null);
  const [isUpdatingAvailability, setIsUpdatingAvailability] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [startingItemId, setStartingItemId] = useState<string | null>(null);
  const [callingItemId, setCallingItemId] = useState<string | null>(null);
  const [availableStations, setAvailableStations] = useState<AvailableStation[]>([]);
  const [availableServiceSeats, setAvailableServiceSeats] = useState<ServiceSeatOption[]>([]);
  const [serviceSeatOptions, setServiceSeatOptions] = useState<ServiceSeatOption[]>([]);
  const [selectedStationId, setSelectedStationId] = useState("");
  const [selectedServiceSeatId, setSelectedServiceSeatId] = useState("");
  const [stationsLoading, setStationsLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [calling, setCalling] = useState(false);
  const [completingItemId, setCompletingItemId] = useState<string | null>(null);
  const [customerUpdateDrafts, setCustomerUpdateDrafts] = useState<Record<string, string>>({});
  const [updatingCustomerItemId, setUpdatingCustomerItemId] = useState<string | null>(null);
  const [addOnServices, setAddOnServices] = useState<QueueAddOnService[]>([]);
  const [selectedAddOnByEntry, setSelectedAddOnByEntry] = useState<Record<string, string>>({});
  const [addingServiceEntryId, setAddingServiceEntryId] = useState<string | null>(null);
  const [pendingCancellation, setPendingCancellation] = useState<{ entryId: string; customerName: string; ticketNumber: number } | null>(null);
  const [referencePhoto, setReferencePhoto] = useState<string | null>(null);
  const [loadingReferencePhotoId, setLoadingReferencePhotoId] = useState<string | null>(null);
  const [cancellationReason, setCancellationReason] = useState("");
  const [isCancellingEntry, setIsCancellingEntry] = useState(false);
  const [isAddingWalkIn, setIsAddingWalkIn] = useState(false);
  const [manualCustomerName, setManualCustomerName] = useState("");
  const [manualContactNumber, setManualContactNumber] = useState("");
  const [manualServiceIds, setManualServiceIds] = useState<string[]>([]);
  const [manualPriority, setManualPriority] = useState<"regular" | "senior" | "pwd" | "vip">("regular");
  const [manualArrivalType, setManualArrivalType] = useState<"walk_in" | "appointment">("walk_in");
  const [manualAppointmentAt, setManualAppointmentAt] = useState("");
  const [manualPrivacyConsent, setManualPrivacyConsent] = useState(false);
  const [isSavingWalkIn, setIsSavingWalkIn] = useState(false);
  const staffId = currentUser?.id;
  const staffRole = currentUser?.staffRole;
  const isReceptionist = hasStaffRole(staffRole, "receptionist");

  const loadQueue = useCallback(async () => {
    if (!staffId) return;

    try {
      const queueEntries = await fetchStaffQueue(staffId, isReceptionist, staffRole);
      setEntries(queueEntries);
      setErrorMessage(null);
      setIsLoading(false);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Failed to load queue.");
    } finally {
      setIsLoading(false);
    }
  }, [staffId, isReceptionist, staffRole, notify]);

  useEffect(() => {
    let active = true;
    let crowdRequestInFlight = false;
    const refreshCrowdStatus = () => {
      if (crowdRequestInFlight) return;
      crowdRequestInFlight = true;
      void fetchQueueCrowdStatus()
        .then((crowd) => {
          if (active) setCrowdStatus(crowd);
        })
        .catch((error: unknown) => {
          if (active) notify("error", error instanceof Error ? error.message : "Unable to load queue crowd status.");
        })
        .finally(() => {
          crowdRequestInFlight = false;
        });
    };
    const refreshQueueExtras = () => {
      refreshCrowdStatus();
      void fetchStaffAvailability()
        .then((availability) => {
          if (active) setStaffAvailability(availability);
        })
        .catch((error: unknown) => {
          if (active) notify("error", error instanceof Error ? error.message : "Unable to load your availability.");
        });
      void fetchStaffRebalanceRequests()
        .then((requests) => {
          if (active) setRebalanceRequests(requests);
        })
        .catch((error: unknown) => {
          if (active) notify("error", error instanceof Error ? error.message : "Unable to load workload requests.");
        });
    };
    void refreshQueueExtras();
    const unsubscribe = subscribeToQueueChanges(refreshCrowdStatus);
    const timer = window.setInterval(() => void refreshQueueExtras(), 60_000);
    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [notify]);

  async function handleToggleAvailability() {
    setIsUpdatingAvailability(true);
    setErrorMessage(null);
    try {
      const nextStatus = staffAvailability === "available" ? "on_break" : "available";
      setStaffAvailability(await updateStaffAvailability(nextStatus));
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to update your availability.");
    } finally {
      setIsUpdatingAvailability(false);
    }
  }

  async function handleRebalanceResponse(request: StaffRebalanceRequest, response: "accepted" | "declined") {
    setRespondingToRebalanceId(request.id);
    setErrorMessage(null);
    try {
      await respondToStaffRebalanceRequest(request.id, response);
      setRebalanceRequests((current) => current.filter((item) => item.id !== request.id));
      setErrorMessage(null);
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to respond to workload request.");
    } finally {
      setRespondingToRebalanceId(null);
    }
  }

  useEffect(() => {
    // Load initial queue data and subscribe to external realtime updates.
    const initialLoad = window.setTimeout(() => void loadQueue(), 0);
    const unsubscribe = subscribeToQueueChanges(loadQueue);
    const timer = window.setInterval(() => void loadQueue(), 15_000);
    return () => {
      window.clearTimeout(initialLoad);
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [loadQueue]);

  useEffect(() => {
    void fetchQueueAddOnServices()
      .then(setAddOnServices)
      .catch((error: unknown) => notify("error", error instanceof Error ? error.message : "Unable to load services."));
  }, [notify]);

  async function handleComplete(itemId: string) {
    setCompletingItemId(itemId);
    setErrorMessage(null);
    try {
      const sms = await completeServiceItem(itemId);
      notify("success", `Service completed. ${getCustomerSmsOutcome(sms)}`);
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Failed to complete service.");
    } finally {
      setCompletingItemId(null);
    }
  }

  function getCustomerSmsOutcome(sms: QueueSmsResult | null) {
    if (sms?.sent) return "SMS sent to the customer.";
    if (sms?.queued) return "Customer SMS queued for delivery.";
    if (sms?.reason === "guest_no_phone") return "No customer phone number is on file; the update remains visible on the queue ticket.";
    if (sms?.reason === "gateway_not_configured") return "SMS was not sent because the gateway is not configured; the update remains visible on the queue ticket.";
    if (sms?.reason === "outbox_unavailable") return "SMS could not be queued because the SMS outbox migration is missing.";
    return "SMS delivery was not confirmed; check the API SMS configuration and logs.";
  }

  async function handleUpdateCustomer(itemId: string) {
    const message = (customerUpdateDrafts[itemId] ?? "").trim();
    if (!message) return;
    setUpdatingCustomerItemId(itemId);
    try {
      const sms = await updateServiceProgress(itemId, message);
      setCustomerUpdateDrafts((current) => ({ ...current, [itemId]: "" }));
      notify("success", `Customer update saved to their ticket. ${getCustomerSmsOutcome(sms)}`);
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to update the customer.");
    } finally {
      setUpdatingCustomerItemId(null);
    }
  }

  async function handleAddService(entryId: string) {
    const serviceId = selectedAddOnByEntry[entryId];
    if (!serviceId) return;
    setAddingServiceEntryId(entryId);
    setErrorMessage(null);
    try {
      await addServiceToQueue(entryId, serviceId);
      setSelectedAddOnByEntry((current) => ({ ...current, [entryId]: "" }));
      notify("success", "Service added to the visit.");
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to add service.");
    } finally {
      setAddingServiceEntryId(null);
    }
  }

  async function handleCancelEntry(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingCancellation || !cancellationReason.trim()) return;
    setIsCancellingEntry(true);
    setErrorMessage(null);
    try {
      await cancelStaffQueueEntry(pendingCancellation.entryId, cancellationReason.trim());
      setPendingCancellation(null);
      setCancellationReason("");
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to cancel queue visit.");
    } finally {
      setIsCancellingEntry(false);
    }
  }

  async function handleViewReferencePhoto(entryId: string) {
    setLoadingReferencePhotoId(entryId);
    setErrorMessage(null);
    try {
      setReferencePhoto(await fetchQueueReferencePhoto(entryId));
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to open the reference photo.");
    } finally {
      setLoadingReferencePhotoId(null);
    }
  }

  async function handleAddWalkIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    if (manualArrivalType === "appointment") {
      if (!salonHours) {
        setErrorMessage(salonHoursError ?? "Salon business hours are still loading. Please try again.");
        return;
      }
      if (!isAppointmentWithinSalonHours(manualAppointmentAt, salonHours)) {
        setErrorMessage(`Appointments must start during salon hours (${formatSalonTime(salonHours.openingTime)}–${formatSalonTime(salonHours.closingTime)}).`);
        return;
      }
    }
    setIsSavingWalkIn(true);
    try {
      await addManualQueueEntry({
        customerName: manualCustomerName.trim(),
        contactNumber: manualContactNumber.trim(),
        serviceIds: manualServiceIds,
        priorityType: manualPriority,
        arrivalType: manualArrivalType,
        appointmentAt: manualAppointmentAt || null,
        privacyConsent: manualPrivacyConsent,
      });
      setManualCustomerName("");
      setManualContactNumber("");
      setManualServiceIds([]);
      setManualPriority("regular");
      setManualArrivalType("walk_in");
      setManualAppointmentAt("");
      setManualPrivacyConsent(false);
      setIsAddingWalkIn(false);
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to add walk-in.");
    } finally {
      setIsSavingWalkIn(false);
    }
  }

  async function handleOpenCall(item: QueueEntryServiceItem) {
    if (staffAvailability === "on_break") {
      setErrorMessage("End your break before calling a customer.");
      return;
    }
    if (!currentUser) {
      setErrorMessage("Your staff session is unavailable. Please log in again.");
      return;
    }

    setErrorMessage(null);
    setCallingItemId(item.id);
    setSelectedStationId("");
    setSelectedServiceSeatId("");
    setAvailableStations([]);
    setServiceSeatOptions([]);
    setStationsLoading(true);
    try {
      const [stations, serviceSeats] = await Promise.all([
        fetchAvailableStations(item.category, currentUser.id, item.id),
        fetchServiceSeatOptions(item.category, item.id),
      ]);
      setAvailableStations(stations);
      setServiceSeatOptions(serviceSeats);
      const stationsWithChairs = stations.filter((candidate) =>
        chairsForCall(serviceSeats, candidate, item.category).some(isSelectableChair));
      const station = stationsWithChairs.find((candidate) => candidate.id === item.stationId)
        ?? stationsWithChairs[0] ?? stations[0];
      if (!station) {
        return;
      }
      setSelectedStationId(station.id);
      const availableSeats = chairsForCall(serviceSeats, station, item.category).filter(isSelectableChair);
      const assignedSeat = availableSeats.find((seat) => seat.id === item.customerServiceSeatId);
      setSelectedServiceSeatId(assignedSeat?.id ?? (availableSeats.length === 1 ? availableSeats[0].id : ""));
    } catch (error) {
      setCallingItemId(null);
      setServiceSeatOptions([]);
      setAvailableServiceSeats([]);
      notify("error", error instanceof Error ? error.message : "Failed to load service chairs.");
    } finally {
      setStationsLoading(false);
    }
  }

  async function handleCall(itemId: string) {
    if (!currentUser || !selectedServiceSeatId) {
      setErrorMessage("Please select a service chair before calling the customer.");
      return;
    }

    setCalling(true);
    setErrorMessage(null);
    try {
      const sms = await callStaffServiceItem(itemId, {
        customerServiceSeatId: selectedServiceSeatId,
        stationId: selectedStationId,
        staffId: currentUser.id,
      });
      notify("success", `Customer called. ${getCustomerSmsOutcome(sms)}`);
      setCallingItemId(null);
      setSelectedServiceSeatId("");
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Failed to call the customer.");
    } finally {
      setCalling(false);
    }
  }

  async function handleOpenAccept(item: QueueEntryServiceItem) {
    if (staffAvailability === "on_break") {
      setErrorMessage("End your break before starting a new service.");
      return;
    }
    if (!currentUser) {
      setErrorMessage("Your staff session is unavailable. Please log in again.");
      return;
    }
    if (item.customerStage !== "called" || !item.customerServiceSeatId) {
      setErrorMessage("Call the customer and assign a service chair before starting.");
      return;
    }

    setErrorMessage(null);
    setStartingItemId(item.id);
    setSelectedStationId("");
    setSelectedServiceSeatId("");
    setStationsLoading(true);
    try {
      const [stations, serviceSeats] = await Promise.all([
        fetchAvailableStations(item.category, currentUser.id, item.id),
        fetchServiceSeatOptions(item.category, item.id),
      ]);
      setAvailableStations(stations);
      const reservedStation = stations.find((candidate) => candidate.id === item.stationId);
      const station = reservedStation ?? stations[0];
      const sharedHairSeat = serviceLaneForCategory(item.category) === "nails"
        ? serviceSeats.find((seat) => seat.sharedWithVisit && serviceLaneForCategory(seat.category) === "hair")
        : undefined;
      const seatOptions = station?.defaultCustomerServiceSeatId && !sharedHairSeat
        ? serviceSeats.filter((seat) => seat.id === station.defaultCustomerServiceSeatId)
        : serviceSeats;
      setServiceSeatOptions(seatOptions);
      const availableSeats = seatOptions.filter((seat) =>
        seat.isEligible && (seat.status === "free" || seat.sharedWithVisit)
      );
      setAvailableServiceSeats(availableSeats);
      const selectedSeatId = sharedHairSeat?.id ?? station?.defaultCustomerServiceSeatId ?? item.customerServiceSeatId;
      const serviceSeat = availableSeats.find((seat) => seat.id === selectedSeatId);
      if (stations.length === 0 || !serviceSeat) {
        setStartingItemId(null);
        if (stations.length === 0) {
          setErrorMessage("No free station matches this service right now.");
        } else if (station?.defaultCustomerServiceSeatId) {
          setErrorMessage("The fixed service seat is no longer available. Restore it before starting this service.");
        } else if (availableSeats.length > 0) {
          await handleOpenCall(item);
        } else {
          setErrorMessage("The called chair is no longer available, and no free service chair matches this service.");
        }
      } else {
        setStarting(true);
        try {
          const sms = await startStaffServiceItem(item.id, station?.id ?? "", serviceSeat.id);
          notify("success", `Service started. ${getCustomerSmsOutcome(sms)}`);
          setStartingItemId(null);
          setSelectedStationId("");
          setSelectedServiceSeatId("");
          await loadQueue();
        } catch (error) {
          setStartingItemId(null);
          notify("error", error instanceof Error ? error.message : "Failed to start this service.");
        } finally {
          setStarting(false);
        }
      }
    } catch (error) {
      setStartingItemId(null);
      setServiceSeatOptions([]);
      setAvailableServiceSeats([]);
      notify("error", error instanceof Error ? error.message : "Failed to load stations and service chairs.");
    } finally {
      setStationsLoading(false);
    }
  }

  async function handleAccept(itemId: string) {
    if (staffAvailability === "on_break") {
      setErrorMessage("End your break before starting a new service.");
      return;
    }
    if (!currentUser || !selectedStationId || !selectedServiceSeatId) {
      setErrorMessage("Please select a station and confirm the assigned service chair first.");
      return;
    }

    setStarting(true);
    setErrorMessage(null);
    try {
      const sms = await startStaffServiceItem(itemId, selectedStationId, selectedServiceSeatId);
      notify("success", `Service started. ${getCustomerSmsOutcome(sms)}`);
      setStartingItemId(null);
      setSelectedStationId("");
      setSelectedServiceSeatId("");
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Failed to start this service.");
    } finally {
      setStarting(false);
    }
  }

  const visibleServiceItems = entries.flatMap((entry) =>
    entry.services
      .filter((item: QueueEntryServiceItem) => isReceptionist || item.canStaffHandle || item.status !== "pending")
      .map((item) => ({ entry, item }))
  ).filter(({ entry, item }) => {
    const query = queueSearch.trim().toLowerCase();
    const matchesSearch = !query
      || `${entry.customerName} ${entry.contactNumber} ${entry.ticketNumber} ${item.name}`.toLowerCase().includes(query);
    const matchesStatus = queueFilter === "all" || entry.status === queueFilter;
    return matchesSearch && matchesStatus;
  });
  const waitingVisits = entries.filter((entry) => entry.status === "waiting").length;
  const inServiceVisits = entries.filter((entry) => entry.status === "in_service").length;
  const assignedServices = entries.reduce((count, entry) =>
    count + entry.services.filter((item) => item.canStaffHandle && item.status === "pending").length, 0
  );
  const callingItem = visibleServiceItems.find(({ item }) => item.id === callingItemId)?.item;
  const callingStation = availableStations.find((station) => station.id === selectedStationId);
  const callingSeats = callingItem && callingStation
    ? chairsForCall(serviceSeatOptions, callingStation, callingItem.category)
    : [];
  const notificationCount = rebalanceRequests.length;

  return (
    <div className="staff-queue-page pastel-pink-gradient-page min-h-full text-ink">
      <header className="mx-auto max-w-[1600px] px-4 pt-5 sm:px-6 lg:px-8 lg:pt-7">
        <div className="flex min-h-16 flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] px-4 py-3 sm:px-5">
          <div className="flex items-center">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--app-ink-muted)]">
                {isReceptionist ? "Reception desk" : "Staff workspace"}
              </p>
              <h1 className="text-lg font-semibold leading-tight text-[var(--app-ink)] sm:text-xl">{isReceptionist ? "Queue desk" : "My queue"}</h1>
            </div>
          </div>
          <div className="flex min-w-0 items-center gap-2">
            <div className="relative">
              <button
                type="button"
                aria-label={notificationCount ? `Notifications, ${notificationCount} unread` : "Notifications"}
                aria-haspopup="dialog"
                aria-expanded={isNotificationsOpen}
                onClick={() => setIsNotificationsOpen((open) => !open)}
                className="relative inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink-muted)] transition hover:bg-[var(--app-surface-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
              >
                <Bell size={18} aria-hidden="true" />
                {notificationCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--app-accent)] px-1 text-[10px] font-bold text-white" aria-hidden="true">
                    {notificationCount > 9 ? "9+" : notificationCount}
                  </span>
                )}
              </button>
              {isNotificationsOpen && (
                <section
                  role="dialog"
                  aria-label="Staff notifications"
                  className="absolute right-0 top-12 z-50 max-h-[min(70dvh,28rem)] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 text-[var(--app-ink)] shadow-xl"
                >
                  <h2 className="text-sm font-semibold">Notifications</h2>
                  {notificationCount === 0 ? (
                    <p className="mt-2 text-xs leading-5 text-[var(--app-ink-muted)]">You’re all caught up. Workload requests will appear here.</p>
                  ) : (
                    <ul className="mt-3 space-y-2">
                      {rebalanceRequests.map((request) => (
                        <li key={`rebalance-${request.id}`} className="rounded-lg border border-[var(--app-border)] bg-[var(--app-surface-soft)] p-3">
                          <p className="text-xs font-semibold text-[var(--app-ink)]">Workload request · Ticket {formatTicketNumber(request.ticketNumber)}</p>
                          <p className="mt-1 text-xs leading-5 text-[var(--app-ink-muted)]">
                            {request.requestedByName} requested that you take {request.serviceName} for {request.customerName}.
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleToggleAvailability()}
              disabled={isUpdatingAvailability}
              className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-4 text-sm font-semibold transition hover:bg-[var(--app-surface-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)] disabled:cursor-not-allowed disabled:opacity-50 ${
                staffAvailability === "available"
                  ? "border-[var(--app-border)] bg-[var(--app-surface)] text-[var(--app-ink)]"
                  : "border-[var(--app-ink)] bg-[var(--app-ink)] text-[var(--app-surface)]"
              }`}
            >
              {staffAvailability === "available" ? <Coffee size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
              {isUpdatingAvailability ? "Saving…" : staffAvailability === "available" ? "Start break" : "End break"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6 lg:px-8 lg:py-6">
        {staffAvailability === "on_break" && (
          <p role="status" className="mb-4 rounded-lg border border-gold/30 bg-gold-light px-4 py-3 text-sm text-ink/75">
            You are on break. New services are paused; you can finish a service already in progress.
          </p>
        )}
        {rebalanceRequests.length > 0 && (
          <section aria-labelledby="rebalance-requests-title" className="mb-5 rounded-xl border border-sage/30 bg-white p-4 shadow-sm">
            <h2 id="rebalance-requests-title" className="font-display text-lg font-semibold text-ink">Workload rebalance requests</h2>
            <p className="mt-1 text-sm text-ink/60">Accepting assigns you the waiting service; declining leaves the current assignment unchanged.</p>
            <ul className="mt-3 space-y-3">
              {rebalanceRequests.map((request) => (
                <li key={request.id} className="flex flex-col gap-3 rounded-lg border border-mist p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-ink">
                      Ticket {formatTicketNumber(request.ticketNumber)} · {request.customerName}
                    </p>
                    <p className="mt-1 text-xs text-ink/60">{request.serviceName} · {request.serviceCategory}</p>
                    <p className="mt-1 text-xs text-ink/50">Proposed by {request.requestedByName} from {request.fromStaffName}</p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={respondingToRebalanceId === request.id || staffAvailability === "on_break"}
                      onClick={() => void handleRebalanceResponse(request, "accepted")}
                      className="ui-button-primary min-h-9 rounded-lg px-3 text-xs disabled:opacity-40"
                    >
                      {respondingToRebalanceId === request.id ? "Saving…" : "Accept"}
                    </button>
                    <button
                      type="button"
                      disabled={respondingToRebalanceId === request.id}
                      onClick={() => void handleRebalanceResponse(request, "declined")}
                      className="min-h-9 rounded-lg border border-mist px-3 text-xs font-semibold text-ink/70 disabled:opacity-40"
                    >
                      Decline
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="mb-4 flex justify-end">
          <button type="button" onClick={() => setIsAddingWalkIn((open) => !open)} className="ui-button-primary">
            {isAddingWalkIn ? "Close walk-in form" : "Add walk-in"}
          </button>
        </div>
        {isAddingWalkIn && (
          <form onSubmit={(event) => void handleAddWalkIn(event)} className="mb-5 grid gap-3 rounded-xl border border-mist bg-white p-4 shadow-sm sm:grid-cols-2">
            <label className="text-xs font-medium text-ink/70">
              Customer name
              <input required maxLength={100} value={manualCustomerName} onChange={(event) => setManualCustomerName(event.target.value)} className="dashboard-filter-control mt-1 block w-full" />
            </label>
            <label className="text-xs font-medium text-ink/70">
              Mobile number
              <PhilippinePhoneInput required value={manualContactNumber} onChange={setManualContactNumber} className="mt-1" />
            </label>
            <fieldset className="rounded-lg border border-mist p-3 sm:col-span-2">
              <legend className="px-1 text-xs font-medium text-ink/70">Select services</legend>
              <div className="grid max-h-36 gap-2 overflow-y-auto sm:grid-cols-2">
                {addOnServices.map((service) => (
                  <label key={service.id} className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={manualServiceIds.includes(service.id)} onChange={(event) => setManualServiceIds((current) => event.target.checked ? [...current, service.id] : current.filter((id) => id !== service.id))} />
                    <span>{service.name} · ₱{Number(service.price).toFixed(2)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="text-xs font-medium text-ink/70">
              Customer type
              <select value={manualPriority} onChange={(event) => setManualPriority(event.target.value as typeof manualPriority)} className="dashboard-filter-control mt-1 block w-full">
                <option value="regular">Regular</option><option value="senior">Senior</option><option value="pwd">PWD</option><option value="vip">VIP</option>
              </select>
            </label>
            <label className="text-xs font-medium text-ink/70">
              Visit type
              <select value={manualArrivalType} onChange={(event) => setManualArrivalType(event.target.value as typeof manualArrivalType)} className="dashboard-filter-control mt-1 block w-full">
                <option value="walk_in">Walk-in</option><option value="appointment">Phone booking</option>
              </select>
            </label>
            {manualArrivalType === "appointment" && (
              <label className="text-xs font-medium text-ink/70">
                Appointment time
                <input required type="datetime-local" value={manualAppointmentAt} onChange={(event) => setManualAppointmentAt(event.target.value)} disabled={!salonHours} className="dashboard-filter-control mt-1 block w-full" />
              </label>
            )}
            {manualArrivalType === "appointment" && (
              salonHoursError
                ? <p role="alert" className="text-xs text-clay sm:col-span-2">Unable to verify appointment times: {salonHoursError}</p>
                : salonHours
                  ? <p className="text-xs text-ink/65 sm:col-span-2">Appointments must start during salon hours ({formatSalonTime(salonHours.openingTime)}–{formatSalonTime(salonHours.closingTime)}).</p>
                  : <p role="status" className="text-xs text-ink/65 sm:col-span-2">Loading salon hours…</p>
            )}
            <label className="flex items-start gap-2 text-xs text-ink/70">
              <input type="checkbox" checked={manualPrivacyConsent} onChange={(event) => setManualPrivacyConsent(event.target.checked)} className="mt-0.5" />
              Customer was informed of the privacy notice and consented to joining the queue.
            </label>
            <button type="submit" disabled={isSavingWalkIn || manualServiceIds.length === 0 || !manualPrivacyConsent || (manualArrivalType === "appointment" && !salonHours)} className="ui-button-primary sm:col-span-2">
              {isSavingWalkIn ? "Adding…" : "Add to queue"}
            </button>
          </form>
        )}
        {errorMessage && (
          <p role="alert" className="dashboard-error-message mb-4">
            {errorMessage}
          </p>
        )}
        {crowdStatus?.arrivalSurge && (
          <p role="alert" className="dashboard-error-message mb-4 font-semibold">
            Arrival surge: {crowdStatus.recentArrivals} visits joined in the last {crowdStatus.arrivalWindowMinutes} minutes.
          </p>
        )}
        {crowdStatus?.crowded && (
          <p role="alert" className="dashboard-error-message mb-4 font-semibold">
            Queue crowding alert: {crowdStatus.waiting} customers are waiting (threshold {crowdStatus.threshold}).
          </p>
        )}

        <section aria-label="Queue summary" className="staff-queue-summary mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
          {[
            { label: "Waiting visits", value: waitingVisits },
            { label: "In service", value: inServiceVisits },
            { label: isReceptionist ? "Queue entries" : "Services for you", value: isReceptionist ? entries.length : assignedServices },
          ].map((stat) => (
            <div key={stat.label} className="staff-queue-metric rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-3 sm:p-4">
              <p className="ui-metadata font-semibold">{stat.label}</p>
              <p className="mt-1 font-display text-2xl font-semibold text-ink">{stat.value}</p>
            </div>
          ))}
        </section>

        <div className="mb-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <label htmlFor="staff-queue-search" className="sr-only">Search queue</label>
          <input
            id="staff-queue-search"
            type="search"
            value={queueSearch}
            onChange={(event) => setQueueSearch(event.target.value)}
            placeholder="Search customer, ticket, phone, or service"
            className="dashboard-filter-control min-h-11 w-full"
          />
          <label className="sr-only" htmlFor="staff-queue-filter">Filter queue status</label>
          <select
            id="staff-queue-filter"
            value={queueFilter}
            onChange={(event) => setQueueFilter(event.target.value as typeof queueFilter)}
            className="dashboard-filter-control min-h-11 min-w-40"
          >
            <option value="all">All active visits</option>
            <option value="waiting">Waiting</option>
            <option value="in_service">In service</option>
          </select>
        </div>

        {isLoading ? (
          <div className="h-40 animate-pulse rounded-2xl bg-white" />
        ) : visibleServiceItems.length === 0 ? (
          <div className="rounded-2xl border border-mist bg-white p-10 text-center">
            <p className="text-sm font-semibold">{entries.length === 0 ? "No active queue visits" : "No visits match your search or filter"}</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {visibleServiceItems.map(({ entry, item }) => {
              const isFirstVisibleItem = visibleServiceItems.find(({ entry: candidate }) => candidate.id === entry.id)?.item.id === item.id;
              const activeServices = entry.services.filter((service) => service.status === "in_service");
              const activeHairService = activeServices.find((service) => serviceLaneForCategory(service.category) === "hair");
              const canOverlapWithHair = activeServices.length === 1
                && Boolean(activeHairService?.customerServiceSeatId)
                && activeHairService?.assignedStaffId !== currentUser?.id
                && serviceLaneForCategory(item.category) === "nails";
              const hairServiceWaiting = serviceLaneForCategory(item.category) === "nails"
                && entry.services.some((service) =>
                  service.status === "pending" && serviceLaneForCategory(service.category) === "hair"
                );
              const canStartNow = activeServices.length === 0
                ? !hairServiceWaiting
                : canOverlapWithHair;
              const serviceQueueLabel = item.status === "pending" && canOverlapWithHair
                ? item.customerStage === "called" ? "Called · ready to overlap" : "Ready to call alongside hair service"
                : item.status === "pending" && entry.status === "in_service"
                  ? "Up next"
                : item.status === "pending"
                  ? item.customerStage === "called" ? "Called" : "Waiting"
                  : item.status === "in_service" ? "In service"
                    : item.status === "completed" ? "Completed" : "Cancelled";
              return (
              <li key={item.id} className="staff-queue-card rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-semibold text-ink">{item.name}</p>
                    <p className="mt-1 text-sm text-ink/60">Ticket {formatTicketNumber(entry.ticketNumber)} · {entry.customerName}</p>
                    <p className="text-sm text-ink/55">
                      Queue status: {entry.status === "waiting" ? `Waiting · position ${entry.position ?? "—"}` : "In service"} · {entry.contactNumber}
                    </p>
                    {(entry.priorityType === "senior" || entry.priorityType === "pwd") && (
                      <p className="mt-1 text-xs font-semibold text-gold">Self-reported priority: check a valid ID in person. The system does not verify documents.</p>
                    )}
                    {item.preferredStaffId && (
                      <p className="mt-1 text-sm font-medium text-ink/65">
                        Customer requested {item.preferredStaffId === currentUser?.id ? "you" : "another stylist"}
                      </p>
                    )}
                    {isFirstVisibleItem && (entry.additionalNotes || entry.referencePhotoPath) && (
                      <div className="mt-2 rounded-lg bg-porcelain/70 p-3">
                        {entry.additionalNotes && <p className="text-sm italic text-ink/70">Note: {entry.additionalNotes}</p>}
                        {entry.referencePhotoPath && (
                          <button
                            type="button"
                            onClick={() => void handleViewReferencePhoto(entry.id)}
                            disabled={loadingReferencePhotoId === entry.id}
                            className="mt-2 rounded-lg border border-mist px-3 py-1.5 text-xs font-semibold text-sage-deep hover:bg-sage-light disabled:opacity-50"
                          >
                            {loadingReferencePhotoId === entry.id ? "Opening photo…" : "View reference photo"}
                          </button>
                        )}
                      </div>
                    )}
                    <p className="mt-1 text-sm font-semibold text-sage-deep">
                      Station: {item.stationLabel ?? "Not assigned"} · Service seat: {item.customerServiceSeatLabel ?? "Not assigned"}
                    </p>
                    <p className="mt-1 text-sm text-ink/60">
                      {serviceQueueLabel}
                    </p>
                  </div>
                  <StatusBadge status={item.status === "pending" ? item.customerStage : item.status}>
                    {serviceQueueLabel}
                  </StatusBadge>
                </div>
                {isFirstVisibleItem && (
                  <div className="mt-3">
                    <QueueProgress
                      status={entry.status}
                      customerStage={entry.services.some((service) => service.status === "in_service") ? "in_service" : "waiting"}
                      services={entry.services.map((service) => ({
                        id: service.id,
                        name: service.name,
                        status: service.status,
                        customerStage: service.customerStage,
                      }))}
                    />
                  </div>
                )}

                <div className="mt-3 border-t border-mist pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {item.status === "in_service" && item.staffUpdate && (
                      <p className="min-w-0 flex-1 text-sm text-ink/65">{item.staffUpdate}</p>
                    )}
                    {item.status === "pending" && item.canStaffHandle && (
                      <button
                        type="button"
                        onClick={() => void (item.customerStage === "called" && item.customerServiceSeatId
                          ? handleOpenAccept(item)
                          : handleOpenCall(item))}
                        disabled={startingItemId === item.id || callingItemId === item.id || staffAvailability === "on_break" || !canStartNow}
                        title={!canStartNow && hairServiceWaiting
                          ? "Start the hair service first; the foot/nail service can overlap after the customer is seated."
                          : undefined}
                        className="ui-button-primary disabled:opacity-50"
                      >
                        {callingItemId === item.id ? "Calling..." : startingItemId === item.id
                          ? "Loading..."
                          : item.customerStage === "called" && item.customerServiceSeatId
                            ? "Start service"
                            : "Call customer"}
                      </button>
                    )}
                    {item.status === "pending" && item.canStaffHandle
                      && item.customerStage === "called" && item.customerServiceSeatId && (
                        <button
                          type="button"
                          onClick={() => void handleOpenCall(item)}
                          disabled={startingItemId === item.id || callingItemId === item.id || staffAvailability === "on_break" || !canStartNow}
                          className="ui-button-secondary disabled:opacity-50"
                        >
                          Change chair
                        </button>
                      )}
                    {item.status === "pending" && !canStartNow && serviceLaneForCategory(item.category) === "nails" && (
                      <p className="w-full text-xs text-ink/55">
                        {activeHairService?.assignedStaffId === currentUser?.id
                          ? "A different qualified staff member must handle the foot/nail service while hair work is in progress."
                          : hairServiceWaiting
                            ? "Start the hair service first; this foot/nail service can then use the same hair chair."
                            : "Finish the current service before starting another."}
                      </p>
                    )}
                    {item.status === "in_service" && item.assignedStaffId === currentUser?.id && (
                      <button
                        type="button"
                        onClick={() => handleComplete(item.id)}
                        disabled={completingItemId === item.id}
                        className="ui-button-primary disabled:opacity-50"
                      >
                        {completingItemId === item.id ? "Completing..." : "Complete service"}
                      </button>
                    )}
                  </div>
                  {item.status === "in_service" && item.assignedStaffId === currentUser?.id && (
                    <form
                      className="mt-3 flex flex-wrap gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void handleUpdateCustomer(item.id);
                      }}
                    >
                      <label className="sr-only" htmlFor={`customer-update-${item.id}`}>
                        Update {entry.customerName} about their service
                      </label>
                      <input
                        id={`customer-update-${item.id}`}
                        type="text"
                        maxLength={160}
                        value={customerUpdateDrafts[item.id] ?? ""}
                        onChange={(event) => setCustomerUpdateDrafts((current) => ({
                          ...current,
                          [item.id]: event.target.value,
                        }))}
                        placeholder="Send a short customer update…"
                        className="dashboard-filter-control min-w-0 flex-1 outline-none focus:border-sage"
                      />
                      <button
                        type="submit"
                        disabled={!customerUpdateDrafts[item.id]?.trim() || updatingCustomerItemId === item.id}
                        className="dashboard-primary-action min-h-10 rounded-md px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {updatingCustomerItemId === item.id ? "Sending…" : "Update customer"}
                      </button>
                    </form>
                  )}
                </div>
                {isFirstVisibleItem && (entry.status === "waiting" || entry.status === "in_service") && (
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-mist pt-3">
                    <select
                      aria-label={`Add a service for ${entry.customerName}`}
                      value={selectedAddOnByEntry[entry.id] ?? ""}
                      onChange={(event) => setSelectedAddOnByEntry((current) => ({ ...current, [entry.id]: event.target.value }))}
                      className="dashboard-filter-control min-w-0 flex-1 outline-none focus:border-sage"
                    >
                      <option value="">Add an available service…</option>
                      {addOnServices.map((service) => (
                        <option key={service.id} value={service.id} disabled={entry.services.some((queued) =>
                          queued.serviceId === service.id && (queued.status === "pending" || queued.status === "in_service"))}>
                          {service.name} · ₱{Number(service.price).toFixed(2)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleAddService(entry.id)}
                      disabled={!selectedAddOnByEntry[entry.id] || addingServiceEntryId === entry.id}
                      className="dashboard-primary-action min-h-10 rounded-md px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {addingServiceEntryId === entry.id ? "Adding…" : "Add service"}
                    </button>
                  </div>
                )}
                {isFirstVisibleItem && entry.status === "waiting" && (
                  <div className="mt-3 flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setPendingCancellation({
                          entryId: entry.id,
                          customerName: entry.customerName,
                          ticketNumber: entry.ticketNumber,
                        });
                        setCancellationReason("");
                      }}
                      className="ui-action-cancel min-h-10 rounded-md border px-4 text-sm font-semibold transition-colors"
                    >
                      Cancel visit
                    </button>
                  </div>
                )}
              </li>
              );
            })}
          </ul>
        )}
      </main>
      {startingItemId && (
        <div className="fixed inset-0 z-[100] flex items-end justify-center bg-ink/35 p-0 backdrop-blur-sm sm:items-center sm:p-5" onMouseDown={(event) => { if (event.target === event.currentTarget && !starting) { setStartingItemId(null); setSelectedStationId(""); } }}>
          <section role="dialog" aria-modal="true" aria-labelledby="station-dialog-title" className="max-h-[min(92dvh,900px)] w-full min-w-0 overflow-y-auto rounded-t-2xl border border-[var(--app-border)] bg-white p-5 shadow-2xl sm:max-w-2xl sm:rounded-2xl sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-sage-deep">Start service</p>
                <h2 id="station-dialog-title" className="mt-1 font-display text-xl font-semibold text-ink">Assign a station and chair</h2>
                <p className="mt-1 text-sm text-ink/60">{visibleServiceItems.find(({ item }) => item.id === startingItemId)?.item.name}</p>
              </div>
              <button type="button" aria-label="Close dialog" disabled={starting} onClick={() => { setStartingItemId(null); setSelectedStationId(""); }} className="dashboard-icon-control flex h-9 w-9 items-center justify-center text-ink/65 transition-colors hover:text-ink disabled:opacity-50">×</button>
            </div>
            {stationsLoading ? <p className="mt-5 rounded-lg bg-sage-light/60 p-4 text-sm text-ink/65">Finding available stations and service chairs…</p> : (
              <div className="mt-5 space-y-3">
                {availableStations.length === 0 ? <p role="alert" className="dashboard-error-message">No free station matches this service right now.</p> : (
                  <label className="block text-xs font-semibold text-ink/65">Available station
                    <select value={selectedStationId} onChange={(event) => setSelectedStationId(event.target.value)} disabled={starting} className="dashboard-filter-control mt-1 w-full" aria-label="Select station">
                      <option value="">Select station</option>
                      {availableStations.map((station) => <option key={station.id} value={station.id}>{station.label}</option>)}
                    </select>
                  </label>
                )}
                {serviceSeatOptions.length === 0 ? (
                  <p role="alert" className="dashboard-error-message">No service chairs are configured on the salon map.</p>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-ink/65">Customer's called chair</p>
                    <ServiceSeatMapPicker
                      seats={serviceSeatOptions}
                      selectedSeatId={selectedServiceSeatId}
                      onSelect={setSelectedServiceSeatId}
                      disabled={starting || visibleServiceItems.find(({ item }) => item.id === startingItemId)?.item.customerStage === "called"}
                    />
                    {availableServiceSeats.length === 0 && (
                      <p role="alert" className="dashboard-error-message text-xs">No free service chair matches this service right now.</p>
                    )}
                  </div>
                )}
              </div>
            )}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" disabled={starting} onClick={() => { setStartingItemId(null); setSelectedStationId(""); }} className="form-cancel-action rounded-lg px-4 text-sm font-semibold">Cancel</button>
              <button type="button" onClick={() => void handleAccept(startingItemId)} disabled={stationsLoading || starting || !selectedStationId || !selectedServiceSeatId} className="dashboard-primary-action rounded-lg px-4 text-sm font-semibold disabled:opacity-50">{starting ? "Starting..." : "Confirm and start"}</button>
            </div>
          </section>
        </div>
      )}
      {callingItemId && (
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center bg-ink/35 p-0 backdrop-blur-sm sm:items-center sm:p-5"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !calling) {
              setCallingItemId(null);
              setSelectedServiceSeatId("");
            }
          }}
        >
          <section role="dialog" aria-modal="true" aria-labelledby="call-customer-title" className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-[var(--app-border)] bg-white p-5 shadow-2xl sm:max-w-md sm:rounded-2xl sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-sage-deep">Call customer</p>
                <h2 id="call-customer-title" className="mt-1 font-display text-xl font-semibold text-ink">Assign a chair and send the call</h2>
                <p className="mt-1 text-sm text-ink/60">{visibleServiceItems.find(({ item }) => item.id === callingItemId)?.item.name}</p>
              </div>
              <button type="button" aria-label="Close dialog" disabled={calling} onClick={() => { setCallingItemId(null); setSelectedServiceSeatId(""); }} className="dashboard-icon-control flex h-9 w-9 items-center justify-center text-ink/65 transition-colors hover:text-ink disabled:opacity-50">×</button>
            </div>
            {stationsLoading ? (
              <p className="mt-5 rounded-lg bg-sage-light/60 p-4 text-sm text-ink/65">Finding available service chairs…</p>
            ) : availableStations.length === 0 ? (
              <p role="alert" className="dashboard-error-message mt-5">No free station matches this service right now.</p>
            ) : (
              <div className="mt-5 space-y-2">
                <label className="block text-xs font-semibold text-ink/65">
                  Station
                  <select value={selectedStationId} disabled={calling} onChange={(event) => {
                    setSelectedStationId(event.target.value);
                    setSelectedServiceSeatId("");
                  }} className="dashboard-filter-control mt-1 w-full">
                    {availableStations.map((station) => <option key={station.id} value={station.id}>{station.label}</option>)}
                  </select>
                </label>
                <p className="text-xs font-semibold text-ink/65">Choose an available chair for the customer to proceed to</p>
                <ServiceSeatMapPicker
                  seats={callingSeats}
                  selectedSeatId={selectedServiceSeatId}
                  onSelect={setSelectedServiceSeatId}
                  disabled={calling}
                />
                {!callingSeats.some(isSelectableChair) && (
                  <p role="status" className="text-xs text-ink/65">No eligible chair is available for this station. Try another station if one is listed.</p>
                )}
              </div>
            )}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" disabled={calling} onClick={() => { setCallingItemId(null); setSelectedServiceSeatId(""); }} className="form-cancel-action rounded-lg px-4 text-sm font-semibold">Cancel</button>
              <button type="button" onClick={() => void handleCall(callingItemId)} disabled={stationsLoading || calling || !callingSeats.some((seat) => seat.id === selectedServiceSeatId && isSelectableChair(seat))} className="dashboard-primary-action rounded-lg px-4 text-sm font-semibold disabled:opacity-50">{calling ? "Calling..." : callingItem?.customerStage === "called" ? "Update chair and call" : "Call customer"}</button>
            </div>
          </section>
        </div>
      )}
      {pendingCancellation && (
        <div className="fixed inset-0 z-[100] flex items-end justify-center bg-ink/35 p-0 backdrop-blur-sm sm:items-center sm:p-5">
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-visit-title"
            onSubmit={(event) => void handleCancelEntry(event)}
            className="w-full rounded-t-2xl border border-[var(--app-border)] bg-white p-5 shadow-2xl sm:max-w-md sm:rounded-2xl sm:p-6"
          >
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-clay">Queue update</p>
            <h2 id="cancel-visit-title" className="mt-1 font-display text-xl font-semibold text-ink">
              Cancel ticket {formatTicketNumber(pendingCancellation.ticketNumber)}?
            </h2>
            <p className="mt-1 text-sm text-ink/60">{pendingCancellation.customerName}'s waiting visit will be removed from the active queue.</p>
            <label htmlFor="cancellation-reason" className="mt-4 block text-sm font-semibold text-ink/75">
              Reason
              <textarea
                id="cancellation-reason"
                required
                maxLength={240}
                value={cancellationReason}
                onChange={(event) => setCancellationReason(event.target.value)}
                className="dashboard-filter-control mt-1.5 min-h-24 w-full resize-y"
                placeholder="For example: customer requested cancellation"
              />
            </label>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={isCancellingEntry}
                onClick={() => setPendingCancellation(null)}
                className="form-cancel-action min-h-10 rounded-lg px-4 text-sm font-semibold"
              >
                Keep visit
              </button>
              <button
                type="submit"
                disabled={isCancellingEntry || !cancellationReason.trim()}
                className="ui-button-danger disabled:opacity-50"
              >
                {isCancellingEntry ? "Cancelling…" : "Confirm cancellation"}
              </button>
            </div>
          </form>
        </div>
      )}
      {referencePhoto && createPortal(
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-ink/60 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setReferencePhoto(null);
        }}>
          <div role="dialog" aria-modal="true" aria-labelledby="staff-reference-photo-title" className="w-full max-w-2xl rounded-2xl border border-mist bg-white p-4 shadow-2xl sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 id="staff-reference-photo-title" className="font-display text-lg font-semibold text-ink">Customer reference photo</h2>
              <button type="button" aria-label="Close reference photo" onClick={() => setReferencePhoto(null)} className="rounded-lg px-2 text-xl text-ink/50 hover:bg-porcelain">×</button>
            </div>
            <img src={referencePhoto} alt="Customer-provided service reference" className="mx-auto max-h-[75dvh] max-w-full rounded-lg object-contain" />
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
