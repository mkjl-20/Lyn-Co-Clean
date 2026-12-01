export type StaffJobRole = "hairstylist" | "nail_technician" | "pedicurist" | "receptionist";

const STAFF_ROLES = new Set<StaffJobRole>([
  "hairstylist",
  "nail_technician",
  "pedicurist",
  "receptionist",
]);

function normalizeRole(role: string): StaffJobRole | null {
  const normalized = role === "manicurist" ? "nail_technician" : role;
  return STAFF_ROLES.has(normalized as StaffJobRole) ? normalized as StaffJobRole : null;
}

export function parseStaffRoles(value: unknown): StaffJobRole[] | null {
  const candidates = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[|,]/)
      : [];
  const roles = [...new Set(candidates
    .filter((role): role is string => typeof role === "string")
    .map((role) => normalizeRole(role.trim()))
    .filter((role): role is StaffJobRole => role !== null))];
  if (roles.length === 0 || roles.length > 2) return null;
  return roles;
}

export function hasStaffRole(value: string | null | undefined, role: StaffJobRole): boolean {
  return parseStaffRoles(value)?.includes(role) ?? false;
}

export function getStaffServiceLane(value: string | null | undefined): "hair" | "nails" | "other" | null {
  const lanes = getStaffServiceLanes(value);
  if (lanes.includes("hair")) return "hair";
  if (lanes.includes("nails")) return "nails";
  return hasStaffRole(value, "receptionist") ? "other" : null;
}

export function getStaffServiceLanes(value: string | null | undefined): Array<"hair" | "nails"> {
  const roles = parseStaffRoles(value);
  if (!roles) return [];
  const lanes: Array<"hair" | "nails"> = [];
  if (roles.includes("hairstylist")) lanes.push("hair");
  if (roles.includes("nail_technician") || roles.includes("pedicurist")) lanes.push("nails");
  return lanes;
}

export function staffHasServiceLane(value: string | null | undefined, lane: string): boolean {
  if (lane === "other") {
    const roles = parseStaffRoles(value);
    return roles?.length === 1 && roles[0] === "receptionist";
  }
  return (lane === "hair" || lane === "nails") && getStaffServiceLanes(value).includes(lane);
}
