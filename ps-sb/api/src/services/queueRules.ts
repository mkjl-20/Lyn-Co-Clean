import { getStaffServiceLanes, hasStaffRole, parseStaffRoles } from "./staffRoles.js";

export type PriorityType = "regular" | "senior" | "pwd" | "vip";
export type ArrivalType = "walk_in" | "appointment";

export function blocksLiveStation(
  reservation: { status: string; service_stage: string | null; station_reserved_until: string | null },
  now: number,
): boolean {
  return reservation.status === "in_service" || reservation.service_stage === "in_service"
    || reservation.service_stage === "called"
    || (reservation.station_reserved_until !== null && Date.parse(reservation.station_reserved_until) > now);
}

export function serviceLane(category: string | null | undefined) {
  const normalized = (category ?? "").trim().toLowerCase();
  if (/hair|rebond|hairstyl|stylist|make[\s_-]?up|brows?|eyebrows?|lash/.test(normalized)) return "hair";
  if (/nail|mani|pedi|foot/.test(normalized)) return "nails";
  return "other";
}

export function serviceSeatMatches(serviceCategory: string, seatCategory: string, seatLabel: string) {
  const serviceLaneName = serviceLane(serviceCategory);
  const normalizedCategory = seatCategory.trim().toLowerCase();
  const normalizedLabel = seatLabel.trim().toLowerCase();
  const normalizedService = serviceCategory.trim().toLowerCase();
  return normalizedService === normalizedCategory
    || normalizedService === normalizedLabel
    || (serviceLaneName !== "other" && serviceLaneName === serviceLane(seatCategory))
    || (serviceLaneName !== "other" && serviceLaneName === serviceLane(seatLabel));
}

export function canShareHairSeatWithNailService(
  serviceCategory: string,
  seatCategory: string,
  seatLabel: string,
  hasSameVisitReservation: boolean,
) {
  return hasSameVisitReservation
    && serviceLane(serviceCategory) === "nails"
    && (serviceLane(seatCategory) === "hair" || serviceLane(seatLabel) === "hair");
}

export function chooseEligibleServiceSeat<T extends { id: string }>(
  eligibleSeats: readonly T[],
  preferredSeatId: string | null,
  fixedSeatId: string | null,
) {
  if (fixedSeatId) return eligibleSeats.find((seat) => seat.id === fixedSeatId) ?? null;
  return eligibleSeats.find((seat) => seat.id === preferredSeatId) ?? eligibleSeats[0] ?? null;
}

export function staffCanPerformCategory(staffRoleLane: string | null, category: string | null | undefined) {
  const lane = serviceLane(category);
  if (staffRoleLane === "hair" || staffRoleLane === "nails" || staffRoleLane === "other") {
    return staffRoleLane === lane;
  }
  const roles = parseStaffRoles(staffRoleLane);
  if (!roles) return false;
  if (lane === "other") return hasStaffRole(staffRoleLane, "receptionist") && getStaffServiceLanes(staffRoleLane).length === 0;
  return getStaffServiceLanes(staffRoleLane).includes(lane);
}

export function isEligibleServiceAssignee(
  accountRole: string | null | undefined,
  staffRole: string | null | undefined,
) {
  return accountRole === "staff"
    || (accountRole === "admin" && hasStaffRole(staffRole, "hairstylist"));
}

export function staffMatchesServicePreference(preferredStaffId: string | null, staffId: string | null) {
  return preferredStaffId === null || preferredStaffId === staffId;
}

const PRIORITY_RANK: Record<PriorityType, number> = {
  vip: 0,
  senior: 1,
  pwd: 1,
  regular: 2,
};

export function isLateAppointment(appointmentIso: string | null, graceMinutes = 15) {
  if (!appointmentIso) return false;
  const scheduled = new Date(appointmentIso).getTime();
  if (Number.isNaN(scheduled)) return false;
  return Date.now() - scheduled > graceMinutes * 60 * 1000;
}

export function shouldAutoCallAtEwt(
  ewtMinutes: number | null,
  appointmentIso: string | null,
  now = Date.now(),
) {
  if (ewtMinutes !== 0) return false;
  if (!appointmentIso) return true;
  const appointmentTime = Date.parse(appointmentIso);
  return Number.isFinite(appointmentTime) && appointmentTime <= now;
}

/**
 * Administrator-defined rules from Chapter 3:
 * appointments before walk-ins; late appointments lose appointment rank;
 * senior / PWD / VIP are served ahead of regular walk-ins.
 */
export function queueRank(input: {
  arrivalType: ArrivalType;
  priorityType: PriorityType;
  lateAppointment: boolean;
}) {
  const arrivalRank =
    input.arrivalType === "appointment" && !input.lateAppointment ? 0 : 1;
  return arrivalRank * 10 + PRIORITY_RANK[input.priorityType];
}

export function resolveJoinStatus(arrivalType: ArrivalType, lateAppointment: boolean) {
  // Queue status enum only supports waiting, in_service, completed, cancelled, no_show.
  // Appointment joins still enter as waiting so they can be ranked by priority without
  // violating the database schema.
  return "waiting";
}

export function resolveEffectiveArrival(
  arrivalType: ArrivalType,
  lateAppointment: boolean
): ArrivalType {
  if (arrivalType === "appointment" && lateAppointment) return "walk_in";
  return arrivalType;
}
