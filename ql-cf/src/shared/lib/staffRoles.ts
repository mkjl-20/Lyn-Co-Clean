export type StaffJobRole = "hairstylist" | "nail_technician" | "pedicurist" | "receptionist";

const STAFF_ROLE_LABELS: Record<StaffJobRole, string> = {
  hairstylist: "Hairstylist",
  nail_technician: "Nail Technician",
  pedicurist: "Pedicurist",
  receptionist: "Receptionist",
};

function normalizeRole(role: string): StaffJobRole | null {
  if (role === "manicurist") return "nail_technician";
  return role in STAFF_ROLE_LABELS ? role as StaffJobRole : null;
}

export function parseStaffRoles(value: string | null | undefined): StaffJobRole[] {
  if (!value) return [];
  return [...new Set(value.split(/[|,]/).map((role) => normalizeRole(role.trim())).filter(
    (role): role is StaffJobRole => role !== null,
  ))];
}

export function hasStaffRole(value: string | null | undefined, role: StaffJobRole): boolean {
  return parseStaffRoles(value).includes(role);
}

export function formatStaffRoles(value: string | null | undefined): string {
  const labels = parseStaffRoles(value).map((role) => STAFF_ROLE_LABELS[role]);
  return labels.length > 0 ? labels.join(" · ") : "Staff";
}
