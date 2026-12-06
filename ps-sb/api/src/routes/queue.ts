import { Router, type Request } from "express";
import { writeAuditLog } from "../lib/auditLog.js";
import { getSupabase, getSupabaseAdmin, getSupabaseForUser, isMissingWaitEvidenceColumns } from "../lib/supabase.js";
import { rateLimit, requestIpKey } from "../middleware/rateLimit.js";
import { getAuthenticatedUser } from "./auth.js";
import { estimateEntryWait, estimateQueueWaitQuote, WaitQuoteInputError } from "../services/forecast.js";
import { enqueueQueueSmsOnce } from "../services/queueNotifications.js";
import {
  isLateAppointment,
  blocksLiveStation,
  canShareHairSeatWithNailService,
  resolveEffectiveArrival,
  resolveJoinStatus,
  serviceLane,
  serviceSeatMatches,
  isEligibleServiceAssignee,
  staffCanPerformCategory,
  staffMatchesServicePreference,
  type ArrivalType,
  type PriorityType,
} from "../services/queueRules.js";
import { hasStaffRole } from "../services/staffRoles.js";
import { saveMarketingSmsPreference } from "../services/marketingSms.js";
import {
  createCustomerIdentityReviewSuggestions,
  hashCustomerDeviceToken,
} from "../services/customerIdentity.js";
import {
  allocateServicePrices,
  PromotionCodeError,
  resolvePromotionCodeQuote,
  type PromotionPriceLine,
} from "../services/promotionCodes.js";
import { config } from "../config.js";
export const queueRouter = Router();

const ALLOWED_PRIORITY: PriorityType[] = ["regular", "senior", "pwd"];
const ALLOWED_ARRIVAL: ArrivalType[] = ["walk_in", "appointment"];
const queueJoinActorKey = async (request: Request) => {
  if (request.body?.source !== "kiosk") {
    const user = await getAuthenticatedUser(request);
    if (user) return `account:${user.id}`;
  }

  const phone = typeof request.body?.contactNumber === "string"
    ? request.body.contactNumber.replace(/\D/g, "")
    : "";
  return phone ? `phone:${phone}` : "";
};
const queueJoinRateLimit = rateLimit([
  { key: requestIpKey, limit: 120, windowMs: 15 * 60 * 1000 },
  { key: queueJoinActorKey, limit: 5, windowMs: 60 * 60 * 1000 },
], "Too many queue booking attempts. Please wait before trying again.");

interface JoinQueueServiceRecord {
  id: string;
  category: string | null;
  name: string;
  price: number | string;
  duration_minutes: number | null;
  is_visible: boolean;
  is_available: boolean;
}

queueRouter.get("/history/transactions", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "You must be logged in." });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("account_role, is_active")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile?.is_active || profile.account_role !== "staff") {
      res.status(403).json({ success: false, message: "Active staff access is required." });
      return;
    }

    const { data: services, error: servicesError } = await supabase
      .from("queue_entry_services")
      .select("queue_entry_id")
      .eq("assigned_staff_id", user.id)
      .eq("status", "completed");
    if (servicesError) throw servicesError;
    const queueEntryIds = [...new Set((services ?? []).map((service) => service.queue_entry_id))];
    if (queueEntryIds.length === 0) {
      res.json({ success: true, transactions: [] });
      return;
    }

    const { data: transactions, error: transactionsError } = await supabase
      .from("pos_transactions")
      .select("id, queue_entry_id, ticket_number, customer_name, subtotal, discount_amount, total_amount, payment_method, status, created_at, pos_transaction_items ( service_name, quantity )")
      .in("queue_entry_id", queueEntryIds)
      .order("created_at", { ascending: false })
      .limit(500);
    if (transactionsError) throw transactionsError;
    res.json({ success: true, transactions: transactions ?? [] });
  } catch (error) {
    console.error("Staff transaction history load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load transaction history." });
  }
});

function stationMatchesService(stationCategory: string, serviceCategory: string) {
  const normalizedStation = stationCategory.trim().toLowerCase();
  const normalizedService = serviceCategory.trim().toLowerCase();

  const sameCategory = normalizedStation === normalizedService;
  const matchingSpecialtyLane = serviceLane(stationCategory) !== "other"
    && serviceLane(stationCategory) === serviceLane(serviceCategory);
  return sameCategory || matchingSpecialtyLane;
}

function getErrorDetails(error: unknown) {
  if (error instanceof Error) {
    return { code: null, message: error.message };
  }
  if (typeof error === "object" && error !== null) {
    const details = error as { code?: unknown; message?: unknown };
    return {
      code: typeof details.code === "string" ? details.code : null,
      message: typeof details.message === "string" ? details.message : null,
    };
  }
  return { code: null, message: null };
}

async function validateServiceSeatAssignment(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  seatId: string,
  serviceCategory: string,
  queueEntryId: string,
  serviceItemId: string,
) {
  const { data: seat, error: seatError } = await supabase
    .from("customer_service_seats")
    .select("id, label, category, is_active, manual_status")
    .eq("id", seatId)
    .maybeSingle();
  if (seatError) throw seatError;
  if (!seat || !seat.is_active
    || seat.manual_status === "unavailable"
    || seat.manual_status === "reserved") {
    return { error: { status: 409, message: "The selected service seat is unavailable." }, sharedHairSeat: false };
  }
  let sharedHairSeat = false;
  if (serviceLane(serviceCategory) === "nails") {
    const { data: sameVisitItems, error: sameVisitError } = await supabase
      .from("queue_entry_services")
      .select("status, service_stage, customer_service_seat_id, customer_seat_reserved_until, services ( category )")
      .eq("queue_entry_id", queueEntryId)
      .neq("id", serviceItemId)
      .in("status", ["pending", "in_service"]);
    if (sameVisitError) throw sameVisitError;
    const now = Date.now();
    const hairServices = (sameVisitItems ?? []).filter((reservation) => {
      const linkedService = Array.isArray(reservation.services) ? reservation.services[0] : reservation.services;
      return serviceLane(String(linkedService?.category ?? "")) === "hair";
    });
    const activeHairService = hairServices.find((reservation) =>
      reservation.status === "in_service"
      || reservation.service_stage === "in_service"
      || reservation.service_stage === "called"
      || (reservation.customer_seat_reserved_until !== null
        && Date.parse(reservation.customer_seat_reserved_until) > now)
    );
    if (hairServices.length > 0 && !activeHairService?.customer_service_seat_id) {
      return {
        error: { status: 409, message: "Call the hair service first to reserve the hair chair for this visit." },
        sharedHairSeat: false,
      };
    }
    if (activeHairService?.customer_service_seat_id) {
      if (activeHairService.customer_service_seat_id !== seatId) {
        return {
          error: { status: 409, message: "Use the hair chair already assigned to this visit for the foot/nail service." },
          sharedHairSeat: false,
        };
      }
      sharedHairSeat = canShareHairSeatWithNailService(
        serviceCategory,
        seat.category ?? "",
        seat.label,
        true,
      );
    }
  }
  if (!serviceSeatMatches(serviceCategory, seat.category ?? "", seat.label) && !sharedHairSeat) {
    return { error: { status: 400, message: "Choose a seat that matches this service category." }, sharedHairSeat: false };
  }

  const { data: reservations, error: reservationsError } = await supabase
    .from("queue_entry_services")
    .select("queue_entry_id, status, service_stage, customer_seat_reserved_until, queue_entries!inner(status)")
    .eq("customer_service_seat_id", seatId)
    .in("status", ["pending", "in_service"])
    .in("queue_entries.status", ["waiting", "in_service"])
    .neq("id", serviceItemId);
  if (reservationsError) throw reservationsError;
  const now = Date.now();
  const isReservedByAnotherEntry = (reservations ?? []).some((reservation) =>
    reservation.queue_entry_id !== queueEntryId
    && (reservation.status === "in_service"
      || reservation.service_stage === "called"
      || (reservation.customer_seat_reserved_until !== null
        && Date.parse(reservation.customer_seat_reserved_until) > now))
  );
  return {
    error: isReservedByAnotherEntry
      ? { status: 409, message: "The selected service seat is currently occupied or reserved." }
      : null,
    sharedHairSeat,
  };
}

// Salon is open 9 AM - 9 PM, but staff need time before opening and after
// closing to prep/close the shop, so appointment slots are restricted to
// 10 AM - 8 PM.
const APPOINTMENT_OPEN_HOUR = 10;
const APPOINTMENT_CLOSE_HOUR = 20;

queueRouter.post("/service/:itemId/start", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    const authorization = req.headers.authorization;
    if (!user || !authorization?.startsWith("Bearer ")) {
      res.status(401).json({ success: false, message: "You must be logged in." });
      return;
    }
    const userSupabase = getSupabaseForUser(authorization.slice("Bearer ".length));

    const supabase = getSupabaseAdmin();
    const { data: callerProfile, error: profileError } = await supabase
      .from("profiles")
      .select("account_role, is_active")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!callerProfile || !callerProfile.is_active || !["staff", "admin"].includes(callerProfile.account_role)) {
      res.status(403).json({ success: false, message: "Only active staff or administrators can start a service." });
      return;
    }

    const { data: item, error: itemError } = await supabase
      .from("queue_entry_services")
      .select("id, service_id, queue_entry_id, station_id, customer_service_seat_id, status, assigned_staff_id, preferred_staff_id, services ( category ), queue_entries ( ticket_number, customer_name, contact_number, preferred_staff_id, assigned_staff_id )")
      .eq("id", req.params.itemId)
      .maybeSingle();
    if (itemError) throw itemError;
    if (!item) {
      res.status(404).json({ success: false, message: "Service item not found." });
      return;
    }

    const entry = Array.isArray(item.queue_entries) ? item.queue_entries[0] : item.queue_entries;
    if (item.status !== "pending") {
      res.status(409).json({ success: false, message: "This service has already been accepted." });
      return;
    }
    const requestedSeatId = typeof req.body?.customerServiceSeatId === "string"
      ? req.body.customerServiceSeatId
      : "";
    if (!requestedSeatId || item.customer_service_seat_id !== requestedSeatId) {
      res.status(409).json({ success: false, message: "The service seat assignment has changed. Refresh and choose the assigned seat." });
      return;
    }
    const service = Array.isArray(item.services) ? item.services[0] : item.services;
    const seatValidation = await validateServiceSeatAssignment(
      supabase,
      requestedSeatId,
      String(service?.category ?? ""),
      item.queue_entry_id,
      item.id,
    );
    if (seatValidation.error) {
      res.status(seatValidation.error.status).json({ success: false, message: seatValidation.error.message });
      return;
    }
    const requestedStaffId = typeof req.body?.staffId === "string" ? req.body.staffId : null;
    const staffId = callerProfile.account_role === "admin" ? requestedStaffId : user.id;
    if (!staffId || (callerProfile.account_role === "staff" && requestedStaffId && requestedStaffId !== user.id)) {
      res.status(400).json({ success: false, message: "Select an eligible staff member." });
      return;
    }
    const { data: assignedStaff, error: assignedStaffError } = await supabase
      .from("profiles")
      .select("staff_role, is_active, account_role")
      .eq("id", staffId)
      .maybeSingle();
    if (assignedStaffError) throw assignedStaffError;

    if (!assignedStaff || !assignedStaff.is_active
      || !isEligibleServiceAssignee(assignedStaff.account_role, assignedStaff.staff_role)) {
      res.status(403).json({ success: false, message: "That staff member is not eligible for this service." });
      return;
    }

    const requestedStationId = typeof req.body?.stationId === "string" ? req.body.stationId : null;
    const { data: staffStations, error: staffStationsError } = await supabase
      .from("stations")
      .select("id, category, default_customer_service_seat_id")
      .eq("home_staff_id", staffId)
      .eq("is_active", true)
      .eq("is_out_of_service", false);
    if (staffStationsError) throw staffStationsError;
    const { data: coverageGrants, error: coverageGrantsError } = await supabase
      .from("staff_station_coverage_grants")
      .select("station_id")
      .eq("staff_id", staffId)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString());
    if (coverageGrantsError) throw coverageGrantsError;
    const coverageGrantIds = new Set((coverageGrants ?? []).map((grant) => grant.station_id));
    const { data: grantedStations, error: grantedStationsError } = coverageGrantIds.size > 0
      ? await supabase
        .from("stations")
        .select("id, category")
        .in("id", [...coverageGrantIds])
        .eq("is_active", true)
        .eq("is_out_of_service", false)
      : { data: [], error: null };
    if (grantedStationsError) throw grantedStationsError;
    const staffStationIds = new Set([
      ...(staffStations ?? []).map((station) => station.id),
      ...coverageGrantIds,
    ]);
    const hasMatchingStaffStation = [
      ...(staffStations ?? []),
      ...(grantedStations ?? []),
    ].some((station) =>
      stationMatchesService(station.category, String(service?.category ?? ""))
    );
    const explicitlyAssigned = item.assigned_staff_id === user.id
      || item.preferred_staff_id === user.id
      || entry?.preferred_staff_id === user.id
      || entry?.assigned_staff_id === user.id;
    const canTakeUnassignedService = staffStationIds.size === 0
      && !item.assigned_staff_id && !item.preferred_staff_id
      && !entry?.assigned_staff_id && !entry?.preferred_staff_id
      && staffCanPerformCategory(assignedStaff.staff_role, service?.category);
    if (callerProfile.account_role === "staff"
      && !staffMatchesServicePreference(item.preferred_staff_id, user.id)) {
      res.status(403).json({ success: false, message: "This service was requested for another staff member." });
      return;
    }
    if (callerProfile.account_role === "staff"
      && !explicitlyAssigned
      && !hasMatchingStaffStation
      && !canTakeUnassignedService) {
      res.status(403).json({ success: false, message: "This customer is not assigned to you." });
      return;
    }
    if (!staffCanPerformCategory(assignedStaff.staff_role, service?.category) && !hasMatchingStaffStation) {
      res.status(403).json({ success: false, message: "That staff member is not eligible for this service." });
      return;
    }
    const { data: activeVisitServices, error: activeVisitError } = await supabase
      .from("queue_entry_services")
      .select("assigned_staff_id, customer_service_seat_id, services ( category )")
      .eq("queue_entry_id", item.queue_entry_id)
      .neq("id", item.id)
      .eq("status", "in_service");
    if (activeVisitError) throw activeVisitError;
    if (activeVisitServices?.length === 0 && serviceLane(String(service?.category ?? "")) === "nails") {
      const { data: pendingVisitServices, error: pendingVisitError } = await supabase
        .from("queue_entry_services")
        .select("services ( category )")
        .eq("queue_entry_id", item.queue_entry_id)
        .neq("id", item.id)
        .eq("status", "pending");
      if (pendingVisitError) throw pendingVisitError;
      const hairServiceStillPending = (pendingVisitServices ?? []).some((pendingItem) => {
        const pendingService = Array.isArray(pendingItem.services) ? pendingItem.services[0] : pendingItem.services;
        return serviceLane(String(pendingService?.category ?? "")) === "hair";
      });
      if (hairServiceStillPending) {
        res.status(409).json({
          success: false,
          message: "Start the hair service first. The foot/nail service can then run alongside it in the same hair chair.",
        });
        return;
      }
    }
    if (activeVisitServices?.length) {
      const activeHairServices = activeVisitServices.filter((activeItem) => {
        const activeService = Array.isArray(activeItem.services) ? activeItem.services[0] : activeItem.services;
        return serviceLane(String(activeService?.category ?? "")) === "hair";
      });
      const activeHairService = activeHairServices[0];
      if (activeVisitServices.length !== 1
        || !activeHairService
        || serviceLane(String(service?.category ?? "")) !== "nails"
        || activeHairService.customer_service_seat_id !== requestedSeatId) {
        res.status(409).json({
          success: false,
          message: "Only one hair service and one foot/nail service can run together, using the same hair chair.",
        });
        return;
      }
      if (activeHairService.assigned_staff_id === staffId) {
        res.status(409).json({
          success: false,
          message: "Assign a different qualified staff member to the foot/nail service while the hair service is in progress.",
        });
        return;
      }
    }
    let candidateStations;

    if (requestedStationId) {
      const { data, error: stationError } = await supabase
        .from("stations")
        .select("id, label, category, home_staff_id, default_customer_service_seat_id, is_active, is_out_of_service")
        .eq("id", requestedStationId)
        .maybeSingle();
      if (stationError) throw stationError;
      if (!data || !data.is_active || data.is_out_of_service) {
        res.status(400).json({ success: false, message: "That station is not available." });
        return;
      }
      const serviceCategory = String(service?.category ?? "");
      if (!stationMatchesService(data.category, serviceCategory)) {
        res.status(400).json({ success: false, message: "Choose a station that matches this service category." });
        return;
      }
      if (data.home_staff_id && data.home_staff_id !== staffId && !coverageGrantIds.has(data.id)) {
        res.status(403).json({ success: false, message: "That station is assigned to another staff member." });
        return;
      }
      candidateStations = [data];
    } else {
      const [
        { data: occupied, error: occupiedError },
        { data: stations, error: stationsError },
      ] = await Promise.all([
        supabase
          .from("queue_entry_services")
          .select("station_id, station_reserved_until, status, service_stage, queue_entries!inner(status)")
          .in("status", ["pending", "in_service"])
          .in("queue_entries.status", ["waiting", "in_service"])
          .neq("id", item.id)
          .not("station_id", "is", null),
        supabase
          .from("stations")
          .select("id, label, category, home_staff_id, default_customer_service_seat_id, is_active")
          .eq("is_active", true)
          .eq("is_out_of_service", false)
          .order("label", { ascending: true }),
      ]);
      if (occupiedError) throw occupiedError;
      if (stationsError) throw stationsError;
      const now = Date.now();
      const occupiedIds = new Set((occupied ?? [])
        .filter((reservation) => blocksLiveStation(reservation, now))
        .map((row) => row.station_id));
      const serviceCategory = String(service?.category ?? "");
      candidateStations = (stations ?? []).filter((station) => {
        if (!stationMatchesService(station.category, serviceCategory)) return false;
        if (occupiedIds.has(station.id)) return false;
        if (staffStationIds.size > 0) return staffStationIds.has(station.id);
        return station.home_staff_id === null;
      });
    }

    if (staffStationIds.size > 0 && candidateStations.some((station) => !staffStationIds.has(station.id))) {
      res.status(403).json({ success: false, message: "Use the station assigned to this staff member." });
      return;
    }
    candidateStations = candidateStations.filter((station) =>
      !station.default_customer_service_seat_id
      || seatValidation.sharedHairSeat
      || station.default_customer_service_seat_id === requestedSeatId
    );
    if (candidateStations.length === 0) {
      res.status(409).json({ success: false, message: "Use the fixed service seat assigned to this staff member." });
      return;
    }

    let assignedStation: (typeof candidateStations)[number] | null = null;
    for (const station of candidateStations) {
      const { error: startError } = await userSupabase.rpc("start_service_item_and_release_lounge_seat", {
        p_item_id: item.id,
        p_station_id: station.id,
        p_staff_id: staffId,
      });
      if (!startError) {
        assignedStation = station;
        break;
      }
      if (startError.code !== "23505" && startError.code !== "23P01") throw startError;
    }

    if (!assignedStation) {
      res.status(409).json({ success: false, message: "No free station is available for this service." });
      return;
    }

    const { data: waitOutcome, error: waitOutcomeError } = await supabase
      .from("queue_entries")
      .select("created_at, actual_wait_min")
      .eq("id", item.queue_entry_id)
      .maybeSingle();
    if (waitOutcomeError) {
      console.error("Unable to load queue wait outcome after service start:", waitOutcomeError);
    } else if (waitOutcome && waitOutcome.actual_wait_min === null) {
      const actualWaitMinutes = (Date.now() - Date.parse(waitOutcome.created_at)) / 60_000;
      if (Number.isFinite(actualWaitMinutes) && actualWaitMinutes >= 0) {
        const { error: waitOutcomeUpdateError } = await supabase
          .from("queue_entries")
          .update({ actual_wait_min: actualWaitMinutes })
          .eq("id", item.queue_entry_id)
          .is("actual_wait_min", null);
        if (waitOutcomeUpdateError) {
          console.error("Unable to save observed queue wait after service start:", waitOutcomeUpdateError);
        }
      } else {
        console.error("Unable to save observed queue wait: queue creation time is invalid.");
      }
    }

    const sms = await enqueueQueueSmsOnce({
      entryId: item.queue_entry_id,
      phone: entry?.contact_number ?? null,
      customerName: entry?.customer_name ?? "there",
      milestone: "service_started",
      eventKey: `service-started:${item.id}`,
      extra: `Please proceed to ${assignedStation.label}.`,
    });

    await writeAuditLog({
      actorId: user.id,
      action: "queue.service_started",
      entityType: "queue_entry_service",
      entityId: item.id,
      summary: `Started service at ${assignedStation.label}.`,
      metadata: { stationId: assignedStation.id, staffId, ticketNumber: entry?.ticket_number },
    });
    res.json({ success: true, station: assignedStation.label, sms });
  } catch (error) {
    console.error("Start service failed:", error);
    const details = getErrorDetails(error);
    const missingDatabaseFunction = details.code === "PGRST202" || details.code === "42883";
    const assignmentConflict = details.code === "23514" || details.code === "23505" || details.code === "23P01";
    res.status(missingDatabaseFunction ? 503 : assignmentConflict ? 409 : 500).json({
      success: false,
      message: missingDatabaseFunction
        ? "Queue acceptance database functions are not installed. Apply the latest queue migration, then retry."
        : details.message ?? "Unable to accept customer. Check the API log for the database error.",
    });
  }
});

queueRouter.post("/:entryId/services", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "You must be logged in." });
      return;
    }
    const serviceId = typeof req.body?.serviceId === "string" ? req.body.serviceId : "";
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    if (!uuid.test(req.params.entryId) || !uuid.test(serviceId)) {
      res.status(400).json({ success: false, message: "Choose a valid queue visit and service." });
      return;
    }
    const { data: itemId, error } = await getSupabaseAdmin().rpc("append_lynq_queue_service", {
      p_entry_id: req.params.entryId,
      p_service_id: serviceId,
      p_actor_id: user.id,
    });
    if (error) {
      const status = error.code === "42501" ? 403
        : error.code === "P0002" ? 404
          : error.code === "P0001" || error.code === "23505" ? 409 : null;
      if (!status) throw error;
      res.status(status).json({ success: false, message: error.code === "23505" ? "This service is already on the visit." : error.message });
      return;
    }
    res.status(201).json({ success: true, itemId });
  } catch (error) {
    console.error("Add queue service failed:", error);
    const { code } = getErrorDetails(error);
    const missingMigration = code === "PGRST202" || code === "42883";
    res.status(missingMigration ? 503 : 500).json({
      success: false,
      message: missingMigration ? "Adding services is unavailable until the queue add-on migration is applied." : "Unable to add the service.",
    });
  }
});

queueRouter.post("/service/:itemId/call", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "You must be logged in." });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("account_role, is_active")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile || !profile.is_active || !["staff", "admin"].includes(profile.account_role)) {
      res.status(403).json({ success: false, message: "Only active staff or administrators can call a customer." });
      return;
    }

    const { data: item, error: itemError } = await supabase
      .from("queue_entry_services")
      .select("id, queue_entry_id, station_id, customer_service_seat_id, status, service_stage, assigned_staff_id, preferred_staff_id, services ( category ), queue_entries ( ticket_number, customer_name, contact_number, preferred_staff_id, assigned_staff_id, arrival_type, appointment_at )")
      .eq("id", req.params.itemId)
      .maybeSingle();
    if (itemError) throw itemError;
    if (!item) {
      res.status(404).json({ success: false, message: "Service item not found." });
      return;
    }
    const entry = Array.isArray(item.queue_entries) ? item.queue_entries[0] : item.queue_entries;
    if (item.status !== "pending") {
      res.status(409).json({ success: false, message: "This service is no longer waiting to start." });
      return;
    }
    if (entry?.arrival_type === "appointment" && entry.appointment_at) {
      const appointmentTime = Date.parse(entry.appointment_at);
      if (Number.isFinite(appointmentTime) && appointmentTime > Date.now()) {
        res.status(409).json({
          success: false,
          message: "This appointment cannot be called before its scheduled time.",
        });
        return;
      }
    }
    const requestedSeatId = typeof req.body?.customerServiceSeatId === "string"
      ? req.body.customerServiceSeatId
      : "";
    if (!requestedSeatId) {
      res.status(400).json({ success: false, message: "Choose a service seat before calling the customer." });
      return;
    }
    const requestedStaffId = profile.account_role === "staff"
      ? user.id
      : typeof req.body?.staffId === "string"
        ? req.body.staffId
        : null;
    if (!requestedStaffId) {
      res.status(400).json({ success: false, message: "Choose an eligible staff member before calling the customer." });
      return;
    }
    const requestedStationId = typeof req.body?.stationId === "string" && req.body.stationId !== "auto"
      ? req.body.stationId
      : null;
    const service = Array.isArray(item.services) ? item.services[0] : item.services;
    if (profile.account_role === "staff" && !staffMatchesServicePreference(item.preferred_staff_id, user.id)) {
      res.status(403).json({ success: false, message: "This service was requested for another staff member." });
      return;
    }
    const seatValidation = await validateServiceSeatAssignment(
      supabase,
      requestedSeatId,
      String(service?.category ?? ""),
      item.queue_entry_id,
      item.id,
    );
    if (seatValidation.error) {
      res.status(seatValidation.error.status).json({ success: false, message: seatValidation.error.message });
      return;
    }

    const { data: assignedStaff, error: assignedStaffError } = await supabase
      .from("profiles")
      .select("staff_role, is_active, account_role")
      .eq("id", requestedStaffId)
      .maybeSingle();
    if (assignedStaffError) throw assignedStaffError;
    if (!assignedStaff || !assignedStaff.is_active
      || !isEligibleServiceAssignee(assignedStaff.account_role, assignedStaff.staff_role)) {
      res.status(403).json({ success: false, message: "That staff member is not eligible for this service." });
      return;
    }

    const [
      { data: staffStations, error: staffStationsError },
      { data: coverageGrants, error: coverageGrantsError },
      { data: stations, error: stationsError },
      { data: occupiedStations, error: occupiedStationsError },
    ] = await Promise.all([
      supabase
        .from("stations")
        .select("id")
        .eq("home_staff_id", requestedStaffId)
        .eq("is_active", true)
        .eq("is_out_of_service", false),
      supabase
        .from("staff_station_coverage_grants")
        .select("station_id")
        .eq("staff_id", requestedStaffId)
        .is("revoked_at", null)
        .gt("expires_at", new Date().toISOString()),
      supabase
        .from("stations")
        .select("id, category, home_staff_id, default_customer_service_seat_id, is_active, is_out_of_service")
        .eq("is_active", true)
        .eq("is_out_of_service", false)
        .order("label", { ascending: true }),
      supabase
        .from("queue_entry_services")
        .select("station_id, station_reserved_until, status, service_stage, queue_entries!inner(status)")
        .in("status", ["pending", "in_service"])
        .in("queue_entries.status", ["waiting", "in_service"])
        .neq("id", item.id)
        .not("station_id", "is", null),
    ]);
    if (staffStationsError) throw staffStationsError;
    if (coverageGrantsError) throw coverageGrantsError;
    if (stationsError) throw stationsError;
    if (occupiedStationsError) throw occupiedStationsError;

    const coverageGrantIds = new Set((coverageGrants ?? []).map((grant) => grant.station_id));
    const staffStationIds = new Set([
      ...(staffStations ?? []).map((station) => station.id),
      ...coverageGrantIds,
    ]);
    if (profile.account_role === "staff") {
      const explicitlyAssigned = item.assigned_staff_id === user.id
        || item.preferred_staff_id === user.id
        || entry?.preferred_staff_id === user.id
        || entry?.assigned_staff_id === user.id;
      const assignedToMatchingStation = (stations ?? []).some((station) =>
        staffStationIds.has(station.id)
        && stationMatchesService(station.category, String(service?.category ?? "")));
      const canTakeUnassignedService = staffStationIds.size === 0
        && !item.assigned_staff_id && !item.preferred_staff_id
        && !entry?.assigned_staff_id && !entry?.preferred_staff_id
        && staffCanPerformCategory(assignedStaff.staff_role, service?.category);
      if (!explicitlyAssigned && !assignedToMatchingStation && !canTakeUnassignedService) {
        res.status(403).json({ success: false, message: "This customer is not assigned to you." });
        return;
      }
    }
    const now = Date.now();
    const occupiedStationIds = new Set((occupiedStations ?? [])
      .filter((reservation) => blocksLiveStation(reservation, now))
      .map((reservation) => reservation.station_id));
    const matchingStations = (stations ?? []).filter((station) =>
      stationMatchesService(station.category, String(service?.category ?? ""))
      && (staffStationIds.size > 0
        ? staffStationIds.has(station.id)
        : station.home_staff_id === null)
      && !occupiedStationIds.has(station.id)
    );
    const matchingSeatStations = matchingStations.filter((station) =>
      !station.default_customer_service_seat_id || seatValidation.sharedHairSeat
      || station.default_customer_service_seat_id === requestedSeatId);
    const assignedStation = requestedStationId
      ? matchingStations.find((station) => station.id === requestedStationId)
      : matchingSeatStations.find((station) => station.id === item.station_id) ?? matchingSeatStations[0];
    if (!assignedStation) {
      if (!requestedStationId && matchingStations.length > 0) {
        res.status(409).json({ success: false, message: "Choose a chair that matches one of the available stations." });
        return;
      }
      if (requestedStationId && !stations?.some((station) => station.id === requestedStationId)) {
        res.status(409).json({ success: false, message: "The selected station is unavailable." });
        return;
      }
      if (requestedStationId && stations?.some((station) =>
        station.id === requestedStationId
        && !stationMatchesService(station.category, String(service?.category ?? ""))
      )) {
        res.status(400).json({ success: false, message: "Choose a station that matches this service category." });
        return;
      }
      if (requestedStationId && stations?.some((station) =>
        station.id === requestedStationId && (staffStationIds.size > 0
          ? !staffStationIds.has(station.id)
          : station.home_staff_id !== null)
      )) {
        res.status(403).json({ success: false, message: "That station is assigned to another staff member." });
        return;
      }
      res.status(409).json({ success: false, message: "No free station is available for this service." });
      return;
    }
    if (!staffCanPerformCategory(assignedStaff.staff_role, service?.category)
      && !staffStationIds.has(assignedStation.id)) {
      res.status(403).json({ success: false, message: "That staff member is not eligible for this service." });
      return;
    }
    const fixedSeatId = assignedStation.default_customer_service_seat_id;
    if (fixedSeatId && fixedSeatId !== requestedSeatId && !seatValidation.sharedHairSeat) {
      res.status(409).json({ success: false, message: "Use the fixed service seat assigned to this staff member." });
      return;
    }

    if (item.service_stage === "called"
      && item.customer_service_seat_id === requestedSeatId
      && item.station_id === assignedStation.id
      && item.assigned_staff_id === requestedStaffId) {
      res.json({ success: true, serviceStage: "called" });
      return;
    }

    let updateQuery = supabase
      .from("queue_entry_services")
      .update({
        service_stage: "called",
        customer_service_seat_id: requestedSeatId,
        customer_seat_reserved_until: null,
        station_id: assignedStation.id,
        station_reserved_until: null,
        assigned_staff_id: requestedStaffId,
      })
      .eq("id", item.id)
      .eq("status", "pending")
      .eq("service_stage", item.service_stage === "called" ? "called" : "waiting");
    updateQuery = item.customer_service_seat_id
      ? updateQuery.eq("customer_service_seat_id", item.customer_service_seat_id)
      : updateQuery.is("customer_service_seat_id", null);
    updateQuery = item.station_id
      ? updateQuery.eq("station_id", item.station_id)
      : updateQuery.is("station_id", null);
    updateQuery = item.assigned_staff_id
      ? updateQuery.eq("assigned_staff_id", item.assigned_staff_id)
      : updateQuery.is("assigned_staff_id", null);
    const { data: updated, error: updateError } = await updateQuery.select("id").maybeSingle();
    if (updateError) throw updateError;
    if (!updated) {
      res.status(409).json({ success: false, message: "This service has changed. Refresh and try again." });
      return;
    }

    await writeAuditLog({
      actorId: user.id,
      action: "queue.customer_called",
      entityType: "queue_entry_service",
      entityId: item.id,
      summary: item.service_stage === "called"
        ? "Updated a customer's assigned service seat."
        : "Called a customer to begin a service.",
      metadata: {
        serviceStage: "called",
        serviceSeatId: requestedSeatId,
        stationId: assignedStation.id,
        reassigned: item.service_stage === "called",
      },
    });
    const sms = await enqueueQueueSmsOnce({
      entryId: item.queue_entry_id,
      phone: entry?.contact_number ?? null,
      customerName: entry?.customer_name ?? "there",
      milestone: "your_turn",
      eventKey: item.service_stage === "called"
        ? `staff-call:${item.id}:${requestedSeatId}:${Date.now()}`
        : `staff-call:${item.id}`,
      extra: `Please proceed to your assigned service seat${item.service_stage === "called" ? " (updated)" : ""}. Ticket Q-${String(entry?.ticket_number ?? "").padStart(3, "0")}.`,
    });
    res.json({ success: true, serviceStage: "called", sms });
  } catch (error) {
    console.error("Call customer failed:", error);
    const details = getErrorDetails(error);
    const assignmentConflict = details.code === "23505" || details.code === "23P01";
    res.status(assignmentConflict ? 409 : 500).json({
      success: false,
      message: assignmentConflict
        ? "The selected seat or station is no longer available. Choose another and retry."
        : "Unable to call customer. Check the API log for the underlying error.",
    });
  }
});

queueRouter.patch("/service/:itemId/progress", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "You must be logged in." });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("account_role, is_active")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile || !profile.is_active || !["staff", "admin"].includes(profile.account_role)) {
      res.status(403).json({ success: false, message: "Only active staff or administrators can update service progress." });
      return;
    }

    const { data: item, error: itemError } = await supabase
      .from("queue_entry_services")
      .select("id, queue_entry_id, status, assigned_staff_id, queue_entries ( customer_name, contact_number )")
      .eq("id", req.params.itemId)
      .maybeSingle();
    if (itemError) throw itemError;
    if (!item) {
      res.status(404).json({ success: false, message: "Service item not found." });
      return;
    }
    if (item.status !== "in_service") {
      res.status(409).json({ success: false, message: "Progress updates are available while a service is in progress." });
      return;
    }
    if (profile.account_role === "staff" && item.assigned_staff_id !== user.id) {
      res.status(403).json({ success: false, message: "Only the assigned staff member can update this service." });
      return;
    }
    if (typeof req.body?.message !== "string" || req.body.message.trim().length > 160) {
      res.status(400).json({ success: false, message: "Progress updates must be 160 characters or fewer." });
      return;
    }

    const message = req.body.message.trim() || null;
    const { data: updated, error: updateError } = await supabase
      .from("queue_entry_services")
      .update({ staff_update: message, staff_updated_at: message ? new Date().toISOString() : null })
      .eq("id", item.id)
      .eq("status", "in_service")
      .select("id, staff_updated_at")
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updated) {
      res.status(409).json({ success: false, message: "This service has changed. Refresh and try again." });
      return;
    }

    await writeAuditLog({
      actorId: user.id,
      action: "queue.service_progress_updated",
      entityType: "queue_entry_service",
      entityId: item.id,
      summary: "Updated service progress.",
      metadata: { hasStaffUpdate: Boolean(message) },
    });
    const entry = Array.isArray(item.queue_entries) ? item.queue_entries[0] : item.queue_entries;
    const sms = message
      ? await enqueueQueueSmsOnce({
        entryId: item.queue_entry_id,
        phone: entry?.contact_number ?? null,
        customerName: entry?.customer_name ?? "there",
        milestone: "service_progress",
        eventKey: `service-progress:${item.id}:${updated.staff_updated_at ?? Date.now()}`,
        extra: message,
      })
      : null;
    res.json({ success: true, staffUpdate: message, sms });
  } catch (error) {
    console.error("Service progress update failed:", error);
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Unable to update service progress.",
    });
  }
});

queueRouter.post("/service/:itemId/complete", async (req, res) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ success: false, message: "You must be logged in." });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("account_role, is_active")
      .eq("id", user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile || !profile.is_active || !["staff", "admin"].includes(profile.account_role)) {
      res.status(403).json({ success: false, message: "Only active staff or administrators can complete a service." });
      return;
    }

    const { data: item, error: itemError } = await supabase
      .from("queue_entry_services")
      .select("id, queue_entry_id, status, assigned_staff_id, queue_entries ( customer_name, contact_number )")
      .eq("id", req.params.itemId)
      .maybeSingle();
    if (itemError) throw itemError;
    if (!item) {
      res.status(404).json({ success: false, message: "Service item not found." });
      return;
    }
    if (profile.account_role === "staff" && item.assigned_staff_id !== user.id) {
      res.status(403).json({ success: false, message: "Only the assigned staff member can complete this service." });
      return;
    }
    if (item.status !== "in_service") {
      res.status(409).json({ success: false, message: "Only an in-progress service can be completed." });
      return;
    }

    const { error: completeError } = await supabase.rpc("complete_service_item_and_update_entry", {
      p_item_id: item.id,
    });
    if (completeError) throw completeError;

    await writeAuditLog({
      actorId: user.id,
      action: "queue.service_completed",
      entityType: "queue_entry_service",
      entityId: item.id,
      summary: "Completed a queue service.",
    });
    const entry = Array.isArray(item.queue_entries) ? item.queue_entries[0] : item.queue_entries;
    const sms = await enqueueQueueSmsOnce({
      entryId: item.queue_entry_id,
      phone: entry?.contact_number ?? null,
      customerName: entry?.customer_name ?? "there",
      milestone: "service_completed",
      eventKey: `service-completed:${item.id}`,
    });
    res.json({ success: true, sms });
  } catch (error) {
    console.error("Complete service failed:", error);
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Unable to complete service.",
    });
  }
});

queueRouter.post("/get-wait-quote", async (req, res) => {
  const rawServices: unknown = req.body?.services;
  if (!Array.isArray(rawServices) || rawServices.length === 0) {
    res.status(400).json({ success: false, message: "Select at least one service to estimate the wait." });
    return;
  }

  const requestedServices: { serviceId: string; preferredStaffId: string | null }[] = [];
  for (const rawService of rawServices) {
    if (typeof rawService !== "object" || rawService === null) {
      res.status(400).json({ success: false, message: "Selected services are invalid." });
      return;
    }
    const service = rawService as Record<string, unknown>;
    if (typeof service.serviceId !== "string" || !service.serviceId.trim()) {
      res.status(400).json({ success: false, message: "Selected services are invalid." });
      return;
    }
    requestedServices.push({
      serviceId: service.serviceId.trim(),
      preferredStaffId: typeof service.preferredStaffId === "string"
        ? service.preferredStaffId.trim() || null
        : null,
    });
  }

  const serviceById = new Map(requestedServices.map((service) => [service.serviceId, service]));
  const uniqueServices = [...serviceById.values()];
  const arrivalType = req.body?.arrivalType;
  if (arrivalType !== "walk_in" && arrivalType !== "appointment") {
    res.status(400).json({ success: false, message: "Choose a valid visit type to estimate the wait." });
    return;
  }

  try {
    const wait = await estimateQueueWaitQuote(uniqueServices, arrivalType);
    res.json({
      success: true,
      minutes: wait.ewtMinutes,
      method: wait.source,
      reason: "reason" in wait ? wait.reason : undefined,
    });
  } catch (error) {
    if (error instanceof WaitQuoteInputError) {
      res.status(400).json({ success: false, message: error.message });
      return;
    }
    console.error("Queue wait quote failed:", error);
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Unable to estimate the queue wait.",
    });
  }
});

queueRouter.post("/join", queueJoinRateLimit, async (req, res) => {
  try {
    let customerName = String(req.body.customerName ?? "").trim();
    let contactNumber = String(req.body.contactNumber ?? "").trim() || null;
    const marketingConsent = req.body.marketingConsent === true;
    const source = req.body.source === "kiosk" ? "kiosk" : "qr_mobile";
    let customerAccountId: string | null = null;
    const user = source === "kiosk" ? null : await getAuthenticatedUser(req);
    if (user) {
      const { data: customerAccount, error: accountError } = await getSupabaseAdmin()
        .from("customer_accounts")
        .select("user_id, display_name, contact_number")
        .eq("user_id", user.id)
        .maybeSingle();
      if (accountError) throw accountError;
      if (customerAccount) {
        customerAccountId = customerAccount.user_id;
        customerName = customerAccount.display_name;
        contactNumber = customerAccount.contact_number;
      }
    }
    const additionalNotes = String(req.body.additionalNotes ?? "").trim();
    const preferredStaffId = String(req.body.preferredStaffId ?? "").trim() || null;
    const serviceIds: string[] = Array.isArray(req.body.serviceIds)
      ? req.body.serviceIds.map((id: unknown) => String(id))
      : [];
    const packageId = String(req.body.packageId ?? "").trim() || null;
    const promoCode = String(req.body.promoCode ?? "").trim();
    const rawServicePreferences: unknown = req.body.servicePreferences;
    if (rawServicePreferences !== undefined && !Array.isArray(rawServicePreferences)) {
      res.status(400).json({ success: false, message: "Service staff preferences are invalid." });
      return;
    }
    const servicePreferences: { serviceId: string; staffId: string }[] = [];
    for (const rawPreference of Array.isArray(rawServicePreferences) ? rawServicePreferences : []) {
      if (typeof rawPreference !== "object" || rawPreference === null) {
        res.status(400).json({ success: false, message: "Service staff preferences are invalid." });
        return;
      }
      const preference = rawPreference as Record<string, unknown>;
      if (typeof preference.serviceId !== "string" || !preference.serviceId.trim()
        || typeof preference.staffId !== "string" || !preference.staffId.trim()) {
        res.status(400).json({ success: false, message: "Service staff preferences are invalid." });
        return;
      }
      servicePreferences.push({
        serviceId: preference.serviceId.trim(),
        staffId: preference.staffId.trim(),
      });
    }
    let arrivalType = req.body.arrivalType as ArrivalType;
    let priorityType = req.body.priorityType as PriorityType;
    const appointmentAt = req.body.appointmentAt ? String(req.body.appointmentAt) : null;
    let scheduledAppointmentAt: string | null = null;

    if (!customerName) {
      res.status(400).json({ success: false, message: "Please enter your name." });
      return;
    }
    if (contactNumber && !/^09\d{9}$/.test(contactNumber)) {
      res.status(400).json({
        success: false,
        message: "Enter a valid Philippine mobile number: 11 digits starting with 09.",
      });
      return;
    }
    if (!customerAccountId && !contactNumber) {
      res.status(400).json({ success: false, message: "Enter a mobile number so your visit can be identified." });
      return;
    }
    if (marketingConsent && !contactNumber) {
      res.status(400).json({
        success: false,
        message: "A mobile number is required to receive promotional text messages.",
      });
      return;
    }
    if (serviceIds.length === 0) {
      res.status(400).json({ success: false, message: "Please select at least one service." });
      return;
    }
    if (!ALLOWED_ARRIVAL.includes(arrivalType)) arrivalType = "walk_in";
    if (!ALLOWED_PRIORITY.includes(priorityType)) priorityType = "regular";

    const lateAppointment = isLateAppointment(appointmentAt);
    const effectiveArrival = resolveEffectiveArrival(arrivalType, lateAppointment);
    const status = resolveJoinStatus(arrivalType, lateAppointment);

    let notesForEntry = additionalNotes;
    if (arrivalType === "appointment" && appointmentAt) {
      const scheduled = new Date(appointmentAt);
      if (Number.isNaN(scheduled.getTime())) {
        res.status(400).json({ success: false, message: "Invalid appointment date or time." });
        return;
      }
      if (!lateAppointment && scheduled.getTime() <= Date.now()) {
        res.status(400).json({ success: false, message: "Appointment time must be in the future." });
        return;
      }
      const hour = scheduled.getHours();
      if (hour < APPOINTMENT_OPEN_HOUR || hour >= APPOINTMENT_CLOSE_HOUR) {
        res.status(400).json({
          success: false,
          message: "Appointments are available between 10:00 AM and 8:00 PM.",
        });
        return;
      }
      if (!lateAppointment) scheduledAppointmentAt = scheduled.toISOString();
      const appointmentLabel = scheduled.toLocaleString("en-PH", {
        dateStyle: "medium",
        timeStyle: "short",
      });
      notesForEntry = additionalNotes
        ? `[Appointment: ${appointmentLabel}] ${additionalNotes}`
        : `[Appointment: ${appointmentLabel}]`;
    }

    const supabase = getSupabaseAdmin();
    const { data: services, error: servicesError } = await supabase
      .from("services")
      .select("id, category, name, price, duration_minutes, is_visible, is_available")
      .in("id", [...new Set(serviceIds)]);

    if (servicesError) throw new Error(servicesError.message);
    const selected = ((services ?? []) as JoinQueueServiceRecord[]).filter((service) => service.is_visible && service.is_available);
    if (selected.length === 0) {
      res.status(400).json({ success: false, message: "The selected services are no longer available." });
      return;
    }
    if (selected.length !== new Set(serviceIds).size || (!packageId && new Set(serviceIds).size !== serviceIds.length)) {
      res.status(400).json({ success: false, message: "The selected services are invalid or no longer available." });
      return;
    }

    let packagePrice: number | null = null;
    if (packageId) {
      const { data: packageItem, error: packageError } = await supabase
        .from("service_packages")
        .select("id, price, package_type, is_active, service_package_items ( service_id, quantity )")
        .eq("id", packageId)
        .maybeSingle();
      if (packageError) throw new Error(`Unable to load the selected service package: ${packageError.message}`);
      const packageServiceIds = packageItem?.service_package_items.flatMap((item) =>
        Array.from({ length: item.quantity }, () => item.service_id),
      ) ?? [];
      if (!packageItem || !packageItem.is_active || packageItem.package_type !== "service_bundle"
        || [...packageServiceIds].sort().join("|") !== [...serviceIds].sort().join("|")) {
        res.status(400).json({ success: false, message: "The selected service package is no longer available." });
        return;
      }
      packagePrice = Number(packageItem.price);
      if (!Number.isFinite(packagePrice) || packagePrice < 0) {
        throw new Error("The selected service package has an invalid price.");
      }
    }

    const selectedServiceIds = new Set(selected.map((service) => service.id));
    const staffByService = new Map<string, string>();
    for (const preference of servicePreferences) {
      if (!selectedServiceIds.has(preference.serviceId) || staffByService.has(preference.serviceId)) {
        res.status(400).json({ success: false, message: "Service staff preferences do not match the selected services." });
        return;
      }
      staffByService.set(preference.serviceId, preference.staffId);
    }
    const firstSelectedService = selected.find((service) => service.id === serviceIds[0]);
    if (preferredStaffId && firstSelectedService && !staffByService.has(firstSelectedService.id)) {
      staffByService.set(firstSelectedService.id, preferredStaffId);
    }

    const preferredStaffIds = [...new Set(staffByService.values())];
    if (preferredStaffIds.length > 0) {
      const { data: preferredStaff, error: preferredStaffError } = await supabase
        .from("profiles")
        .select("id, account_role, staff_role, is_active")
        .in("id", preferredStaffIds);
      if (preferredStaffError) throw new Error(preferredStaffError.message);
      const preferredStaffById = new Map((preferredStaff ?? []).map((staff) => [staff.id, staff]));
      for (const [serviceId, staffId] of staffByService) {
        const service = selected.find((item) => item.id === serviceId);
        const staff = preferredStaffById.get(staffId);
        if (!service || !staff || !staff.is_active
          || !["staff", "admin"].includes(staff.account_role)
          || (staff.account_role === "admin" && !hasStaffRole(staff.staff_role, "hairstylist"))
          || !staffCanPerformCategory(staff.staff_role, service.category)) {
          res.status(400).json({ success: false, message: "A selected staff member cannot perform the assigned service." });
          return;
        }
      }
    }

    const orderedServices: JoinQueueServiceRecord[] = serviceIds.map((serviceId: string) =>
      selected.find((service: JoinQueueServiceRecord) => service.id === serviceId)!);
    const basePrices: number[] = orderedServices.map((service) => Number(service.price || 0));
    const originalLinePrices: number[] = packagePrice === null
      ? basePrices.map((price) => Math.round(price * 100) / 100)
      : allocateServicePrices(packagePrice, basePrices);
    const originalPrice = Math.round(originalLinePrices.reduce((sum, price) => sum + price, 0) * 100) / 100;
    const totalDuration = orderedServices.reduce((sum, service) => sum + Number(service.duration_minutes || 0), 0);
    const promotionQuote = promoCode
      ? await resolvePromotionCodeQuote(supabase, {
        promoCode,
        serviceIds,
        packageId,
        contactNumber,
      })
      : null;
    const priceLines: PromotionPriceLine[] = promotionQuote?.lines ?? orderedServices.map((service, index) => ({
      serviceId: service.id,
      serviceName: service.name,
      originalPrice: originalLinePrices[index],
      discountAmount: 0,
      finalPrice: originalLinePrices[index],
    }));
    const discountAmount = promotionQuote?.discountAmount ?? 0;
    const finalPrice = promotionQuote?.finalPrice ?? originalPrice;
    let predictedWaitMinutes: number | null = null;
    let waitPredictionSource: "application_fallback" | "mlr_model" | "unavailable" = "unavailable";
    let waitCaptureWarning: string | null = null;
    const waitQuoteRequest = estimateQueueWaitQuote(
        orderedServices.map((service) => ({
          serviceId: service.id,
          preferredStaffId: staffByService.get(service.id) ?? null,
        })),
        effectiveArrival,
    ).catch((error) => {
      console.error("Queue wait prediction snapshot failed during join:", error);
      return null;
    });

    const customerDeviceHash = source === "kiosk"
      ? null
      : hashCustomerDeviceToken(req.body.customerDeviceToken);
    const [{ data: customerIdentityId, error: customerIdentityError }, waitQuote] = await Promise.all([supabase.rpc(
      "get_or_create_customer_identity",
      {
        p_customer_account_id: customerAccountId,
        p_phone_number: contactNumber,
      },
    ), waitQuoteRequest]);
    if (waitQuote) {
      predictedWaitMinutes = waitQuote.ewtMinutes;
      waitPredictionSource = waitQuote.source;
    }
    if (predictedWaitMinutes === null) {
      waitCaptureWarning = "This visit's wait estimate could not be saved for accuracy reporting.";
    }
    if (customerIdentityError) throw customerIdentityError;
    if (typeof customerIdentityId !== "string") {
      throw new Error("Customer identity lookup returned an invalid response.");
    }

    if (marketingConsent && contactNumber) {
      await saveMarketingSmsPreference(contactNumber, true, "queue_join");
    }

    const entryValues = {
        customer_name: customerName,
        contact_number: contactNumber,
        customer_account_id: customerAccountId,
        customer_identity_id: customerIdentityId,
        customer_device_hash: customerDeviceHash,
        join_channel: source === "kiosk" ? "kiosk" : "qr",
        ...(promotionQuote ? {
          service_package_id: packageId,
          promotion_id: promotionQuote.promotionId,
          promo_code: promotionQuote.promoCode,
          promotion_name: promotionQuote.promotionName,
          promotion_discount_type: promotionQuote.discountType === "percent" ? "percentage" : promotionQuote.discountType,
          promotion_discount_value: promotionQuote.discountValue,
          discount_percentage: promotionQuote.discountPercentage,
          original_price: originalPrice,
          discount_amount: discountAmount,
          final_price: finalPrice,
        } : {}),
        preferred_staff_id: preferredStaffId,
        priority_type: priorityType,
        arrival_type: effectiveArrival,
        appointment_at: scheduledAppointmentAt,
        status,
        estimated_duration: totalDuration,
        predicted_wait_min: predictedWaitMinutes,
        additional_notes: notesForEntry || null,
    };
    const insertTicket = (values: typeof entryValues & { workload_wait_min?: number | null; wait_model_id?: string | null }) =>
      supabase.from("queue_entries").insert(values)
      .select("id, ticket_number, customer_name, contact_number, preferred_staff_id, priority_type, arrival_type, appointment_at, status, estimated_duration, additional_notes, position, created_at")
      .single();
    let result = await insertTicket({
      ...entryValues,
      workload_wait_min: waitQuote && "workloadWaitMinutes" in waitQuote ? waitQuote.workloadWaitMinutes : null,
      wait_model_id: waitQuote && "modelId" in waitQuote ? waitQuote.modelId : null,
    });
    if (isMissingWaitEvidenceColumns(result.error)) {
      console.warn("Queue join is using the previous schema. Apply the wait prediction evidence migration.");
      result = await insertTicket(entryValues);
    }
    const { data: queueEntry, error: queueError } = result;

    if (queueError) {
      if (queueError.code === "23P01") {
        res.status(409).json({
          success: false,
          message: "That staff member already has an appointment at this time. Please choose a different time or staff member.",
        });
        return;
      }
      if (queueError.code === "23505") {
        res.status(409).json({
          success: false,
          message: "You already have an active queue entry with this contact number.",
        });
        return;
      }
      throw new Error(queueError.message || "Unable to join the queue.");
    }

    const priceLinesByService = new Map<string, PromotionPriceLine[]>();
    for (const priceLine of priceLines) {
      const currentLines = priceLinesByService.get(priceLine.serviceId) ?? [];
      currentLines.push(priceLine);
      priceLinesByService.set(priceLine.serviceId, currentLines);
    }
    const serviceLineOffsets = new Map<string, number>();
    const queueServiceRows = orderedServices.map((service) => {
      const lineOffset = serviceLineOffsets.get(service.id) ?? 0;
      const line = priceLinesByService.get(service.id)?.[lineOffset];
      serviceLineOffsets.set(service.id, lineOffset + 1);
      const servicePrice = line?.finalPrice ?? Number(service.price || 0);
      const row = {
        queue_entry_id: queueEntry.id,
        service_id: service.id,
        price: servicePrice,
        estimated_duration: Number(service.duration_minutes || 0),
        preferred_staff_id: staffByService.get(service.id) ?? null,
      };
      return promotionQuote ? {
        ...row,
        original_price: line?.originalPrice ?? Number(service.price || 0),
        discount_amount: line?.discountAmount ?? 0,
        discount_percentage: promotionQuote.discountPercentage,
        promotion_id: promotionQuote.promotionId,
        promo_code: promotionQuote.promoCode,
        promotion_name: promotionQuote.promotionName,
        final_price: servicePrice,
      } : row;
    });

    const { error: queueServicesError } = await supabase
      .from("queue_entry_services")
      .insert(queueServiceRows);

    if (queueServicesError) {
      await supabase.from("queue_entries").delete().eq("id", queueEntry.id);
      throw new Error("Unable to save the selected services.");
    }

    if (contactNumber) {
      const { error: customerError } = await supabase
        .from("customer_records")
        .upsert({
          contact_number: contactNumber,
          display_name: customerName,
          updated_at: new Date().toISOString(),
        }, { onConflict: "contact_number" });
      if (customerError) {
        await supabase.from("queue_entries").delete().eq("id", queueEntry.id);
        throw new Error(`Unable to save customer details: ${customerError.message}`);
      }
    }

    const { error: workstationError } = await supabase.rpc("assign_workstations_for_entry", {
      p_entry_id: queueEntry.id,
    });
    if (workstationError) {
      await supabase.from("queue_entries").delete().eq("id", queueEntry.id);
      throw new Error(`Unable to assign salon workstations: ${workstationError.message}`);
    }

    const { error: customerSeatsError } = await supabase.rpc("assign_customer_service_seats_for_entry", {
      p_entry_id: queueEntry.id,
    });
    if (customerSeatsError) {
      await supabase.from("queue_entries").delete().eq("id", queueEntry.id);
      throw new Error(`Unable to assign customer service seats: ${customerSeatsError.message}`);
    }

    const { data: entryServices, error: entryServicesError } = await supabase
      .from("queue_entry_services")
      .select("id, station_id, assigned_staff_id, preferred_staff_id, services ( category )")
      .eq("queue_entry_id", queueEntry.id);
    if (entryServicesError) {
      await supabase.from("queue_entries").delete().eq("id", queueEntry.id);
      throw entryServicesError;
    }
    const { data: stations, error: stationsError } = await supabase
      .from("stations")
      .select("id, category, home_staff_id, default_customer_service_seat_id, is_active, is_out_of_service");
    if (stationsError) {
      await supabase.from("queue_entries").delete().eq("id", queueEntry.id);
      throw stationsError;
    }

    const stationById = new Map((stations ?? []).map((station) => [station.id, station]));
    for (const serviceItem of entryServices ?? []) {
      const service = Array.isArray(serviceItem.services) ? serviceItem.services[0] : serviceItem.services;
      const serviceCategory = String(service?.category ?? "");
      const itemStation = serviceItem.station_id ? stationById.get(serviceItem.station_id) : undefined;
      const assignedStaffId = serviceItem.assigned_staff_id ?? serviceItem.preferred_staff_id;
      const staffStation = assignedStaffId
        ? (stations ?? []).find((station) =>
          station.home_staff_id === assignedStaffId
          && station.is_active
          && !station.is_out_of_service
          && stationMatchesService(station.category, serviceCategory)
        )
        : undefined;
      const seatStation = itemStation?.default_customer_service_seat_id
        && itemStation.is_active
        && !itemStation.is_out_of_service
        ? itemStation
        : staffStation;
      const fixedSeatId = seatStation?.default_customer_service_seat_id;
      if (!seatStation || !fixedSeatId
        || !serviceSeatMatches(serviceCategory, seatStation.category, "")) continue;
      const { error: fixedSeatError } = await supabase
        .from("queue_entry_services")
        .update({
          customer_service_seat_id: fixedSeatId,
          customer_seat_reserved_until: null,
        })
        .eq("id", serviceItem.id)
        .eq("queue_entry_id", queueEntry.id);
      if (fixedSeatError) {
        await supabase.from("queue_entries").delete().eq("id", queueEntry.id);
        throw new Error(`Unable to assign the staff member's fixed service seat: ${fixedSeatError.message}`);
      }
    }

    const { data: assignedItems, error: assignedItemsError } = await supabase
      .from("queue_entry_services")
      .select("customer_service_seat_id")
      .eq("queue_entry_id", queueEntry.id);
    if (assignedItemsError) {
      await supabase.from("queue_entries").delete().eq("id", queueEntry.id);
      throw assignedItemsError;
    }

    const serviceSeatIds = [...new Set((assignedItems ?? [])
      .map((item) => item.customer_service_seat_id)
      .filter((id): id is string => Boolean(id)))];
    const assignedSeatLabels: string[] = [];
    if (serviceSeatIds.length > 0) {
      const { data: assignedSeats, error: assignedSeatsError } = await supabase
        .from("customer_service_seats")
        .select("id, label")
        .in("id", serviceSeatIds);
      if (assignedSeatsError) {
        await supabase.from("queue_entries").delete().eq("id", queueEntry.id);
        throw assignedSeatsError;
      }
      const labelsById = new Map((assignedSeats ?? []).map((seat) => [seat.id, seat.label]));
      for (const seatId of serviceSeatIds) {
        const label = labelsById.get(seatId);
        if (label) assignedSeatLabels.push(label);
      }
    }

    if (promotionQuote) {
      const { error: redemptionError } = await supabase.rpc("redeem_queue_promotion_code", {
        p_promotion_id: promotionQuote.promotionId,
        p_queue_entry_id: queueEntry.id,
        p_promo_code: promotionQuote.promoCode,
        p_customer_phone: contactNumber,
        p_discount_percentage: promotionQuote.discountPercentage,
        p_original_price: promotionQuote.originalPrice,
        p_discount_amount: promotionQuote.discountAmount,
        p_final_price: promotionQuote.finalPrice,
      });
      if (redemptionError) {
        await supabase.from("queue_entries").delete().eq("id", queueEntry.id);
        if (redemptionError.code === "P0001") {
          res.status(409).json({ success: false, message: redemptionError.message });
          return;
        }
        throw new Error(`Unable to record the promotion redemption: ${redemptionError.message}`);
      }
    }

    void createCustomerIdentityReviewSuggestions({
      supabase,
      queueEntryId: queueEntry.id,
      customerName,
      contactNumber: contactNumber ?? "",
      deviceHash: customerDeviceHash,
    }).catch((error) => console.error("Customer identity review suggestion creation failed:", error));

    void Promise.resolve().then(async () => {
      await enqueueQueueSmsOnce({
        entryId: queueEntry.id,
        phone: contactNumber,
        customerName,
        milestone: "joined",
        eventKey: `joined:${queueEntry.id}`,
        extra: [
          `Ticket ${queueEntry.position ?? "pending"}.`,
          assignedSeatLabels.length > 0
            ? `Service seat${assignedSeatLabels.length > 1 ? "s" : ""}: ${assignedSeatLabels.join(", ")}.`
            : "No service seat is available yet; please ask reception.",
          predictedWaitMinutes !== null
            ? `Est. wait ~${Math.ceil(predictedWaitMinutes)} min.`
            : "Wait estimate unavailable right now.",
        ].join(" "),
      }).catch((error) => console.error("Joined-ticket SMS enqueue failed:", error));

      await writeAuditLog({
      actorId: null,
      action: "queue.joined",
      entityType: "queue_entry",
      entityId: queueEntry.id,
      summary: "Customer joined the queue.",
      metadata: {
        actorName: customerName,
        accountRole: user ? "customer" : "anonymous customer",
        customerUserId: user?.id ?? null,
        ticketNumber: queueEntry.ticket_number,
        arrivalType: effectiveArrival,
        priorityType,
        serviceCount: orderedServices.length,
        source,
      },
      }).catch((error) => console.error("Joined-ticket audit log failed:", error));
    }).catch((error) => console.error("Joined-ticket follow-up failed:", error));

    res.status(201).json({
      success: true,
      source,
      lateAppointment,
      entry: {
        ...queueEntry,
        assigned_service_seat_labels: assignedSeatLabels,
      },
      wait: {
        ewtMinutes: predictedWaitMinutes,
        source: waitPredictionSource,
        accuracyCaptureWarning: waitCaptureWarning,
      },
      sms: null,
    });
  } catch (error) {
    if (error instanceof PromotionCodeError) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    console.error("Join queue failed:", error);
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Unable to join the queue.",
    });
  }
});

queueRouter.get("/no-show-risk", (_req, res) => {
  res.status(501).json({
    success: false,
    message: "No-show risk predictions are not currently available.",
  });
});

queueRouter.get("/:entryId", async (req, res) => {
  const { entryId } = req.params;
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("queue_entries")
    .select("id, ticket_number, customer_name, status, position, predicted_wait_min, estimated_duration, additional_notes, created_at, contact_number, customer_service_seat_id, promotion_id, queue_entry_services ( id, status, service_stage, station_id, customer_service_seat_id, staff_update, staff_updated_at, started_at, service_started_at, completed_at, services ( name ) )")
    .eq("id", entryId)
    .maybeSingle();

  if (error) {
    res.status(500).json({ success: false, message: error.message });
    return;
  }
  if (!data) {
    res.status(404).json({ success: false, message: "This queue entry could not be found." });
    return;
  }

  const useSavedWait = req.query.savedWait === "1" && data.predicted_wait_min !== null;
  const liveWait = data.status === "waiting" && !useSavedWait
    ? estimateEntryWait(entryId).catch((error) => {
      console.error("Live customer wait estimate failed:", error);
      return null;
    })
    : null;

  let promotionSnapshot = {
    promo_code: null as string | null,
    promotion_name: null as string | null,
    promotion_discount_type: null as "percentage" | "fixed" | null,
    promotion_discount_value: null as number | null,
    discount_percentage: null as number | null,
    original_price: null as number | null,
    discount_amount: 0,
    final_price: null as number | null,
  };
  if (data.promotion_id) {
    const { data: snapshot, error: snapshotError } = await supabase
      .from("queue_entries")
      .select("promo_code, promotion_name, promotion_discount_type, promotion_discount_value, discount_percentage, original_price, discount_amount, final_price")
      .eq("id", entryId)
      .maybeSingle();
    if (snapshotError) {
      res.status(500).json({ success: false, message: snapshotError.message });
      return;
    }
    if (snapshot) promotionSnapshot = snapshot;
  }

  const stationIds = [...new Set((data.queue_entry_services ?? [])
    .map((item) => item.station_id)
    .filter((id): id is string => Boolean(id)))];
  const stationLabels = new Map<string, string>();
  if (stationIds.length > 0) {
    const { data: stations, error: stationsError } = await supabase
      .from("stations")
      .select("id, label")
      .in("id", stationIds);
    if (stationsError) {
      res.status(500).json({ success: false, message: stationsError.message });
      return;
    }
    for (const station of stations ?? []) stationLabels.set(station.id, station.label);
  }

  const serviceSeatIds = [...new Set((data.queue_entry_services ?? [])
    .map((item) => item.customer_service_seat_id)
    .filter((id): id is string => Boolean(id)))];
  const serviceSeatLabels = new Map<string, string>();
  if (serviceSeatIds.length > 0) {
    const { data: seats, error: seatsError } = await supabase
      .from("customer_service_seats")
      .select("id, label")
      .in("id", serviceSeatIds);
    if (seatsError) {
      res.status(500).json({ success: false, message: seatsError.message });
      return;
    }
    for (const seat of seats ?? []) serviceSeatLabels.set(seat.id, seat.label);
  }

  const assignedServiceSeats = (data.queue_entry_services ?? []).map((item) => {
    const service = Array.isArray(item.services) ? item.services[0] : item.services;
    return {
      id: item.id,
      serviceName: service?.name ?? "Service",
      status: item.status,
      customerStage: item.service_stage,
      startedAt: item.service_started_at ?? item.started_at,
      completedAt: item.completed_at,
      staffUpdate: item.staff_update,
      staffUpdatedAt: item.staff_updated_at,
      staffStationLabel: item.station_id ? stationLabels.get(item.station_id) ?? null : null,
      serviceSeatLabel: item.customer_service_seat_id
        ? serviceSeatLabels.get(item.customer_service_seat_id) ?? null
        : null,
    };
  });

  let peopleAhead: number | null = null;
  if (data.status === "waiting" && data.position !== null) {
    const { count } = await supabase
      .from("queue_entries")
      .select("id", { count: "exact", head: true })
      .eq("status", "waiting")
      .lt("position", data.position);
    peopleAhead = count;
  }

  const wait = await liveWait;
  res.json({
    success: true,
    entry: {
      ...data,
      ...promotionSnapshot,
      assigned_service_seats: assignedServiceSeats,
    },
    peopleAhead,
    wait: wait ?? { ewtMinutes: null, source: "unavailable" },
  });
});

queueRouter.post("/:entryId/cancel", async (req, res) => {
  const { entryId } = req.params;
  const supabase = getSupabaseAdmin();
  const user = await getAuthenticatedUser(req);
  const { data: entry, error: entryError } = await supabase
    .from("queue_entries")
    .select("id, ticket_number, customer_name")
    .eq("id", entryId)
    .maybeSingle();
  if (entryError) {
    res.status(500).json({ success: false, message: entryError.message });
    return;
  }
  if (!entry) {
    res.status(404).json({ success: false, message: "Queue entry not found." });
    return;
  }
  const { error } = await supabase
    .from("queue_entries")
    .update({ status: "cancelled", position: null })
    .eq("id", entryId);

  if (error) {
    res.status(500).json({ success: false, message: error.message });
    return;
  }

  await writeAuditLog({
    actorId: null,
    action: "queue.cancelled",
    entityType: "queue_entry",
    entityId: entry.id,
    summary: "Cancelled a queue entry.",
    metadata: {
      actorName: entry.customer_name,
      accountRole: user ? "customer" : "anonymous customer",
      customerUserId: user?.id ?? null,
      ticketNumber: entry.ticket_number,
    },
  });
  res.json({ success: true });
});
