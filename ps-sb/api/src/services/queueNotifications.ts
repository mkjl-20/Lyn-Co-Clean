import { config } from "../config.js";
import { getSupabaseAdmin } from "../lib/supabase.js";
import { writeAuditLog } from "../lib/auditLog.js";
import { estimateEntryWait } from "./forecast.js";
import { isMissingTable } from "./staffAvailability.js";
import { chooseEligibleServiceSeat, serviceSeatMatches, shouldAutoCallAtEwt } from "./queueRules.js";
import { sendQueueSms, type Milestone } from "./sms.js";

interface QueuedMilestone {
  id: string;
  queue_entry_id: string;
  milestone: "joined" | "almost_your_turn" | "your_turn" | "admin_reordered" | "staff_reassigned" | "service_started" | "service_progress" | "service_completed";
  recipient: string;
  customer_name: string;
  extra: string | null;
  event_key: string | null;
  attempts: number;
}

async function writeSmsDeliveryAudit(
  message: QueuedMilestone,
  status: "success" | "failed",
  attempts: number,
  gatewayAcceptedAt?: string,
) {
  try {
    await writeAuditLog({
      actorId: null,
      action: status === "success"
        ? "notification.sms_gateway_accepted"
        : "notification.sms_gateway_failed",
      entityType: "queue_entry",
      entityId: message.queue_entry_id,
      summary: `SMS ${message.milestone} notification ${status === "success" ? "accepted by the gateway" : "failed after retries"} for queue entry ${message.queue_entry_id}.`,
      metadata: {
        status,
        accountRole: "system",
        actorName: "System notification",
        notificationChannel: "sms",
        milestone: message.milestone,
        outboxMessageId: message.id,
        attempts,
        gatewayAcceptedAt,
      },
    });
  } catch (error) {
    console.error("SMS delivery audit log failed:", error);
  }
}

let processing = false;
const requestedPriorityMessageIds = new Set<string>();
const inFlightMessageIds = new Set<string>();

export async function enqueueQueueSmsOnce(input: {
  entryId: string;
  phone: string | null;
  customerName: string;
  milestone: "joined" | "almost_your_turn" | "your_turn" | "admin_reordered" | "staff_reassigned" | "service_started" | "service_progress" | "service_completed";
  extra?: string;
  eventKey?: string;
  dispatchImmediately?: boolean;
}) {
  if (!input.phone) return { sent: false, reason: "guest_no_phone" as const };

  try {
    if (!config.smsApiKey || !config.smsGatewayUrl) {
      return await sendQueueSms({
        phone: input.phone,
        customerName: input.customerName,
        milestone: input.milestone,
        extra: input.extra,
      });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("queue_sms_outbox")
      .insert({
        queue_entry_id: input.entryId,
        milestone: input.milestone,
        recipient: input.phone,
        customer_name: input.customerName,
        extra: input.extra ?? null,
        event_key: input.eventKey ?? null,
      })
      .select("id")
      .maybeSingle();

    if (error?.code === "23505") return { sent: false, reason: "already_queued" as const };
    if (error && isMissingTable(error, "queue_sms_outbox")) {
      console.warn(`queue_sms_outbox is unavailable; skipping ${input.milestone} SMS to prevent duplicate sends.`);
      return { sent: false as const, reason: "outbox_unavailable" as const };
    }
    if (error) throw new Error(`Unable to queue SMS milestone: ${error.message}`);
    if (!data) return { sent: false, reason: "already_queued" as const };

    if (input.dispatchImmediately !== false) {
      void processQueueNotifications(data.id).catch((error: unknown) => {
        console.error("Immediate queue SMS delivery failed:", error);
      });
    }
    return { sent: false as const, queued: true as const };
  } catch (error) {
    console.error("Queue SMS enqueue failed:", error);
    return { sent: false, reason: "enqueue_failed" as const };
  }
}

async function deliverPendingMessages(priorityIds?: string[]) {
  if (!config.smsApiKey || !config.smsGatewayUrl) return;

  const supabase = getSupabaseAdmin();
  let query = supabase
    .from("queue_sms_outbox")
    .select("id, queue_entry_id, milestone, recipient, customer_name, extra, event_key, attempts")
    .eq("status", "pending")
    .lt("attempts", 5);
  query = priorityIds?.length
    ? query.in("id", priorityIds)
    : query.order("created_at", { ascending: true }).limit(50);
  const { data, error } = await query;
  if (error) throw new Error(`Unable to load queued SMS messages: ${error.message}`);

  for (const message of (data ?? []) as QueuedMilestone[]) {
    if (!priorityIds?.length && requestedPriorityMessageIds.size > 0) break;
    if (inFlightMessageIds.has(message.id)) continue;
    inFlightMessageIds.add(message.id);
    const attempts = message.attempts + 1;
    try {
      const result = await sendQueueSms({
        phone: message.recipient,
        customerName: message.customer_name,
        milestone: message.milestone as Milestone,
        extra: message.extra ?? undefined,
      });
      if (!result.sent) continue;

      const gatewayAcceptedAt = new Date().toISOString();
      const { data: updatedMessage, error: updateError } = await supabase
        .from("queue_sms_outbox")
        .update({ status: "sent", attempts, sent_at: gatewayAcceptedAt, last_error: null })
        .eq("id", message.id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      if (updateError) throw new Error(`Unable to mark SMS as sent: ${updateError.message}`);
      if (updatedMessage) await writeSmsDeliveryAudit(message, "success", attempts, gatewayAcceptedAt);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "SMS delivery failed.";
      const { data: updatedMessage, error: updateError } = await supabase
        .from("queue_sms_outbox")
        .update({
          status: attempts >= 5 ? "failed" : "pending",
          attempts,
          last_error: detail.slice(0, 500),
        })
        .eq("id", message.id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      if (updateError) {
        console.error("Queue SMS retry state update failed:", updateError.message);
      } else if (updatedMessage && attempts >= 5) {
        await writeSmsDeliveryAudit(message, "failed", attempts);
      }
      console.error("Queue SMS delivery failed:", detail);
    } finally {
      inFlightMessageIds.delete(message.id);
    }
  }
}

async function enqueueNearTurnMessages() {
  if (!config.smsApiKey || !config.smsGatewayUrl) return;

  const supabase = getSupabaseAdmin();
  const { data: entries, error } = await supabase
    .from("queue_entries")
    .select("id, ticket_number, customer_name, contact_number, position")
    .eq("status", "waiting")
    .not("contact_number", "is", null)
    .lte("position", 4)
    .order("position", { ascending: true, nullsFirst: false });
  if (error) throw new Error(`Unable to check near-turn queue positions: ${error.message}`);

  await Promise.all((entries ?? []).map(async (entry) => {
    if (entry.position === null) return;
    const clientsAhead = Math.max(0, Number(entry.position) - 1);
    if (clientsAhead < 1 || clientsAhead > 3) return;

    const wait = await estimateEntryWait(entry.id);
    await enqueueQueueSmsOnce({
      entryId: entry.id,
      phone: entry.contact_number,
      customerName: entry.customer_name,
      milestone: "almost_your_turn",
      eventKey: `almost-your-turn:${entry.id}`,
      dispatchImmediately: false,
      extra: [
        `You are ${clientsAhead} clients away.`,
        wait.ewtMinutes === null ? null : `Est. wait ${Math.round(wait.ewtMinutes)} mins.`,
        `Ticket Q-${String(entry.ticket_number).padStart(3, "0")}.`,
      ].filter((message): message is string => message !== null).join(" "),
    });
  }));
}

async function autoCallEligibleCustomers() {
  const supabase = getSupabaseAdmin();
  const { data: entries, error: entriesError } = await supabase
    .from("queue_entries")
    .select("id, ticket_number, customer_name, contact_number, position, appointment_at")
    .eq("status", "waiting")
    .order("position", { ascending: true, nullsFirst: false });
  if (entriesError) throw new Error(`Unable to check EWT-ready customers: ${entriesError.message}`);
  if (!entries?.length) return;

  const entryIds = entries.map((entry) => entry.id);
  const [serviceItemsResult, seatsResult, reservationsResult] = await Promise.all([
    supabase
      .from("queue_entry_services")
      .select("id, queue_entry_id, station_id, assigned_staff_id, preferred_staff_id, status, service_stage, customer_service_seat_id, services ( category )")
      .in("queue_entry_id", entryIds),
    supabase
      .from("customer_service_seats")
      .select("id, label, category, manual_status")
      .eq("is_active", true)
      .order("label"),
    supabase
      .from("queue_entry_services")
      .select("queue_entry_id, status, service_stage, customer_service_seat_id, customer_seat_reserved_until, queue_entries!inner(status)")
      .in("status", ["pending", "in_service"])
      .in("queue_entries.status", ["waiting", "in_service"])
      .not("customer_service_seat_id", "is", null),
  ]);
  if (serviceItemsResult.error) throw new Error(`Unable to load EWT-ready services: ${serviceItemsResult.error.message}`);
  if (seatsResult.error) throw new Error(`Unable to load service seats for auto-calling: ${seatsResult.error.message}`);
  if (reservationsResult.error) throw new Error(`Unable to check service seat reservations: ${reservationsResult.error.message}`);

  const itemsByEntry = new Map<string, typeof serviceItemsResult.data>();
  for (const item of serviceItemsResult.data ?? []) {
    const items = itemsByEntry.get(item.queue_entry_id) ?? [];
    items.push(item);
    itemsByEntry.set(item.queue_entry_id, items);
  }
  const reservations = (reservationsResult.data ?? []).map(({ queue_entries: _entry, ...reservation }) => reservation);
  const seats = seatsResult.data ?? [];
  const { data: stations, error: stationsError } = await supabase
    .from("stations")
    .select("id, home_staff_id, default_customer_service_seat_id, is_active, is_out_of_service");
  if (stationsError) throw new Error(`Unable to load fixed station seats: ${stationsError.message}`);
  const stationsById = new Map((stations ?? []).map((station) => [station.id, station]));
  const stationsByStaff = new Map<string, NonNullable<typeof stations>[number]>();
  const unavailableStationIds = new Set<string>();
  for (const station of stations ?? []) {
    if (station.home_staff_id) {
      const current = stationsByStaff.get(station.home_staff_id);
      if (!current || (station.is_active && !current.is_active)) {
        stationsByStaff.set(station.home_staff_id, station);
      }
    }
    if (!station.is_active || station.is_out_of_service) unavailableStationIds.add(station.id);
  }

  const now = Date.now();
  for (const entry of entries) {
    if (entry.position === null) continue;
    if (entry.appointment_at && Date.parse(entry.appointment_at) > now) continue;

    const entryItems = itemsByEntry.get(entry.id) ?? [];
    if (entryItems.some((item) =>
      item.status === "in_service" || item.service_stage === "called" || item.service_stage === "in_service"
    )) continue;

    const nextItem = entryItems.find((item) =>
      item.status === "pending" && item.service_stage === "waiting"
    );
    if (!nextItem) continue;
    const itemStation = nextItem.station_id ? stationsById.get(nextItem.station_id) : undefined;
    const assignedStaffId = nextItem.assigned_staff_id ?? nextItem.preferred_staff_id;
    const staffStation = assignedStaffId
      ? stationsByStaff.get(assignedStaffId)
      : undefined;
    if (itemStation && unavailableStationIds.has(itemStation.id)) continue;
    if (!itemStation && staffStation && unavailableStationIds.has(staffStation.id)) continue;

    const service = Array.isArray(nextItem.services) ? nextItem.services[0] : nextItem.services;
    const category = String(service?.category ?? "");
    if (!category) continue;

    const wait = await estimateEntryWait(entry.id);
    if (!shouldAutoCallAtEwt(wait.ewtMinutes, entry.appointment_at, Date.now())) continue;

    const seatReservedByAnotherEntry = (seatId: string) => reservations.some((reservation) => {
      if (reservation.customer_service_seat_id !== seatId || reservation.queue_entry_id === entry.id) return false;
      return reservation.status === "in_service"
        || reservation.service_stage === "called"
        || (reservation.customer_seat_reserved_until !== null
          && Date.parse(reservation.customer_seat_reserved_until) > Date.now());
    });
    const eligibleSeats = seats.filter((seat) =>
      seat.manual_status !== "unavailable"
      && seat.manual_status !== "reserved"
      && serviceSeatMatches(category, seat.category ?? "", seat.label)
      && !seatReservedByAnotherEntry(seat.id)
    );
    const seatStation = itemStation?.default_customer_service_seat_id ? itemStation : staffStation;
    if (seatStation && unavailableStationIds.has(seatStation.id)) continue;
    const fixedSeatId = seatStation?.default_customer_service_seat_id ?? null;
    const selectedSeat = chooseEligibleServiceSeat(
      eligibleSeats,
      nextItem.customer_service_seat_id,
      fixedSeatId,
    );
    if (!selectedSeat) continue;

    const { data: calledItem, error: callError } = await supabase
      .from("queue_entry_services")
      .update({
        service_stage: "called",
        customer_service_seat_id: selectedSeat.id,
      })
      .eq("id", nextItem.id)
      .eq("status", "pending")
      .eq("service_stage", "waiting")
      .select("id")
      .maybeSingle();
    if (callError) throw new Error(`Unable to call queue service ${nextItem.id}: ${callError.message}`);
    if (!calledItem) continue;

    reservations.push({
      queue_entry_id: entry.id,
      status: "pending",
      service_stage: "called",
      customer_service_seat_id: selectedSeat.id,
      customer_seat_reserved_until: null,
    });
    await writeAuditLog({
      actorId: null,
      action: "queue.customer_called",
      entityType: "queue_entry_service",
      entityId: nextItem.id,
      summary: "Automatically called a customer when their estimated wait reached zero.",
      metadata: {
        source: "ewt_auto_call",
        ticketNumber: entry.ticket_number,
        serviceSeatId: selectedSeat.id,
      },
    });
    await enqueueQueueSmsOnce({
      entryId: entry.id,
      phone: entry.contact_number,
      customerName: entry.customer_name,
      milestone: "your_turn",
      eventKey: `ewt-auto-call:${nextItem.id}`,
      dispatchImmediately: false,
      extra: `Please proceed to ${selectedSeat.label}.`,
    });
  }
}

export async function processQueueNotifications(priorityMessageId?: string) {
  if (priorityMessageId) requestedPriorityMessageIds.add(priorityMessageId);
  if (processing) return;
  processing = true;
  try {
    const deliverPriorityMessages = async () => {
      while (requestedPriorityMessageIds.size > 0) {
        const priorityIds = [...requestedPriorityMessageIds];
        await deliverPendingMessages(priorityIds);
        priorityIds.forEach((id) => requestedPriorityMessageIds.delete(id));
      }
    };
    await deliverPriorityMessages();
    await deliverPendingMessages();
    await deliverPriorityMessages();
    await enqueueNearTurnMessages();
    await deliverPriorityMessages();
    await autoCallEligibleCustomers();
    await deliverPriorityMessages();
    await deliverPendingMessages();
    await deliverPriorityMessages();
  } finally {
    processing = false;
  }
}
