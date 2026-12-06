import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { GripVertical, X } from "lucide-react";
import { PhilippinePhoneInput } from "@/shared/components/PhilippinePhoneInput";
import {
  fetchActiveQueue,
  fetchQueueCustomerDetails,
  fetchQueueReferencePhoto,
  fetchQueueAddOnServices,
  fetchQueueCrowdStatus,
  addServiceToQueue,
  replaceQueuedService,
  addManualQueueEntry,
  subscribeToQueueChanges,
  updateQueueEntryStatus,
  reorderQueueEntry,
  requestWorkloadRebalance,
  startServiceItem,
  callStaffServiceItem,
  completeServiceItem,
  fetchAvailableStations,
  fetchServiceSeatOptions,
  serviceLaneForCategory,
  type QueueEntryRow,
  type QueueEntryServiceItem,
  type QueueCustomerDetails,
  type AvailableStation,
  type ServiceSeatOption,
  type QueueAddOnService,
  type QueueCrowdStatus,
} from "../services/queueAdminService";
import { ServiceSeatMapPicker } from "./SalonMap";
import { fetchStaffAccounts, type StaffAccountRow } from "../../staff/services/adminService";
import { fetchStations } from "../services/stationService";
import { formatTicketNumber } from "@/shared/lib/ticketNumber";
import { QueueProgress } from "@/shared/components/QueueProgress";
import { useSalonHours } from "@/shared/hooks/useSalonHours";
import { formatSalonTime, isAppointmentWithinSalonHours } from "@/shared/lib/salonHours";
import { useFeedback } from "@/shared/components/FeedbackContext";
import { parseStaffRoles } from "@/shared/lib/staffRoles";

const PRIORITY_LABELS: Record<string, string> = {
  regular: "Regular",
  senior: "Senior · Check ID",
  pwd: "PWD · Check ID",
  vip: "VIP",
};

const PRIORITY_STYLES: Record<string, string> = {
  regular: "bg-porcelain text-ink/50",
  senior: "bg-gold-light text-gold",
  pwd: "bg-gold-light text-gold",
  vip: "bg-clay-light text-clay",
};

const TAG_STYLES: Record<string, string> = {
  sage: "bg-sage-light text-sage-deep",
  clay: "bg-clay-light text-clay",
  gold: "bg-gold-light text-ink/75",
  info: "bg-info-soft text-info",
};

function staffCanPerformCategory(staffRole: string | null, category: string) {
  const roles = parseStaffRoles(staffRole);
  const lane = serviceLaneForCategory(category);
  if (lane === "hair") return roles.includes("hairstylist");
  if (lane === "nails") return roles.includes("nail_technician");
  return roles.length === 1 && roles[0] === "receptionist";
}

export function QueueOverview({
  selectedServiceItemId = null,
  onExternalCustomerSelected,
  onQueueChanged,
}: {
  selectedServiceItemId?: string | null;
  onExternalCustomerSelected?: () => void;
  onQueueChanged?: () => void;
} = {}) {
  const { confirm, notify } = useFeedback();
  const { salonHours, salonHoursError } = useSalonHours();
  const [entries, setEntries] = useState<QueueEntryRow[]>([]);
  const [currentTime, setCurrentTime] = useState<number | null>(null);
  const [customerDetails, setCustomerDetails] = useState<Record<string, QueueCustomerDetails>>({});
  const [staff, setStaff] = useState<StaffAccountRow[]>([]);
  const [crowdStatus, setCrowdStatus] = useState<QueueCrowdStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const queueRefreshInFlight = useRef(false);
  const queueRefreshPending = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [queueMessage, setQueueMessage] = useState<string | null>(null);
  const [draggedEntryId, setDraggedEntryId] = useState<string | null>(null);
  const [dropTargetEntryId, setDropTargetEntryId] = useState<string | null>(null);
  const [pendingReorder, setPendingReorder] = useState<{ entryId: string; position: number; ticketNumber: number } | null>(null);
  const [reorderReason, setReorderReason] = useState("");
  const [isReordering, setIsReordering] = useState(false);
  const [rebalanceStaffByItem, setRebalanceStaffByItem] = useState<Record<string, string>>({});
  const [requestingRebalanceItemId, setRequestingRebalanceItemId] = useState<string | null>(null);
  const [queueSearch, setQueueSearch] = useState("");
  const [queueStatus, setQueueStatus] = useState<"all" | "waiting" | "in_service">("all");
  const [selectedCustomerEntryId, setSelectedCustomerEntryId] = useState<string | null>(null);
  const [referencePhoto, setReferencePhoto] = useState<{ entryId: string; url: string } | null>(null);
  const [loadingReferencePhotoId, setLoadingReferencePhotoId] = useState<string | null>(null);

  // Which service item is currently showing its station/staff picker.
  const [startingItemId, setStartingItemId] = useState<string | null>(null);
  const [continuingItemId, setContinuingItemId] = useState<string | null>(null);
  const [assignmentAction, setAssignmentAction] = useState<"call" | "start">("call");
  const [availableStations, setAvailableStations] = useState<AvailableStation[]>([]);
  const [availableServiceSeats, setAvailableServiceSeats] = useState<ServiceSeatOption[]>([]);
  const [serviceSeatOptions, setServiceSeatOptions] = useState<ServiceSeatOption[]>([]);
  const [fixedServiceSeatId, setFixedServiceSeatId] = useState<string | null>(null);
  const [selectedStationId, setSelectedStationId] = useState<string>("");
  const [selectedServiceSeatId, setSelectedServiceSeatId] = useState("");
  const [selectedStaffId, setSelectedStaffId] = useState<string>("");
  const [stationsLoading, setStationsLoading] = useState(false);
  const [staffWithAssignedStation, setStaffWithAssignedStation] = useState<Set<string>>(new Set());
  const [addOnServices, setAddOnServices] = useState<QueueAddOnService[]>([]);
  const [selectedAddOnByEntry, setSelectedAddOnByEntry] = useState<Record<string, string>>({});
  const [addingServiceEntryId, setAddingServiceEntryId] = useState<string | null>(null);
  const [editingServiceItemId, setEditingServiceItemId] = useState<string | null>(null);
  const [replacementServiceId, setReplacementServiceId] = useState("");
  const [isReplacingService, setIsReplacingService] = useState(false);
  const [isAddingWalkIn, setIsAddingWalkIn] = useState(false);
  const [manualCustomerName, setManualCustomerName] = useState("");
  const [manualContactNumber, setManualContactNumber] = useState("");
  const [manualServiceIds, setManualServiceIds] = useState<string[]>([]);
  const [manualPriority, setManualPriority] = useState<"regular" | "senior" | "pwd" | "vip">("regular");
  const [manualArrivalType, setManualArrivalType] = useState<"walk_in" | "appointment">("walk_in");
  const [manualAppointmentAt, setManualAppointmentAt] = useState("");
  const [manualPrivacyConsent, setManualPrivacyConsent] = useState(false);
  const [isSavingWalkIn, setIsSavingWalkIn] = useState(false);

  const externalSelectedEntryId = selectedServiceItemId
    ? entries.find((entry) => entry.services.some((service) => service.id === selectedServiceItemId))?.id ?? null
    : null;
  const activeSelectedCustomerEntryId = selectedCustomerEntryId;
  const closeCustomerSummary = useCallback(() => {
    setSelectedCustomerEntryId(null);
  }, []);

  useEffect(() => {
    const initialTime = window.setTimeout(() => setCurrentTime(Date.now()), 0);
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 15_000);
    return () => {
      window.clearTimeout(initialTime);
      window.clearInterval(timer);
    };
  }, []);

  function activeWorkload(staffId: string) {
    return entries.reduce((count, entry) => count + entry.services.filter((item) =>
      item.assignedStaffId === staffId && (item.status === "pending" || item.status === "in_service")
    ).length, 0);
  }

  function rebalanceCandidates(item: QueueEntryServiceItem) {
    return staff
      .filter((member) =>
        member.accountRole === "staff"
        && member.id !== item.assignedStaffId
        && staffCanPerformCategory(member.staffRole ?? "", item.category)
      )
      .sort((first, second) =>
        activeWorkload(first.id) - activeWorkload(second.id)
        || first.fullName.localeCompare(second.fullName)
      );
  }

  const loadQueue = useCallback(async function loadQueueRequest() {
    if (queueRefreshInFlight.current) {
      queueRefreshPending.current = true;
      return;
    }

    queueRefreshInFlight.current = true;
    try {
      const entryRows = await fetchActiveQueue();
      setEntries(entryRows);
      setIsLoading(false);

      const [staffRows, crowd, details] = await Promise.all([
        fetchStaffAccounts(),
        fetchQueueCrowdStatus(),
        fetchQueueCustomerDetails([...new Set(entryRows.map((entry) => entry.contactNumber).filter(Boolean))]),
      ]);
      setCustomerDetails(details);
      setStaff(staffRows);
      setCrowdStatus(crowd);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Failed to load queue.");
    } finally {
      queueRefreshInFlight.current = false;
      setIsLoading(false);
      if (queueRefreshPending.current) {
        queueRefreshPending.current = false;
        void loadQueueRequest();
      }
    }
  }, [notify]);

  useEffect(() => {
    const initialRefresh = window.setTimeout(() => void loadQueue(), 0);
    const unsubscribe = subscribeToQueueChanges(loadQueue);
    const timer = window.setInterval(() => void loadQueue(), 15_000);
    return () => {
      queueRefreshPending.current = false;
      window.clearTimeout(initialRefresh);
      window.clearInterval(timer);
      unsubscribe();
    };
  }, [loadQueue]);

  useEffect(() => {
    void fetchQueueAddOnServices()
      .then(setAddOnServices)
      .catch((error: unknown) => notify("error", error instanceof Error ? error.message : "Unable to load services."));
  }, [notify]);

  useEffect(() => {
    if (!activeSelectedCustomerEntryId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeCustomerSummary();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeSelectedCustomerEntryId, closeCustomerSummary]);

  async function handleOpenStartPicker(item: QueueEntryServiceItem, action: "call" | "start") {
    if (action === "start"
      && item.customerStage === "called"
      && item.stationId
      && item.assignedStaffId
      && item.customerServiceSeatId) {
      setContinuingItemId(item.id);
      setErrorMessage(null);
      try {
        await startServiceItem(
          item.id,
          item.stationId,
          item.assignedStaffId,
          item.customerServiceSeatId,
        );
        setQueueMessage("Service started with the existing staff and seat assignment.");
        await loadQueue();
      } catch (error) {
        notify("error", error instanceof Error ? error.message : "Failed to continue the service.");
      } finally {
        setContinuingItemId(null);
      }
      return;
    }

    setAssignmentAction(action);
    setStartingItemId(item.id);
    setSelectedStationId("");
    setSelectedServiceSeatId("");
    setSelectedStaffId("");
    setFixedServiceSeatId(null);
    setStationsLoading(true);
    try {
      const requestedSpecialist = staff.find((member) => member.id === item.preferredStaffId);
      const [stations, allStations, serviceSeats] = await Promise.all([
        fetchAvailableStations(item.category, action === "call" ? requestedSpecialist?.id : undefined, item.id),
        fetchStations(),
        fetchServiceSeatOptions(item.category, item.id),
      ]);
      setAvailableStations(stations);
      setServiceSeatOptions(serviceSeats);
      const availableSeats = serviceSeats.filter((seat) =>
        seat.isEligible && (seat.status === "free" || seat.sharedWithVisit)
      );
      setAvailableServiceSeats(availableSeats);
      const sharedHairSeat = serviceLaneForCategory(item.category) === "nails"
        ? availableSeats.find((seat) => seat.sharedWithVisit && serviceLaneForCategory(seat.category) === "hair")
        : undefined;
      const itemEntry = entries.find((entry) => entry.services.some((service) => service.id === item.id));
      const activeHairStaffId = itemEntry?.services.find((service) =>
        service.status === "in_service" && serviceLaneForCategory(service.category) === "hair"
      )?.assignedStaffId;
      const usableStations = stations.filter((station) => sharedHairSeat
        || !station.defaultCustomerServiceSeatId
        || availableSeats.some((seat) => seat.id === station.defaultCustomerServiceSeatId));
      const preselectedStation = usableStations.find((station) => station.id === item.stationId)
        ?? usableStations.find((station) => station.homeStaffId === requestedSpecialist?.id)
        ?? usableStations.find((station) => station.homeStaffId !== activeHairStaffId)
        ?? (stations.length === 1 ? stations[0] : null);
      const selectedStaff = requestedSpecialist
        ?? staff.find((member) =>
          member.id === preselectedStation?.homeStaffId && member.id !== activeHairStaffId
        );
      const fixedSeatId = sharedHairSeat ? null : preselectedStation?.defaultCustomerServiceSeatId ?? null;
      if (preselectedStation) setSelectedStationId(preselectedStation.id);
      if (selectedStaff) setSelectedStaffId(selectedStaff.id);
      setFixedServiceSeatId(fixedSeatId);
      const reservedSeat = sharedHairSeat ?? availableSeats.find((seat) =>
        seat.id === (fixedSeatId ?? item.customerServiceSeatId)
      );
      if (reservedSeat) setSelectedServiceSeatId(reservedSeat.id);
      else if (!fixedSeatId && availableSeats.length === 1) setSelectedServiceSeatId(availableSeats[0].id);
      setStaffWithAssignedStation(new Set(allStations.flatMap((station) =>
        station.isActive && !station.isOutOfService && station.homeStaffId ? [station.homeStaffId] : []
      )));
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Failed to load stations.");
    } finally {
      setStationsLoading(false);
    }
  }

  function syncFixedSeatSelection(stationId: string, staffId: string) {
    const item = entries.flatMap((entry) => entry.services).find((service) => service.id === startingItemId);
    const sharedHairSeat = item && serviceLaneForCategory(item.category) === "nails"
      ? availableServiceSeats.find((seat) => seat.sharedWithVisit && serviceLaneForCategory(seat.category) === "hair")
      : undefined;
    if (sharedHairSeat) {
      setFixedServiceSeatId(null);
      setSelectedServiceSeatId(sharedHairSeat.id);
      return;
    }
    const station = stationId === "auto"
      ? availableStations.find((candidate) => candidate.homeStaffId === staffId)
      : availableStations.find((candidate) => candidate.id === stationId);
    const fixedSeatId = station?.defaultCustomerServiceSeatId ?? null;
    setFixedServiceSeatId(fixedSeatId);
    if (fixedSeatId) {
      setSelectedServiceSeatId(
        availableServiceSeats.some((seat) => seat.id === fixedSeatId) ? fixedSeatId : ""
      );
      return;
    }
    setSelectedServiceSeatId((current) =>
      availableServiceSeats.some((seat) => seat.id === current)
        ? current
        : availableServiceSeats.length === 1
          ? availableServiceSeats[0].id
          : ""
    );
  }

  async function handleConfirmStart(itemId: string) {
    const selectableSeats = fixedServiceSeatId
      ? availableServiceSeats.filter((seat) => seat.id === fixedServiceSeatId)
      : availableServiceSeats;
    if (!selectedStationId || !selectedStaffId || !selectedServiceSeatId
      || (fixedServiceSeatId !== null && selectedServiceSeatId !== fixedServiceSeatId)
      || !selectableSeats.some((seat) => seat.id === selectedServiceSeatId)) {
      setErrorMessage("Please select a station, service seat, and staff member.");
      return;
    }
    try {
      setErrorMessage(null);
      if (assignmentAction === "call") {
        await callStaffServiceItem(itemId, {
          customerServiceSeatId: selectedServiceSeatId,
          stationId: selectedStationId,
          staffId: selectedStaffId,
        });
        setQueueMessage("Customer called. Start the service after they arrive at the assigned seat.");
      } else {
        const serviceItem = entries.flatMap((entry) => entry.services).find((service) => service.id === itemId);
        if (serviceItem?.customerStage === "called"
          && serviceItem.customerServiceSeatId !== selectedServiceSeatId) {
          await callStaffServiceItem(itemId, {
            customerServiceSeatId: selectedServiceSeatId,
            stationId: selectedStationId,
            staffId: selectedStaffId,
          });
        }
        await startServiceItem(itemId, selectedStationId, selectedStaffId, selectedServiceSeatId);
        setQueueMessage("Service assignment confirmed and service started.");
      }
      setStartingItemId(null);
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error
        ? error.message
        : assignmentAction === "call" ? "Failed to call customer." : "Failed to start service.");
    }
  }

  async function handleCompleteItem(itemId: string) {
    try {
      await completeServiceItem(itemId);
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Failed to complete service.");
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
      setQueueMessage("Service added. Queue estimates and station assignments have been recalculated.");
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to add service.");
    } finally {
      setAddingServiceEntryId(null);
    }
  }

  async function handleReplaceService(entry: QueueEntryRow, item: QueueEntryServiceItem) {
    if (!replacementServiceId) return;
    const replacement = addOnServices.find((service) => service.id === replacementServiceId);
    if (!replacement) return;
    if (!await confirm({
      title: "Change queued service",
      message: `Change ${entry.customerName}'s queued service from ${item.name} to ${replacement.name}? The estimated duration and station assignment will be recalculated.`,
      confirmLabel: "Change service",
    })) return;
    setIsReplacingService(true);
    setErrorMessage(null);
    try {
      await replaceQueuedService(entry.id, item.id, replacement.id);
      setEditingServiceItemId(null);
      setReplacementServiceId("");
      setQueueMessage(`Service changed to ${replacement.name}. Wait estimates and station assignments have been recalculated.`);
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to change queued service.");
    } finally {
      setIsReplacingService(false);
    }
  }

  function reviewRushResponse() {
    setQueueStatus("waiting");
    document.getElementById("waiting-queue")?.scrollIntoView({ behavior: "smooth", block: "start" });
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
      setQueueMessage("Walk-in added to the live queue.");
      await loadQueue();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to add walk-in.");
    } finally {
      setIsSavingWalkIn(false);
    }
  }

  async function handleEntryStatusChange(entryId: string, status: "cancelled" | "no_show") {
    const action = status === "cancelled" ? "cancel" : "mark as a no-show";
    if (!await confirm({
      title: status === "cancelled" ? "Cancel queue visit" : "Mark as no-show",
      message: `Are you sure you want to ${action} this queue visit?`,
      confirmLabel: status === "cancelled" ? "Cancel visit" : "Mark no-show",
      destructive: true,
      confirmButtonVariant: status === "cancelled" ? "neutral" : "danger",
    })) return;
    const previous = entries;
    setEntries((current) => current.filter((e) => e.id !== entryId));
    try {
      await updateQueueEntryStatus(entryId, status);
      await loadQueue();
      onQueueChanged?.();
    } catch (error) {
      setEntries(previous);
      notify("error", error instanceof Error ? error.message : "Failed to update status.");
    }
  }

  async function handleMove(entry: QueueEntryRow, direction: "up" | "down") {
    const waitingEntries = entries
      .filter((candidate) => candidate.status === "waiting")
      .sort((first, second) => (first.position ?? Number.MAX_SAFE_INTEGER) - (second.position ?? Number.MAX_SAFE_INTEGER));
    const currentRank = waitingEntries.findIndex((candidate) => candidate.id === entry.id) + 1;
    if (currentRank === 0) return;
    const targetPosition = currentRank + (direction === "up" ? -1 : 1);
    if (targetPosition < 1 || targetPosition > waitingEntries.length) return;
    setPendingReorder({ entryId: entry.id, position: targetPosition, ticketNumber: entry.ticketNumber });
    setReorderReason("");
  }

  function handleQueueDragStart(event: DragEvent<HTMLLIElement>, entry: QueueEntryRow) {
    if (entry.status !== "waiting") {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", entry.id);
    setDraggedEntryId(entry.id);
    setQueueMessage(null);
  }

  async function handleQueueDrop(event: DragEvent<HTMLLIElement>, target: QueueEntryRow) {
    event.preventDefault();
    setDropTargetEntryId(null);
    const sourceId = event.dataTransfer.getData("text/plain") || draggedEntryId;
    const source = entries.find((candidate) => candidate.id === sourceId);
    setDraggedEntryId(null);
    if (!source || source.status !== "waiting" || target.status !== "waiting" || source.id === target.id) return;

    const waitingEntries = entries
      .filter((candidate) => candidate.status === "waiting")
      .sort((first, second) => (first.position ?? Number.MAX_SAFE_INTEGER) - (second.position ?? Number.MAX_SAFE_INTEGER));
    const sourceRank = waitingEntries.findIndex((candidate) => candidate.id === source.id) + 1;
    const targetRank = waitingEntries.findIndex((candidate) => candidate.id === target.id) + 1;
    if (sourceRank < 1 || targetRank < 1) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const dropAfter = event.clientY >= bounds.top + bounds.height / 2;
    const newPosition = targetRank + (sourceRank < targetRank
      ? (dropAfter ? 0 : -1)
      : (dropAfter ? 1 : 0));

    setPendingReorder({ entryId: source.id, position: newPosition, ticketNumber: source.ticketNumber });
    setReorderReason("");
  }

  async function handleConfirmReorder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pendingReorder || !reorderReason.trim()) return;
    setIsReordering(true);
    setErrorMessage(null);
    try {
      await reorderQueueEntry(pendingReorder.entryId, pendingReorder.position, reorderReason.trim());
      setQueueMessage(`Ticket ${formatTicketNumber(pendingReorder.ticketNumber)} moved to position ${pendingReorder.position}.`);
      setPendingReorder(null);
      setReorderReason("");
      await loadQueue();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Failed to reorder queue.");
    } finally {
      setIsReordering(false);
    }
  }

  async function handleViewReferencePhoto(entryId: string) {
    setLoadingReferencePhotoId(entryId);
    setErrorMessage(null);
    try {
      const url = await fetchQueueReferencePhoto(entryId);
      setReferencePhoto({ entryId, url });
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to open the reference photo.");
    } finally {
      setLoadingReferencePhotoId(null);
    }
  }

  async function handleRequestRebalance(item: QueueEntryServiceItem) {
    const staffId = rebalanceStaffByItem[item.id];
    if (!staffId) {
      setErrorMessage("Choose an eligible staff member to receive the rebalance request.");
      return;
    }
    setRequestingRebalanceItemId(item.id);
    setErrorMessage(null);
    try {
      await requestWorkloadRebalance(item.id, staffId);
      setQueueMessage(`A workload rebalance request was sent for ${item.name}. The staff member must accept it before assignment changes.`);
      setRebalanceStaffByItem((current) => ({ ...current, [item.id]: "" }));
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Unable to request workload rebalance.");
    } finally {
      setRequestingRebalanceItemId(null);
    }
  }

  const visibleEntries = entries.filter((entry) => {
    const query = queueSearch.trim().toLowerCase();
    const customer = customerDetails[entry.contactNumber];
    const matchesSearch = !query || `${entry.customerName} ${entry.contactNumber} ${entry.services.map((service) => service.name).join(" ")} ${customer?.tags.map((tag) => tag.name).join(" ") ?? ""}`.toLowerCase().includes(query);
    if (selectedServiceItemId) return entry.id === externalSelectedEntryId;
    return matchesSearch && (queueStatus === "all" || entry.status === queueStatus);
  });
  const selectedStation = availableStations.find((station) => station.id === selectedStationId);
  const seatsForSelectedStation = fixedServiceSeatId
    ? serviceSeatOptions.filter((seat) => seat.id === fixedServiceSeatId)
    : serviceSeatOptions;
  const availableSeatsForSelectedStation = fixedServiceSeatId
    ? availableServiceSeats.filter((seat) => seat.id === fixedServiceSeatId)
    : availableServiceSeats;
  const selectedCustomerEntry = entries.find((entry) => entry.id === activeSelectedCustomerEntryId) ?? null;

  if (isLoading) {
    return (
      <div className="rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5 shadow-[var(--app-shadow)]">
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-lg bg-porcelain" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="admin-live-queue-panel rounded-xl border border-mist bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-semibold text-ink">{selectedServiceItemId ? "Customer management" : "Queue management"}</h2>
          {selectedServiceItemId ? (
            <button type="button" onClick={onExternalCustomerSelected} className="min-h-11 rounded-lg border border-mist px-4 text-sm font-semibold text-ink/70 hover:bg-porcelain">
              Back to all queue
            </button>
          ) : (
            <div className="admin-toolbar flex flex-col gap-2 sm:flex-row">
              <input value={queueSearch} onChange={(event) => setQueueSearch(event.target.value)} placeholder="Search queue..." className="dashboard-filter-control w-full outline-none focus:border-sage sm:w-56" aria-label="Search queue" />
              <select value={queueStatus} onChange={(event) => setQueueStatus(event.target.value as typeof queueStatus)} className="dashboard-filter-control w-full outline-none focus:border-sage sm:w-40" aria-label="Filter queue status"><option value="all">All statuses</option><option value="waiting">Waiting</option><option value="in_service">In service</option></select>
            </div>
          )}
        </div>
      </div>
      {!selectedServiceItemId && !isAddingWalkIn && !startingItemId && !pendingReorder && !referencePhoto && !selectedCustomerEntry && (
        <div className="admin-floating-actions">
          <button type="button" onClick={() => setIsAddingWalkIn(true)} className="dashboard-primary-action min-h-11 rounded-lg px-5 text-sm font-semibold">
            + Add walk-in
          </button>
        </div>
      )}
      {isAddingWalkIn && (
        createPortal(<div className="fixed inset-0 z-[1000] flex items-center justify-center bg-ink/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !isSavingWalkIn) setIsAddingWalkIn(false); }}>
        <form role="dialog" aria-modal="true" aria-labelledby="add-walk-in-title" onSubmit={(event) => void handleAddWalkIn(event)} className="max-h-[92dvh] w-full max-w-2xl space-y-3 overflow-y-auto rounded-2xl border border-mist bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink/45">Queue management</p>
              <h3 id="add-walk-in-title" className="mt-1 font-display text-xl font-semibold text-ink">Add walk-in</h3>
            </div>
            <button type="button" aria-label="Close dialog" disabled={isSavingWalkIn} onClick={() => setIsAddingWalkIn(false)} className="rounded-lg px-2 text-xl text-ink/50 hover:bg-porcelain">×</button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-medium text-ink/70">
            Customer name
            <input required maxLength={100} value={manualCustomerName} onChange={(event) => setManualCustomerName(event.target.value)} className="dashboard-filter-control mt-1 block w-full" />
          </label>
          <label className="text-xs font-medium text-ink/70">
            Mobile number
            <PhilippinePhoneInput required value={manualContactNumber} onChange={setManualContactNumber} className="mt-1" />
          </label>
          <fieldset className="rounded-lg border border-mist bg-white p-3 sm:col-span-2">
            <legend className="px-1 text-xs font-medium text-ink/70">Select services</legend>
            <div className="grid max-h-36 gap-2 overflow-y-auto sm:grid-cols-2">
              {addOnServices.map((service) => (
                <label key={service.id} className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={manualServiceIds.includes(service.id)}
                    onChange={(event) => setManualServiceIds((current) => event.target.checked
                      ? [...current, service.id]
                      : current.filter((id) => id !== service.id))}
                  />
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
          </div>
          <div className="flex justify-end gap-2 border-t border-mist pt-3">
            <button type="button" disabled={isSavingWalkIn} onClick={() => setIsAddingWalkIn(false)} className="form-cancel-action min-h-10 rounded-lg px-4 text-sm font-semibold">Cancel</button>
            <button type="submit" disabled={isSavingWalkIn || manualServiceIds.length === 0 || !manualPrivacyConsent || (manualArrivalType === "appointment" && !salonHours)} className="dashboard-primary-action min-h-10 rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40">
              {isSavingWalkIn ? "Adding…" : "Add to queue"}
            </button>
          </div>
        </form>
        </div>, document.body)
      )}
      {errorMessage && (
        <p role="alert" className="dashboard-error-message mt-2">
          {errorMessage}
        </p>
      )}
      {(crowdStatus?.crowded || crowdStatus?.arrivalSurge) && (
        <div role="alert" className="dashboard-error-message mt-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            {crowdStatus.arrivalSurge && <p className="font-semibold">Arrival surge: {crowdStatus.recentArrivals} visits joined in the last {crowdStatus.arrivalWindowMinutes} minutes.</p>}
            {crowdStatus.crowded && <p className="font-semibold">Queue crowding: {crowdStatus.waiting} customers are waiting (alert threshold {crowdStatus.threshold}).</p>}
            <p className="mt-1 text-xs">Review pending services and request a workload rebalance from an available, qualified staff member. Queue order will not change automatically.</p>
          </div>
          <button type="button" onClick={reviewRushResponse} className="min-h-9 shrink-0 rounded-lg border border-clay/30 bg-white px-3 text-xs font-semibold text-clay hover:bg-clay-light">
            Review waiting queue
          </button>
        </div>
      )}
      {queueMessage && <p role="status" className="mt-2 text-sm text-sage-deep">{queueMessage}</p>}
      <p className="mt-2 text-xs text-ink/45">
        Drag any waiting ticket card above or below another to change the queue order. Use the arrow buttons for keyboard reordering; in-service visits cannot be moved.
      </p>

      {visibleEntries.length === 0 ? (
        <p className="mt-6 text-sm text-ink/50">No active queue entries.</p>
      ) : (
        <ul id="waiting-queue" className="admin-scroll-content mt-6 max-h-[calc(100vh-18rem)] space-y-3 overflow-y-auto pr-2">
          {visibleEntries.map((entry) => {
            const activeServices = entry.services.filter((service) => service.status === "in_service");
            const activeHairService = activeServices.find((service) => serviceLaneForCategory(service.category) === "hair");
            const pendingServices = entry.services.filter((service) => service.status === "pending");
            const primaryService = (activeHairService
              ? pendingServices.find((service) => serviceLaneForCategory(service.category) === "nails")
              : pendingServices.find((service) => serviceLaneForCategory(service.category) === "hair"))
              ?? pendingServices[0]
              ?? entry.services[0];
            const appointmentAt = entry.arrivalType === "appointment" ? entry.appointmentAt : null;
            const appointmentNotDue = appointmentAt !== null
              && (currentTime === null || Date.parse(appointmentAt) > currentTime);
            const serviceInProgress = activeServices.length > 0;
            const canOverlapWithHair = Boolean(
              primaryService
              && activeServices.length === 1
              && activeHairService
              && activeHairService.customerServiceSeatId
              && serviceLaneForCategory(primaryService.category) === "nails",
            );
            return (
            <li
              key={entry.id}
                  draggable={Boolean(primaryService && entry.status === "waiting")}
                  onDragStart={(event) => handleQueueDragStart(event, entry)}
                  onDragEnd={() => {
                    setDraggedEntryId(null);
                    setDropTargetEntryId(null);
                  }}
              onDragOver={(event) => {
                if (draggedEntryId && entry.status === "waiting") {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setDropTargetEntryId(entry.id);
                }
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDropTargetEntryId(null);
                }
              }}
              onDrop={(event) => void handleQueueDrop(event, entry)}
              className={`rounded-lg border px-4 py-3 transition duration-150 hover:-translate-y-0.5 hover:border-[var(--app-accent)]/50 hover:bg-[var(--app-surface)] hover:shadow-md ${
                dropTargetEntryId === entry.id ? "border-sage-deep bg-sage-light/40 ring-2 ring-sage/30" : "border-[var(--app-border)]/70"
              } ${draggedEntryId === entry.id ? "opacity-50" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  {primaryService && entry.status === "waiting" && (
                    <div className="flex flex-col items-center pt-0.5">
                      <span className="cursor-grab touch-none rounded p-1 text-ink/35" title="Drag ticket card to reorder" aria-hidden="true">
                        <GripVertical size={16} aria-hidden="true" />
                      </span>
                      <div className="flex flex-col">
                        <button
                          type="button"
                          onClick={() => void handleMove(entry, "up")}
                          disabled={entry.position === 1}
                          className="text-ink/30 hover:text-ink disabled:opacity-20"
                          aria-label="Move up"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleMove(entry, "down")}
                          className="text-ink/30 hover:text-ink disabled:opacity-20"
                          aria-label="Move down"
                        >
                          ▼
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        aria-label={`View visit details for ${entry.customerName}`}
                        onClick={() => setSelectedCustomerEntryId(entry.id)}
                        className="inline-flex min-h-11 items-center gap-2 rounded-md border-0 bg-transparent p-0 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
                      >
                        <span className="text-sm font-semibold text-ink">{entry.customerName}</span>
                        <span className="text-xs text-ink/60">Ticket {formatTicketNumber(entry.ticketNumber)}</span>
                      </button>
                      {entry.priorityType !== "regular" && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${PRIORITY_STYLES[entry.priorityType]}`}
                        >
                          {PRIORITY_LABELS[entry.priorityType]}
                        </span>
                      )}
                      {entry.arrivalType === "appointment" && (
                        <span className="rounded-full bg-sage-light px-2 py-0.5 text-[10px] font-semibold text-sage-deep">
                          Appointment
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-ink/50">{entry.status === "waiting" ? `Position ${entry.position ?? "—"}` : "In progress"} · {entry.contactNumber}</p>
                    {(customerDetails[entry.contactNumber]?.isVip || customerDetails[entry.contactNumber]?.tags.length || entry.packageTitle || entry.promotionTitle) && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {customerDetails[entry.contactNumber]?.isVip && <span className="rounded-full bg-gold-light px-2 py-0.5 text-[10px] font-semibold text-ink/75">VIP customer</span>}
                        {customerDetails[entry.contactNumber]?.tags.map((tag) => <span key={tag.name} className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${TAG_STYLES[tag.color] ?? "bg-porcelain text-ink/60"}`}>{tag.name}</span>)}
                        {entry.packageTitle && <span className="rounded-full bg-info-soft px-2 py-0.5 text-[10px] font-semibold text-info">Package: {entry.packageTitle}</span>}
                        {entry.promotionTitle && <span className="rounded-full bg-success-soft px-2 py-0.5 text-[10px] font-semibold text-success">Offer: {entry.promotionTitle}</span>}
                      </div>
                    )}
                    {entry.additionalNotes && (
                      <p className="mt-1 text-xs italic text-ink/40">"{entry.additionalNotes}"</p>
                    )}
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
                </div>

                {entry.status === "waiting" && (
                  <button
                    onClick={() => handleEntryStatusChange(entry.id, "cancelled")}
                    className="ui-action-cancel rounded-md border px-3 py-1.5 text-xs font-medium"
                  >
                    Cancel visit
                  </button>
                )}
              </div>

              <div className="mt-3 border-t border-mist/50 pt-3">
                {!serviceInProgress
                  && pendingServices.some((service) => serviceLaneForCategory(service.category) === "hair")
                  && pendingServices.some((service) => serviceLaneForCategory(service.category) === "nails") && (
                  <p className="mb-2 text-xs text-ink/50">
                    Hair is prioritized first. Once it is underway, a qualified foot/nail staff member can work alongside it using the same hair chair.
                  </p>
                )}
                {serviceInProgress && (
                  <p className="mb-2 text-xs text-ink/50">
                    {canOverlapWithHair
                      ? "The foot/nail service can run alongside the hair service. Assign it to the same hair chair and a qualified nail/foot staff member."
                      : "Finish the current service before starting another."}
                  </p>
                )}
                <ul className="space-y-2">
                  {entry.services.map((item) => (
                  <li key={item.id} className="rounded-md bg-[var(--app-canvas)]/70 px-3 py-2 transition-colors hover:bg-[var(--app-surface-soft)]">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-ink">{item.name} <span className="text-ink/40">· {item.category}</span></p>
                        <p className="mt-1 text-xs text-ink/55">
                          {item.status === "pending" && activeHairService && primaryService?.id === item.id
                            ? item.customerStage === "called" ? "Called · ready to overlap" : "Ready to call alongside hair service"
                            : item.status === "pending" && entry.status === "in_service"
                              ? "Up next"
                            : item.status === "pending"
                              ? item.customerStage === "called" ? "Called · ready to start" : "Waiting to be called"
                              : item.status === "in_service" ? "In service"
                                : item.status === "completed" ? "Completed" : "Cancelled"}
                        </p>
                        {appointmentNotDue && appointmentAt && (
                          <p className="mt-1 text-xs text-[var(--app-ink-muted)]">
                            Call available at {new Date(appointmentAt).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" })}.
                          </p>
                        )}
                        {entry.services[0]?.id === item.id && (
                          <div className="mt-2">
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
                        {item.preferredStaffId && (
                          <p className="mt-1 text-xs font-medium text-ink/65">
                            Requested stylist: {staff.find((member) => member.id === item.preferredStaffId)?.fullName ?? "Preference saved"}
                          </p>
                        )}
                        <p className="mt-1 text-xs font-medium text-sage-deep">Station: {item.stationLabel ?? "Not assigned"} · Service seat: {item.customerServiceSeatLabel ?? "Not assigned"}</p>
                        {item.status === "pending" && entry.status !== "completed" && entry.status !== "cancelled" && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingServiceItemId((current) => current === item.id ? null : item.id);
                              setReplacementServiceId("");
                            }}
                            className="mt-2 min-h-8 rounded-md border border-mist px-2.5 text-[10px] font-semibold text-ink/65 hover:bg-porcelain"
                          >
                            {editingServiceItemId === item.id ? "Cancel change" : "Change service"}
                          </button>
                        )}
                      </div>

                      {item.status === "pending"
                        && primaryService?.id === item.id
                        && (!serviceInProgress || canOverlapWithHair)
                        && startingItemId !== item.id && (
                        <button
                          type="button"
                          disabled={appointmentNotDue || continuingItemId === item.id}
                          onClick={() => void handleOpenStartPicker(
                            item,
                            item.customerStage === "called" ? "start" : "call",
                          )}
                          className="dashboard-primary-action rounded-md px-3 py-1 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {continuingItemId === item.id
                            ? "Starting..."
                            : item.customerStage === "called" ? "Start service" : "Call customer"}
                        </button>
                      )}
                      {item.status === "in_service" && (
                        <button
                          onClick={() => handleCompleteItem(item.id)}
                          className="dashboard-primary-action rounded-md px-3 py-1 text-[11px] font-semibold"
                        >
                          Complete service
                        </button>
                      )}
                    </div>

                    {editingServiceItemId === item.id && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-mist bg-white p-2">
                        <select
                          aria-label={`Replace ${item.name} for ${entry.customerName}`}
                          value={replacementServiceId}
                          onChange={(event) => setReplacementServiceId(event.target.value)}
                          className="dashboard-filter-control min-w-0 flex-1"
                        >
                          <option value="">Choose replacement service…</option>
                          {addOnServices.filter((service) => service.id !== item.serviceId).map((service) => (
                            <option key={service.id} value={service.id}>
                              {service.name} · ₱{Number(service.price).toFixed(2)} · {service.duration_minutes === null ? "Duration not set" : `${service.duration_minutes} min`}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleReplaceService(entry, item)}
                          disabled={!replacementServiceId || isReplacingService}
                          className="dashboard-primary-action min-h-9 rounded-md px-3 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {isReplacingService ? "Changing…" : "Confirm change"}
                        </button>
                      </div>
                    )}

                    {item.status === "pending" && entry.status === "waiting" && rebalanceCandidates(item).length > 0 && (
                      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                        <div className="sr-only">
                          Suggested staff are ordered by lowest active queue workload.
                        </div>
                        <select
                          aria-label={`Staff member to propose for ${item.name}`}
                          value={rebalanceStaffByItem[item.id] ?? ""}
                          onChange={(event) => setRebalanceStaffByItem((current) => ({
                            ...current,
                            [item.id]: event.target.value,
                          }))}
                          className="dashboard-filter-control min-h-9 flex-1 text-xs"
                        >
                          <option value="">Select eligible staff for rebalance</option>
                          {rebalanceCandidates(item).map((member, index) => (
                            <option key={member.id} value={member.id}>
                              {index === 0 ? "Suggested · " : ""}{member.fullName} · {activeWorkload(member.id)} active services
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!rebalanceStaffByItem[item.id] || requestingRebalanceItemId === item.id}
                          onClick={() => void handleRequestRebalance(item)}
                          className="rounded-lg border border-sage/40 px-3 py-2 text-xs font-semibold text-sage-deep disabled:opacity-40"
                        >
                          {requestingRebalanceItemId === item.id ? "Sending…" : "Propose rebalance"}
                        </button>
                      </div>
                    )}

                    {startingItemId === item.id && createPortal(
                      <div
                        className="fixed inset-0 z-[1000] flex items-center justify-center bg-ink/40 p-4"
                        onMouseDown={(event) => {
                          if (event.target === event.currentTarget) setStartingItemId(null);
                        }}
                      >
                      <section
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby={`queue-action-title-${item.id}`}
                        className="max-h-[92dvh] w-full max-w-2xl space-y-3 overflow-y-auto rounded-2xl border border-mist bg-white p-5 shadow-2xl"
                      >
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wide text-ink/50">Queue assignment</p>
                          <h2 id={`queue-action-title-${item.id}`} className="mt-1 font-display text-xl font-semibold text-ink">
                            {assignmentAction === "call" ? "Call customer" : "Start service"}
                          </h2>
                          <p className="mt-1 text-sm text-ink/60">{entry.customerName} · {item.name}</p>
                          <p className="mt-1 text-xs text-ink/55">
                            {assignmentAction === "call"
                              ? "Confirm the preferred staff member, station, and seat. The customer will be called to this seat."
                              : "The customer has been called. Confirm the assignment to begin the service."}
                          </p>
                        </div>
                        {stationsLoading ? (
                          <div className="h-8 animate-pulse rounded bg-porcelain" />
                        ) : availableStations.length === 0 ? (
                          <p className="text-[11px] text-clay">
                            No station is currently available for this service and staff assignment.
                          </p>
                        ) : (
                          <>
                            <select
                              value={selectedStationId}
                              onChange={(e) => {
                                setSelectedStationId(e.target.value);
                                syncFixedSeatSelection(e.target.value, selectedStaffId);
                              }}
                              className="dashboard-filter-control w-full outline-none focus:border-sage"
                              aria-label="Choose station"
                            >
                              <option value="">Choose a station…</option>
                              <option value="auto">Auto-assign first available</option>
                              {availableStations.map((station) => (
                                <option key={station.id} value={station.id}>{station.label}</option>
                              ))}
                            </select>
                            {availableSeatsForSelectedStation.length === 0 && (
                              <p role="status" className="text-xs text-clay">No eligible chair is free at this station. Choose another station if available.</p>
                            )}
                          </>
                        )}
                        {serviceSeatOptions.length > 0 && (
                          <div className="mt-2 space-y-1">
                            <p className="text-[10px] font-semibold text-ink/60">Choose a chair from the salon map</p>
                            <ServiceSeatMapPicker
                              seats={seatsForSelectedStation}
                              selectedSeatId={selectedServiceSeatId}
                              onSelect={setSelectedServiceSeatId}
                              disabled={stationsLoading || availableSeatsForSelectedStation.length === 0}
                            />
                          </div>
                        )}
                        {(() => {
                          const assignmentItem = entry.services.find((service) => service.id === startingItemId);
                          const requestedSpecialist = assignmentItem?.preferredStaffId
                            ? staff.find((member) =>
                              member.id === assignmentItem.preferredStaffId
                              && (!canOverlapWithHair || member.id !== activeHairService?.assignedStaffId)
                            )
                            : undefined;
                          if (requestedSpecialist && assignmentAction !== "start") {
                            return (
                              <p className="mt-2 rounded-lg bg-sage-light/50 px-3 py-2 text-xs font-medium text-ink/70">
                                Preferred staff: {requestedSpecialist.fullName}
                              </p>
                            );
                          }
                          const eligibleStaff = staff.filter((member) =>
                            staffCanPerformCategory(member.staffRole, assignmentItem?.category ?? "")
                            && (!canOverlapWithHair || member.id !== activeHairService?.assignedStaffId)
                            && (selectedStationId === "auto"
                              || (selectedStation?.homeStaffId
                                ? member.id === selectedStation.homeStaffId
                                : !staffWithAssignedStation.has(member.id))));
                          return (
                            <select
                              value={selectedStaffId}
                              onChange={(e) => {
                                setSelectedStaffId(e.target.value);
                                syncFixedSeatSelection(selectedStationId, e.target.value);
                              }}
                              className="dashboard-filter-control mt-2 w-full outline-none focus:border-sage"
                            >
                              <option value="">{eligibleStaff.length ? "Choose staff…" : "No eligible staff for this station"}</option>
                              {eligibleStaff.map((member) => (
                                <option key={member.id} value={member.id}>
                                  {member.fullName}{member.accountRole === "admin" ? " · Manager / Hairstylist" : ""}
                                </option>
                              ))}
                            </select>
                          );
                        })()}
                        <div className="flex justify-end gap-2 border-t border-mist pt-3">
                          <button
                            type="button"
                            onClick={() => setStartingItemId(null)}
                            className="form-cancel-action min-h-11 rounded-lg px-4 text-sm font-semibold"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleConfirmStart(item.id)}
                            disabled={!selectedStationId || !selectedStaffId || !selectedServiceSeatId
                              || (fixedServiceSeatId !== null && selectedServiceSeatId !== fixedServiceSeatId)
                              || !availableSeatsForSelectedStation.some((seat) => seat.id === selectedServiceSeatId)}
                            className="dashboard-primary-action min-h-11 rounded-lg px-5 text-sm font-semibold disabled:opacity-40"
                          >
                            {assignmentAction === "call" ? "Call customer" : "Start service"}
                          </button>
                        </div>
                      </section>
                      </div>,
                      document.body,
                    )}
                  </li>
                  ))}
                </ul>
                {entry.status === "waiting" || entry.status === "in_service" ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <select
                      aria-label={`Add a service for ${entry.customerName}`}
                      value={selectedAddOnByEntry[entry.id] ?? ""}
                      onChange={(event) => setSelectedAddOnByEntry((current) => ({ ...current, [entry.id]: event.target.value }))}
                      className="dashboard-filter-control min-w-0 flex-1 outline-none focus:border-sage"
                    >
                      <option value="">Add an available service…</option>
                      {addOnServices.map((service) => (
                        <option key={service.id} value={service.id}>
                          {service.name} · ₱{Number(service.price).toFixed(2)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleAddService(entry.id)}
                      disabled={!selectedAddOnByEntry[entry.id] || addingServiceEntryId === entry.id}
                      className="dashboard-primary-action rounded-md px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {addingServiceEntryId === entry.id ? "Adding…" : "Add service"}
                    </button>
                  </div>
                ) : null}
              </div>
            </li>
          );
          })}
        </ul>
      )}
      {pendingReorder && (
        <div className="fixed inset-0 z-[1000] flex items-end justify-center bg-ink/35 p-0 backdrop-blur-sm sm:items-center sm:p-5">
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="reorder-dialog-title"
            onSubmit={(event) => void handleConfirmReorder(event)}
            className="w-full rounded-t-2xl border border-[var(--app-border)] bg-white p-5 shadow-2xl sm:max-w-md sm:rounded-2xl sm:p-6"
          >
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-sage-deep">Queue adjustment</p>
            <h2 id="reorder-dialog-title" className="mt-1 font-display text-xl font-semibold text-ink">Reorder ticket {formatTicketNumber(pendingReorder.ticketNumber)}</h2>
            <p className="mt-1 text-sm text-ink/60">Moving it to position {pendingReorder.position}. Add a reason for the audit log.</p>
            <label htmlFor="reorder-reason" className="mt-4 block text-sm font-semibold text-ink/75">
              Reason
              <textarea
                id="reorder-reason"
                required
                maxLength={240}
                value={reorderReason}
                onChange={(event) => setReorderReason(event.target.value)}
                className="dashboard-filter-control mt-1.5 min-h-24 w-full resize-y"
                placeholder="For example: appointment time adjustment"
              />
            </label>
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={isReordering}
                onClick={() => setPendingReorder(null)}
                className="form-cancel-action min-h-10 rounded-lg px-4 text-sm font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isReordering || !reorderReason.trim()}
                className="dashboard-primary-action min-h-10 rounded-lg px-4 text-sm font-semibold disabled:opacity-50"
              >
                {isReordering ? "Saving…" : "Confirm reorder"}
              </button>
            </div>
          </form>
        </div>
      )}
      {referencePhoto && createPortal(
        <div
          className="fixed inset-0 z-[1000] flex items-center justify-center bg-ink/60 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setReferencePhoto(null);
          }}
        >
          <div role="dialog" aria-modal="true" aria-labelledby="queue-reference-photo-title" className="w-full max-w-2xl rounded-2xl border border-mist bg-white p-4 shadow-2xl sm:p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 id="queue-reference-photo-title" className="font-display text-lg font-semibold text-ink">Customer reference photo</h3>
              <button type="button" aria-label="Close reference photo" onClick={() => setReferencePhoto(null)} className="rounded-lg px-2 text-xl text-ink/50 hover:bg-porcelain">×</button>
            </div>
            <img src={referencePhoto.url} alt="Customer-provided service reference" className="mx-auto max-h-[75dvh] max-w-full rounded-lg object-contain" />
          </div>
        </div>,
        document.body,
      )}
      {selectedCustomerEntry && createPortal(
        <div
          className="fixed inset-0 z-[1050] flex items-center justify-center bg-ink/60 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeCustomerSummary();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="queue-customer-summary-title"
            className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--app-border)] bg-[var(--app-surface)] p-5 text-[var(--app-ink)] shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-[var(--app-ink-muted)]">
                  Ticket {formatTicketNumber(selectedCustomerEntry.ticketNumber)}
                </p>
                <h2 id="queue-customer-summary-title" className="mt-1 font-display text-xl font-semibold sm:text-2xl">
                  {selectedCustomerEntry.customerName}
                </h2>
              </div>
              <button
                type="button"
                autoFocus
                aria-label="Close customer summary"
                onClick={closeCustomerSummary}
                className="dashboard-icon-control inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--app-border)] text-[var(--app-ink)] hover:bg-[var(--app-surface-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--app-accent)]"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <dl className="mt-5 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-[var(--app-border)] p-3">
                <dt className="text-xs text-[var(--app-ink-muted)]">Mobile number</dt>
                <dd className="mt-1 font-semibold">{selectedCustomerEntry.contactNumber || "Not provided"}</dd>
              </div>
              <div className="rounded-xl border border-[var(--app-border)] p-3">
                <dt className="text-xs text-[var(--app-ink-muted)]">Queue status</dt>
                <dd className="mt-1 font-semibold capitalize">{selectedCustomerEntry.status.replaceAll("_", " ")}</dd>
              </div>
              <div className="rounded-xl border border-[var(--app-border)] p-3">
                <dt className="text-xs text-[var(--app-ink-muted)]">Position</dt>
                <dd className="mt-1 font-semibold">{selectedCustomerEntry.position ?? "In progress"}</dd>
              </div>
              <div className="rounded-xl border border-[var(--app-border)] p-3">
                <dt className="text-xs text-[var(--app-ink-muted)]">Customer type</dt>
                <dd className="mt-1 font-semibold">{PRIORITY_LABELS[selectedCustomerEntry.priorityType]}</dd>
              </div>
              <div className="rounded-xl border border-[var(--app-border)] p-3">
                <dt className="text-xs text-[var(--app-ink-muted)]">Visit type</dt>
                <dd className="mt-1 font-semibold">
                  {selectedCustomerEntry.arrivalType === "appointment" && selectedCustomerEntry.appointmentAt
                    ? `Appointment · ${new Date(selectedCustomerEntry.appointmentAt).toLocaleString()}`
                    : selectedCustomerEntry.arrivalType === "appointment" ? "Appointment" : "Walk-in"}
                </dd>
              </div>
              <div className="rounded-xl border border-[var(--app-border)] p-3">
                <dt className="text-xs text-[var(--app-ink-muted)]">Estimated service time</dt>
                <dd className="mt-1 font-semibold">{selectedCustomerEntry.estimatedDuration} min</dd>
              </div>
            </dl>

            {(selectedCustomerEntry.packageTitle || selectedCustomerEntry.promotionTitle || customerDetails[selectedCustomerEntry.contactNumber]?.isVip || Boolean(customerDetails[selectedCustomerEntry.contactNumber]?.tags.length)) && (
              <div className="mt-4 flex flex-wrap gap-2">
                {customerDetails[selectedCustomerEntry.contactNumber]?.isVip && <span className="rounded-full border border-[var(--app-border)] px-3 py-1 text-xs font-semibold">VIP customer</span>}
                {customerDetails[selectedCustomerEntry.contactNumber]?.tags.map((tag) => <span key={tag.name} className="rounded-full border border-[var(--app-border)] px-3 py-1 text-xs font-semibold">{tag.name}</span>)}
                {selectedCustomerEntry.packageTitle && <span className="rounded-full border border-[var(--app-border)] px-3 py-1 text-xs font-semibold">Package: {selectedCustomerEntry.packageTitle}</span>}
                {selectedCustomerEntry.promotionTitle && <span className="rounded-full border border-[var(--app-border)] px-3 py-1 text-xs font-semibold">Offer: {selectedCustomerEntry.promotionTitle}</span>}
              </div>
            )}

            <section className="mt-5" aria-labelledby="queue-customer-services-title">
              <h3 id="queue-customer-services-title" className="font-semibold">Services and preferences</h3>
              <ul className="mt-2 space-y-2">
                {selectedCustomerEntry.services.map((service) => (
                  <li key={service.id} className="rounded-xl border border-[var(--app-border)] p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold">{service.name}</p>
                        <p className="mt-0.5 text-xs text-[var(--app-ink-muted)]">{service.category || "Service"} · {service.status.replaceAll("_", " ")}</p>
                      </div>
                      <p className="text-sm font-semibold">₱{Number(service.price).toFixed(2)}</p>
                    </div>
                    <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="text-[var(--app-ink-muted)]">Preferred staff</dt>
                        <dd className="mt-0.5 font-medium">
                          {service.preferredStaffId
                            ? staff.find((member) => member.id === service.preferredStaffId)?.fullName ?? "Preference saved"
                            : "No preference"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--app-ink-muted)]">Assigned staff</dt>
                        <dd className="mt-0.5 font-medium">
                          {service.assignedStaffId
                            ? staff.find((member) => member.id === service.assignedStaffId)?.fullName ?? "Assigned"
                            : "Not assigned"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--app-ink-muted)]">Station</dt>
                        <dd className="mt-0.5 font-medium">{service.stationLabel ?? "Not assigned"}</dd>
                      </div>
                      <div>
                        <dt className="text-[var(--app-ink-muted)]">Seat</dt>
                        <dd className="mt-0.5 font-medium">{service.customerServiceSeatLabel ?? "Not assigned"}</dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            </section>

            {selectedCustomerEntry.additionalNotes && (
              <section className="mt-4 rounded-xl border border-[var(--app-border)] p-3" aria-labelledby="queue-customer-notes-title">
                <h3 id="queue-customer-notes-title" className="text-sm font-semibold">Customer preferences and notes</h3>
                <p className="mt-1 text-sm leading-relaxed">{selectedCustomerEntry.additionalNotes}</p>
              </section>
            )}
          </section>
        </div>,
        document.body,
      )}
    </div>
  );
}
