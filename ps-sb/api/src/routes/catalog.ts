import { Router } from "express";
import { fromDatabasePromotionDiscountType } from "../lib/promotionDiscount.js";
import { getSupabaseAdmin } from "../lib/supabase.js";
import { PromotionCodeError, resolvePromotionCodeQuote } from "../services/promotionCodes.js";
import { getTopPickedServiceIds } from "../services/servicePopularity.js";
import { getSalonSettings } from "../services/systemSettings.js";
import { getStaffServiceLane, getStaffServiceLanes, parseStaffRoles } from "../services/staffRoles.js";

export const catalogRouter = Router();

catalogRouter.get("/theme", async (_req, res) => {
  try {
    const settings = await getSalonSettings();
    res.json({
      success: true,
      themeColor: settings.themeColor,
      queueUrl: settings.queueUrl,
      logoDataUrl: settings.logoDataUrl,
      bannerDataUrl: settings.bannerDataUrl,
    });
  } catch (error) {
    console.error("Public theme load failed:", error);
    res.status(500).json({ success: false, message: "Unable to load the salon theme." });
  }
});

catalogRouter.get("/hours", async (_req, res) => {
  try {
    const { openingTime, closingTime } = await getSalonSettings();
    res.json({ success: true, openingTime, closingTime });
  } catch (error) {
    console.error("Public salon hours load failed:", error);
    res.status(500).json({ success: false, message: "Unable to load salon business hours." });
  }
});

catalogRouter.get("/salon-info", async (_req, res) => {
  try {
    const { salonName, contactNumber, address } = await getSalonSettings();
    res.json({
      success: true,
      salon: { salonName, contactNumber, address },
    });
  } catch (error) {
    console.error("Public salon information load failed:", error);
    res.status(500).json({ success: false, message: "Unable to load salon contact information." });
  }
});

function removeDuplicateServices<T extends { name: string; category: string | null }>(services: T[]): T[] {
  const seen = new Set<string>();
  return services.filter((service) => {
    const key = `${service.name.trim().toLocaleLowerCase()}::${(service.category ?? "Other").trim().toLocaleLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

catalogRouter.get("/services", async (req, res) => {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("services")
    .select(
      "id, category, name, description, image_data_url, process_steps, price, price_type, duration_minutes, is_visible, is_available, display_order"
    )
    .eq("is_visible", true)
    .eq("is_available", true)
    .order("display_order", { ascending: true })
    .order("name", { ascending: true });

  if (error) {
    res.status(500).json({ success: false, message: error.message });
    return;
  }

  const services = removeDuplicateServices(data ?? []);
  if (req.query.includePopularity !== "true") {
    res.json({ success: true, services });
    return;
  }

  const picks: { serviceId: string | null; queueEntryId: string | null }[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data: pickRows, error: picksError } = await supabase
      .from("queue_entry_services")
      .select("id, service_id, queue_entry_id")
      .in("status", ["pending", "in_service", "completed"])
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (picksError) {
      res.status(500).json({ success: false, message: picksError.message });
      return;
    }

    picks.push(...(pickRows ?? []).map((row) => ({
      serviceId: row.service_id,
      queueEntryId: row.queue_entry_id,
    })));
    if ((pickRows ?? []).length < pageSize) break;
  }

  res.json({
    success: true,
    services,
    popularServiceIds: getTopPickedServiceIds(picks, services.map((service) => service.id)),
  });
});

catalogRouter.get("/service-seats", async (_req, res) => {
  try {
    const supabase = getSupabaseAdmin();
    const [seatsResult, reservationsResult] = await Promise.all([
      supabase
        .from("customer_service_seats")
        .select("id, label, category, is_active, manual_status")
        .order("label"),
      supabase
        .from("queue_entry_services")
        .select("customer_service_seat_id, status, service_stage, customer_seat_reserved_until")
        .in("status", ["pending", "in_service"])
        .not("customer_service_seat_id", "is", null),
    ]);

    if (seatsResult.error) throw seatsResult.error;
    if (reservationsResult.error) throw reservationsResult.error;

    const now = Date.now();
    const statuses = new Map<string, "reserved" | "busy">();
    for (const reservation of reservationsResult.data ?? []) {
      const seatId = reservation.customer_service_seat_id;
      if (!seatId) continue;
      const busy = reservation.status === "in_service" || reservation.service_stage === "in_service";
      const called = reservation.service_stage === "called";
      const reserved = reservation.customer_seat_reserved_until !== null
        && new Date(reservation.customer_seat_reserved_until).getTime() > now;
      if (!busy && !called && !reserved) continue;
      if (busy || statuses.get(seatId) !== "busy") statuses.set(seatId, busy ? "busy" : "reserved");
    }

    res.json({
      success: true,
      seats: (seatsResult.data ?? []).map((seat) => ({
        id: seat.id,
        label: seat.label,
        category: seat.category ?? "",
        isActive: seat.is_active,
        manualStatus: seat.manual_status ?? null,
        status: statuses.get(seat.id)
          ?? (!seat.is_active || seat.manual_status === "unavailable"
            ? "unavailable"
            : seat.manual_status === "reserved" ? "reserved" : "available"),
      })),
    });
  } catch (error) {
    console.error("Public salon seat availability load failed:", error);
    res.status(500).json({ success: false, message: "Unable to load salon seat availability." });
  }
});

catalogRouter.get("/packages", async (_req, res) => {
  const { data, error } = await getSupabaseAdmin()
    .from("service_packages")
    .select("id, title, description, package_type, price, sessions_count, image_data_url, service_package_items ( service_id, quantity, services ( id, name, category, price, duration_minutes, is_visible, is_available ) )")
    .eq("is_active", true)
    .eq("package_type", "service_bundle")
    .order("created_at", { ascending: false });

  if (error) {
    res.status(500).json({ success: false, message: error.message });
    return;
  }

  const packageRows = (data ?? []).map((packageItem) => ({
    ...packageItem,
    service_package_items: Array.isArray(packageItem.service_package_items)
      ? packageItem.service_package_items.map((item) => ({
        ...item,
        services: Array.isArray(item.services) ? item.services[0] ?? null : item.services ?? null,
      }))
      : [],
  }));
  const packages = packageRows.filter((packageItem) =>
    packageItem.service_package_items.length > 0
    && packageItem.service_package_items.every((item) => item.quantity === 1)
    && packageItem.service_package_items.every((item) => {
      const service = item.services;
      return service?.is_visible && service.is_available;
    })
  );
  res.json({ success: true, packages });
});

catalogRouter.get("/promotions", async (_req, res) => {
  const now = new Date().toISOString();
  const { data, error } = await getSupabaseAdmin()
    .from("promotions")
    .select("id, title:name, description, promo_code, discount_type, discount_value, starts_at:start_date, ends_at:end_date, image_data_url, eligible_service_ids, minimum_spend, maximum_discount, usage_limit, redemption_count, one_per_customer, exclude_packages")
    .eq("is_active", true)
    .eq("is_deleted", false)
    .lte("start_date", now)
    .gte("end_date", now)
    .order("start_date", { ascending: false });

  if (error) {
    res.status(500).json({ success: false, message: error.message });
    return;
  }

  res.json({
    success: true,
    promotions: (data ?? [])
      .filter((promotion) => promotion.usage_limit === null || promotion.redemption_count < promotion.usage_limit)
      .map((promotion) => ({
      ...promotion,
    eligible_service_ids: Array.isArray(promotion.eligible_service_ids) ? promotion.eligible_service_ids : [],
      discount_type: fromDatabasePromotionDiscountType(promotion.discount_type),
      })),
  });
});

catalogRouter.post("/promotions/validate", async (req, res) => {
  const serviceIds = req.body?.serviceIds;
  if (!Array.isArray(serviceIds) || serviceIds.some((id: unknown) => typeof id !== "string")) {
    res.status(400).json({ success: false, message: "Select valid services before applying a promo code." });
    return;
  }
  const packageId = typeof req.body?.packageId === "string" && req.body.packageId.trim()
    ? req.body.packageId.trim()
    : null;
  const contactNumber = typeof req.body?.contactNumber === "string" ? req.body.contactNumber : null;

  try {
    const quote = await resolvePromotionCodeQuote(getSupabaseAdmin(), {
      promoCode: req.body?.promoCode,
      serviceIds,
      packageId,
      contactNumber,
    });
    res.json({ success: true, quote });
  } catch (error) {
    if (error instanceof PromotionCodeError) {
      res.status(error.status).json({ success: false, message: error.message });
      return;
    }
    console.error("Promo code validation failed:", error);
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Unable to validate this promo code.",
    });
  }
});

// Human-readable labels for the fixed staff_role enum values.
// No catalog table — this list is the single source of truth for display labels.
const STAFF_ROLE_LABELS: Record<string, string> = {
  hairstylist: "Hairstylist",
  nail_technician: "Nail Technician",
  manicurist: "Nail Technician",
  pedicurist: "Pedicurist",
  receptionist: "Receptionist",
};

catalogRouter.get("/staff", async (_req, res) => {
  const { data, error } = await getSupabaseAdmin()
    .from("profiles")
    .select("id, full_name, account_role, staff_role, is_active")
    .in("account_role", ["staff", "admin"])
    .eq("is_active", true)
    .order("full_name", { ascending: true });

  if (error) {
    res.status(500).json({ success: false, message: error.message });
    return;
  }

  const staff = (data ?? [])
    .map((profile) => {
      const roles = parseStaffRoles(profile.staff_role) ?? [];
      const serviceLanes = getStaffServiceLanes(profile.staff_role);
      return {
        ...profile,
        roles,
        service_lanes: serviceLanes,
        staff_role_label: profile.account_role === "admin"
          ? "Manager / Hairstylist"
          : roles.map((role) => STAFF_ROLE_LABELS[role]).join(" · ") || profile.staff_role,
        service_lane: getStaffServiceLane(profile.staff_role) ?? "other",
      };
    })
    .filter((profile) => profile.service_lanes.length > 0
      && (profile.account_role === "staff"
        || (profile.account_role === "admin" && profile.service_lanes.includes("hair"))));

  res.json({ success: true, staff });
});