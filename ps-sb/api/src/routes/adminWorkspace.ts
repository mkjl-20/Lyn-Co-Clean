import { Router, type Request, type Response } from "express";
import { fromDatabasePromotionDiscountType, toDatabasePromotionDiscountType } from "../lib/promotionDiscount.js";
import { createSupabaseAuthClient, getSupabaseAdmin } from "../lib/supabase.js";
import { normalizePromotionCode } from "../services/promotionCodes.js";
import { hasStaffRole } from "../services/staffRoles.js";
import { normalizePhilippineSmsPhone } from "../services/marketingSms.js";
import { getSalonSettings, validateSalonSettings } from "../services/systemSettings.js";
import { buildAdminReport, isAdminReportType } from "../services/adminReports.js";
import { buildSurveyAuditSummary } from "../services/surveyAuditSummary.js";
import { getMatchedQueueWaitOutcomes } from "../services/forecastAnalytics.js";
import { serviceSeatMatches } from "../services/queueRules.js";
import { enqueueQueueSmsOnce } from "../services/queueNotifications.js";
import { getAuthenticatedUser } from "./auth.js";
import {
  getScheduledAdminBackupPath,
  getScheduledBackupStatus,
  listScheduledAdminBackups,
} from "../services/adminBackup.js";

export const adminWorkspaceRouter = Router();

const PAYMENT_METHODS = ["cash", "card", "ewallet", "other"] as const;
const BACKUP_FORMAT = "lynq-admin-backup-v1";

interface TransactionAdjustmentRecord {
  adjustment_type: string;
  amount: number | string;
  status: string;
}

interface ServiceProcessStepRecord {
  title: string;
  description: string;
  image_data_url: string | null;
}

function isValidServiceImage(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= 700_000
    && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value);
}

function parseServiceProcessSteps(value: unknown): ServiceProcessStepRecord[] | null {
  if (!Array.isArray(value) || value.length > 8) return null;
  const steps: ServiceProcessStepRecord[] = [];
  for (const step of value) {
    if (typeof step !== "object" || step === null || Array.isArray(step)) return null;
    const record = step as Record<string, unknown>;
    if (typeof record.title !== "string" || typeof record.description !== "string") return null;
    const title = record.title.trim();
    const description = record.description.trim();
    const image = record.imageDataUrl ?? null;
    if (!title || title.length > 80 || !description || description.length > 300
      || (image !== null && !isValidServiceImage(image))) {
      return null;
    }
    steps.push({ title, description, image_data_url: image });
  }
  return steps;
}

async function requireAdmin(req: Request, res: Response) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ success: false, message: "You must be logged in." });
    return null;
  }

  const supabase = getSupabaseAdmin();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("account_role, is_active")
    .eq("id", user.id)
    .maybeSingle();
  if (error) throw error;
  if (!profile?.is_active || profile.account_role !== "admin") {
    res.status(403).json({ success: false, message: "Administrator access is required." });
    return null;
  }

  return { user, supabase };
}

async function requirePosAdjustmentRequester(req: Request, res: Response) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({ success: false, message: "You must be logged in." });
    return null;
  }

  const supabase = getSupabaseAdmin();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("account_role, staff_role, is_active")
    .eq("id", user.id)
    .maybeSingle();
  if (error) throw error;

  const isActiveAdmin = profile?.is_active && profile.account_role === "admin";
  const isActiveReceptionist = profile?.is_active
    && profile.account_role === "staff"
    && hasStaffRole(profile.staff_role, "receptionist");
  if (!isActiveAdmin && !isActiveReceptionist) {
    res.status(403).json({ success: false, message: "Only administrators or receptionists can request refunds or voids." });
    return null;
  }

  return { user, supabase, isAdmin: isActiveAdmin };
}

async function verifyAccountPassword(userId: string, email: string | null, password: string) {
  if (!email || !password) return false;
  const { data, error } = await createSupabaseAuthClient().auth.signInWithPassword({ email, password });
  return !error && data.user?.id === userId;
}

function stringField(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function isMissingAdjustmentRelation(error: { code?: string }) {
  return ["42P01", "PGRST200", "PGRST205"].includes(error.code ?? "");
}

function isAdjustmentMigrationPending(error: { code?: string }) {
  return isMissingAdjustmentRelation(error) || error.code === "42703";
}

function staffCanCoverStationCategory(staffRole: string | null, category: string) {
  const categoryKey = category.toLowerCase();
  if (/hair|stylist|barber|color|make[\s_-]?up|brows?|eyebrows?|lash/.test(categoryKey)) {
    return hasStaffRole(staffRole, "hairstylist");
  }
  if (/nail|mani|pedi|foot/.test(categoryKey)) {
    return hasStaffRole(staffRole, "nail_technician");
  }
  return true;
}

async function validateStationServiceSeat(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  seatId: string,
  category: string,
  stationId?: string,
) {
  const { data: seat, error: seatError } = await supabase
    .from("customer_service_seats")
    .select("id, label, category, is_active, manual_status")
    .eq("id", seatId)
    .maybeSingle();
  if (seatError) throw seatError;
  if (!seat || !seat.is_active || seat.manual_status === "unavailable" || seat.manual_status === "reserved") {
    return "Choose an active, available service seat.";
  }
  if (!serviceSeatMatches(category, seat.category ?? "", seat.label)) {
    return "Choose a service seat that matches the station category.";
  }

  let assignedSeatQuery = supabase
    .from("stations")
    .select("id, is_active")
    .eq("default_customer_service_seat_id", seatId);
  if (stationId) assignedSeatQuery = assignedSeatQuery.neq("id", stationId);
  const { data: assignedStation, error: assignmentError } = await assignedSeatQuery.limit(1).maybeSingle();
  if (assignmentError) throw assignmentError;
  if (assignedStation?.is_active) return "This service seat is already assigned to another active station.";
  if (assignedStation) {
    const { error: releaseError } = await supabase
      .from("stations")
      .update({ default_customer_service_seat_id: null })
      .eq("id", assignedStation.id)
      .eq("is_active", false);
    if (releaseError) throw releaseError;
  }
  return null;
}

function parsePromotionInput(body: Record<string, unknown>) {
  const title = stringField(body.title, 100);
  const description = stringField(body.description, 500);
  const promoCode = normalizePromotionCode(body.promoCode);
  const discountType = body.discountType;
  const discountValue = Number(body.discountValue);
  const startsAt = typeof body.startsAt === "string" ? new Date(body.startsAt) : null;
  const endsAt = typeof body.endsAt === "string" ? new Date(body.endsAt) : null;
  const eligibleServiceIds = Array.isArray(body.eligibleServiceIds)
    ? body.eligibleServiceIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];
  const minimumSpend = body.minimumSpend === null || body.minimumSpend === "" ? null : Number(body.minimumSpend);
  const maximumDiscount = body.maximumDiscount === null || body.maximumDiscount === "" ? null : Number(body.maximumDiscount);
  const usageLimit = body.usageLimit === null || body.usageLimit === "" ? null : Number(body.usageLimit);
  const imageDataUrl = typeof body.imageDataUrl === "string" ? body.imageDataUrl : null;

  if (!title || !/^[A-Z0-9][A-Z0-9_-]{1,39}$/.test(promoCode)
    || !["percent", "fixed"].includes(String(discountType))
    || !Number.isFinite(discountValue) || discountValue <= 0
    || (discountType === "percent" && discountValue > 100)
    || !startsAt || Number.isNaN(startsAt.getTime())
    || !endsAt || Number.isNaN(endsAt.getTime()) || endsAt < startsAt
    || (minimumSpend !== null && (!Number.isFinite(minimumSpend) || minimumSpend < 0))
    || (maximumDiscount !== null && (!Number.isFinite(maximumDiscount) || maximumDiscount <= 0))
    || (usageLimit !== null && (!Number.isInteger(usageLimit) || usageLimit < 1))
    || (Array.isArray(body.eligibleServiceIds) && eligibleServiceIds.length !== body.eligibleServiceIds.length)
    || (imageDataUrl !== null && !imageDataUrl.startsWith("data:image/"))) {
    return { error: "Enter a valid offer name, unique promo code, discount, and date range." } as const;
  }

  return {
    value: {
      name: title,
      description: description || null,
      promo_code: promoCode,
      discount_type: toDatabasePromotionDiscountType(discountType as "percent" | "fixed"),
      discount_value: discountValue,
      start_date: startsAt.toISOString(),
      end_date: endsAt.toISOString(),
      image_data_url: imageDataUrl,
      eligible_service_ids: eligibleServiceIds,
      minimum_spend: minimumSpend,
      maximum_discount: maximumDiscount,
      usage_limit: usageLimit,
      one_per_customer: body.onePerCustomer === true,
      exclude_packages: body.excludePackages === true,
    },
  } as const;
}

function isDuplicatePromotionCodeError(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error
    && (error as { code?: unknown }).code === "23505";
}

async function writeAuditLog(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  summary: string,
  metadata: Record<string, unknown> = {},
) {
  const { error } = await supabase.from("audit_logs").insert({
    actor_id: actorId,
    action,
    entity_type: entityType,
    entity_id: entityId,
    metadata: { ...metadata, summary },
  });
  if (error) throw error;
}

adminWorkspaceRouter.get("/settings", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    res.json({ success: true, settings: await getSalonSettings() });
  } catch (error) {
    console.error("Salon settings load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load salon settings." });
  }
});

adminWorkspaceRouter.put("/settings", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const settings = validateSalonSettings(req.body?.settings);
    if (!settings) {
      res.status(400).json({ success: false, message: "Enter valid salon details, queue address, theme, and business hours." });
      return;
    }
    const { error } = await access.supabase
      .from("system_settings")
      .upsert({ key: "salon_settings", value: settings, updated_at: new Date().toISOString() }, { onConflict: "key" });
    if (error) throw error;
    await writeAuditLog(
      access.supabase,
      access.user.id,
      "salon.settings_updated",
      "salon_settings",
      null,
      "Updated salon settings and branding.",
      { themeColor: settings.themeColor, queueUrlUpdated: Boolean(settings.queueUrl) },
    );
    res.json({ success: true, settings });
  } catch (error) {
    console.error("Salon settings save failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to save salon settings." });
  }
});

adminWorkspaceRouter.get("/services", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { data, error } = await access.supabase
      .from("services")
      .select("id, category, name, description, image_data_url, process_steps, price, price_type, duration_minutes, is_visible, is_available, display_order")
      .order("display_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) throw error;
    res.json({ success: true, services: data ?? [] });
  } catch (error) {
    console.error("Admin services load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load services." });
  }
});

adminWorkspaceRouter.post("/services", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const body = req.body ?? {};
    const name = stringField(body.name, 120);
    const category = typeof body.category === "string" ? stringField(body.category, 80) || null : null;
    const description = body.description === null || body.description === undefined
      ? null
      : typeof body.description === "string" && body.description.length <= 500
        ? stringField(body.description, 500) || null
        : undefined;
    const imageDataUrl = body.imageDataUrl === null || body.imageDataUrl === undefined ? null : body.imageDataUrl;
    const processSteps = parseServiceProcessSteps(body.processSteps ?? []);
    const price = Number(body.price);
    const durationMinutes = Number(body.durationMinutes);
    const priceType = body.priceType ?? "fixed";
    if (!name || !Number.isFinite(price) || price < 0
      || !Number.isInteger(durationMinutes) || durationMinutes < 1
      || !["fixed", "starting"].includes(String(priceType))
      || (body.category !== undefined && body.category !== null && typeof body.category !== "string")
      || description === undefined
      || (imageDataUrl !== null && !isValidServiceImage(imageDataUrl))
      || processSteps === null) {
      res.status(400).json({ success: false, message: "Enter a service name, category, non-negative price, and duration of at least one minute." });
      return;
    }

    const { data, error } = await access.supabase
      .from("services")
      .insert({
        name,
        category,
        description,
        image_data_url: imageDataUrl,
        process_steps: processSteps,
        price,
        price_type: priceType,
        duration_minutes: durationMinutes,
        is_visible: true,
        is_available: true,
      })
      .select("id, category, name, description, image_data_url, process_steps, price, price_type, duration_minutes, is_visible, is_available, display_order")
      .single();
    if (error) throw error;
    await writeAuditLog(access.supabase, access.user.id, "service.created", "service", data.id, `Created service ${data.name}.`, { category: data.category });
    res.status(201).json({ success: true, service: data });
  } catch (error) {
    console.error("Admin service create failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to create the service." });
  }
});

adminWorkspaceRouter.patch("/services/:serviceId", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const body = req.body ?? {};
    const update: Record<string, unknown> = {};

    if (Object.hasOwn(body, "name")) {
      const name = stringField(body.name, 120);
      if (!name) {
        res.status(400).json({ success: false, message: "Service name cannot be empty." });
        return;
      }
      update.name = name;
    }
    if (Object.hasOwn(body, "category")) {
      if (body.category !== null && typeof body.category !== "string") {
        res.status(400).json({ success: false, message: "Service category must be text." });
        return;
      }
      update.category = typeof body.category === "string" ? stringField(body.category, 80) || null : null;
    }
    if (Object.hasOwn(body, "description")) {
      if (body.description !== null && (typeof body.description !== "string" || body.description.length > 500)) {
        res.status(400).json({ success: false, message: "Service description must be 500 characters or fewer." });
        return;
      }
      update.description = typeof body.description === "string" ? stringField(body.description, 500) || null : null;
    }
    if (Object.hasOwn(body, "imageDataUrl")) {
      if (body.imageDataUrl !== null && !isValidServiceImage(body.imageDataUrl)) {
        res.status(400).json({ success: false, message: "Choose a valid JPG, PNG, or WebP service image smaller than 700 KB." });
        return;
      }
      update.image_data_url = body.imageDataUrl;
    }
    if (Object.hasOwn(body, "processSteps")) {
      const processSteps = parseServiceProcessSteps(body.processSteps);
      if (processSteps === null) {
        res.status(400).json({ success: false, message: "Add up to eight valid process steps with a title and description." });
        return;
      }
      update.process_steps = processSteps;
    }
    if (Object.hasOwn(body, "price")) {
      const price = Number(body.price);
      if (!Number.isFinite(price) || price < 0) {
        res.status(400).json({ success: false, message: "Service price must be a non-negative number." });
        return;
      }
      update.price = price;
    }
    if (Object.hasOwn(body, "durationMinutes")) {
      const durationMinutes = body.durationMinutes === null ? null : Number(body.durationMinutes);
      if (durationMinutes !== null && (!Number.isInteger(durationMinutes) || durationMinutes < 1)) {
        res.status(400).json({ success: false, message: "Service duration must be at least one minute or unset." });
        return;
      }
      update.duration_minutes = durationMinutes;
    }
    if (Object.hasOwn(body, "priceType")) {
      if (!["fixed", "starting"].includes(String(body.priceType))) {
        res.status(400).json({ success: false, message: "Choose a valid service price type." });
        return;
      }
      update.price_type = body.priceType;
    }
    if (Object.hasOwn(body, "isVisible")) {
      if (typeof body.isVisible !== "boolean") {
        res.status(400).json({ success: false, message: "Customer visibility must be true or false." });
        return;
      }
      update.is_visible = body.isVisible;
    }
    if (Object.hasOwn(body, "isAvailable")) {
      if (typeof body.isAvailable !== "boolean") {
        res.status(400).json({ success: false, message: "Service availability must be true or false." });
        return;
      }
      update.is_available = body.isAvailable;
    }
    if (Object.keys(update).length === 0) {
      res.status(400).json({ success: false, message: "Provide at least one service field to update." });
      return;
    }

    const { data: before, error: beforeError } = await access.supabase
      .from("services")
      .select("id, category, name, description, image_data_url, process_steps, price, price_type, duration_minutes, is_visible, is_available, display_order")
      .eq("id", req.params.serviceId)
      .maybeSingle();
    if (beforeError) throw beforeError;
    if (!before) {
      res.status(404).json({ success: false, message: "Service not found." });
      return;
    }

    const { data, error } = await access.supabase
      .from("services")
      .update(update)
      .eq("id", req.params.serviceId)
      .select("id, category, name, description, image_data_url, process_steps, price, price_type, duration_minutes, is_visible, is_available, display_order")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      res.status(404).json({ success: false, message: "Service not found." });
      return;
    }
    await writeAuditLog(access.supabase, access.user.id, "service.updated", "service", data.id, `Updated service ${data.name}.`, {
      fields: Object.keys(update),
      before,
      after: data,
    });
    res.json({ success: true, service: data });
  } catch (error) {
    console.error("Admin service update failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to update the service." });
  }
});

adminWorkspaceRouter.get("/packages", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { data, error } = await access.supabase
      .from("service_packages")
      .select("id, title, description, package_type, price, sessions_count, is_active, image_data_url, service_package_items ( service_id, quantity, services ( id, name ) )")
      .eq("package_type", "service_bundle")
      .order("created_at", { ascending: false });
    if (error) throw error;
    const packages = (data ?? []).map((packageItem) => ({
      ...packageItem,
      service_package_items: Array.isArray(packageItem.service_package_items)
        ? packageItem.service_package_items.map((item) => ({
          ...item,
          services: Array.isArray(item.services) ? item.services[0] ?? null : item.services ?? null,
        }))
        : [],
    }));
    res.json({ success: true, packages });
  } catch (error) {
    console.error("Admin packages load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load service packages." });
  }
});

adminWorkspaceRouter.post("/packages", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const body = req.body ?? {};
    const title = stringField(body.title, 100);
    const description = typeof body.description === "string" ? stringField(body.description, 500) || null : null;
    const price = Number(body.price);
    const serviceIds = Array.isArray(body.serviceIds)
      ? body.serviceIds.filter((id: unknown): id is string => typeof id === "string" && id.trim().length > 0).map((id: string) => id.trim())
      : [];
    const imageDataUrl = body.imageDataUrl === null || body.imageDataUrl === undefined ? null : body.imageDataUrl;
    if (!title || !Number.isFinite(price) || price <= 0 || serviceIds.length === 0
      || !Array.isArray(body.serviceIds) || serviceIds.length !== body.serviceIds.length
      || new Set(serviceIds).size !== serviceIds.length
      || (imageDataUrl !== null && (typeof imageDataUrl !== "string" || !imageDataUrl.startsWith("data:image/") || imageDataUrl.length > 700_000))
      || (body.description !== undefined && body.description !== null && typeof body.description !== "string")) {
      res.status(400).json({ success: false, message: "Enter a package name and price, select at least one service, and provide a valid optional image." });
      return;
    }

    const { data: eligibleServices, error: serviceError } = await access.supabase
      .from("services")
      .select("id")
      .in("id", serviceIds)
      .eq("is_visible", true)
      .eq("is_available", true);
    if (serviceError) throw serviceError;
    if ((eligibleServices ?? []).length !== serviceIds.length) {
      res.status(400).json({ success: false, message: "Packages can include only visible, available services." });
      return;
    }

    const { data: createdPackage, error: packageError } = await access.supabase
      .from("service_packages")
      .insert({
        title,
        description,
        package_type: "service_bundle",
        price,
        sessions_count: 1,
        is_active: true,
        image_data_url: imageDataUrl,
      })
      .select("id")
      .single();
    if (packageError) throw packageError;

    const { error: itemsError } = await access.supabase
      .from("service_package_items")
      .insert(serviceIds.map((serviceId: string) => ({
        package_id: createdPackage.id,
        service_id: serviceId,
        quantity: 1,
      })));
    if (itemsError) {
      const { error: cleanupError } = await access.supabase
        .from("service_packages")
        .delete()
        .eq("id", createdPackage.id);
      if (cleanupError) {
        throw new Error(`Unable to save package services: ${itemsError.message}. Package cleanup also failed: ${cleanupError.message}`);
      }
      throw new Error(`Unable to save package services: ${itemsError.message}`);
    }

    const { data, error } = await access.supabase
      .from("service_packages")
      .select("id, title, description, package_type, price, sessions_count, is_active, image_data_url, service_package_items ( service_id, quantity, services ( id, name ) )")
      .eq("id", createdPackage.id)
      .single();
    if (error) throw error;
    const packageItem = {
      ...data,
      service_package_items: Array.isArray(data.service_package_items) ? data.service_package_items : [],
    };
    await writeAuditLog(access.supabase, access.user.id, "service_package.created", "service_package", data.id, `Created service package ${data.title}.`, { serviceIds, price });
    res.status(201).json({ success: true, package: packageItem });
  } catch (error) {
    console.error("Admin package create failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to create the service package." });
  }
});

adminWorkspaceRouter.patch("/packages/:packageId", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    if (typeof req.body?.isActive !== "boolean") {
      res.status(400).json({ success: false, message: "Package active status must be true or false." });
      return;
    }
    const { data, error } = await access.supabase
      .from("service_packages")
      .update({ is_active: req.body.isActive })
      .eq("id", req.params.packageId)
      .eq("package_type", "service_bundle")
      .select("id, title, is_active")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      res.status(404).json({ success: false, message: "Service package not found." });
      return;
    }
    await writeAuditLog(
      access.supabase,
      access.user.id,
      "service_package.status_updated",
      "service_package",
      data.id,
      `${data.is_active ? "Activated" : "Deactivated"} service package ${data.title}.`,
      { isActive: data.is_active },
    );
    res.json({ success: true, package: data });
  } catch (error) {
    console.error("Admin package status update failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to update the service package." });
  }
});

adminWorkspaceRouter.get("/stations", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { data: stations, error } = await access.supabase
      .from("stations")
      .select("id, label, category, home_staff_id, default_customer_service_seat_id, is_active, is_out_of_service, out_of_service_reason")
      .order("label", { ascending: true });
    if (error) throw error;

    const seatIds = [...new Set((stations ?? [])
      .map((station) => station.default_customer_service_seat_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0))];
    const staffIds = [...new Set((stations ?? [])
      .map((station) => station.home_staff_id)
      .filter((id): id is string => typeof id === "string" && id.length > 0))];
    const [{ data: staff, error: staffError }, { data: seats, error: seatsError }] = await Promise.all([
      staffIds.length
        ? access.supabase.from("profiles").select("id, full_name, username").in("id", staffIds)
        : Promise.resolve({ data: [], error: null }),
      seatIds.length
        ? access.supabase.from("customer_service_seats").select("id, label").in("id", seatIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (staffError) throw staffError;
    if (seatsError) throw seatsError;
    const staffNames = new Map((staff ?? []).map((member) => [member.id, member.full_name || member.username]));
    const seatLabels = new Map((seats ?? []).map((seat) => [seat.id, seat.label]));
    res.json({
      success: true,
      stations: (stations ?? []).map((station) => ({
        ...station,
        home_staff_name: station.home_staff_id ? staffNames.get(station.home_staff_id) ?? null : null,
        default_customer_service_seat_label: station.default_customer_service_seat_id
          ? seatLabels.get(station.default_customer_service_seat_id) ?? null
          : null,
      })),
    });
  } catch (error) {
    console.error("Admin stations load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load stations." });
  }
});

adminWorkspaceRouter.post("/customer-service-seats", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;

    const layoutId = typeof req.body?.layoutId === "string" ? req.body.layoutId : "";
    const match = /^(hair|nail|shampoo)-([1-9]\d*)$/.exec(layoutId);
    if (!match) {
      res.status(400).json({ success: false, message: "Choose an unconfigured service seat position." });
      return;
    }

    const seatNumber = Number(match[2]);
    const definition = match[1] === "hair"
      ? seatNumber <= 7 ? { label: `Hair chair ${seatNumber}`, category: "Hair" } : null
      : match[1] === "nail"
        ? seatNumber <= 3 ? { label: `Nail seat ${seatNumber}`, category: "Nails" } : null
        : seatNumber <= 2 ? { label: `Shampoo bed ${seatNumber}`, category: "Shampoo" } : null;
    if (!definition) {
      res.status(400).json({ success: false, message: "That service seat position does not exist on the salon map." });
      return;
    }

    const { data: existingSeat, error: existingSeatError } = await access.supabase
      .from("customer_service_seats")
      .select("id")
      .eq("label", definition.label)
      .maybeSingle();
    if (existingSeatError) throw existingSeatError;
    if (existingSeat) {
      res.status(409).json({ success: false, message: `${definition.label} is already configured.` });
      return;
    }

    const { data: seat, error } = await access.supabase
      .from("customer_service_seats")
      .insert({
        label: definition.label,
        category: definition.category,
        is_active: true,
        manual_status: "available",
      })
      .select("id, label, category, is_active, manual_status")
      .single();
    if (error) throw error;

    await writeAuditLog(
      access.supabase,
      access.user.id,
      "service_seat.created",
      "customer_service_seat",
      seat.id,
      `Configured service seat ${seat.label}.`,
      { category: seat.category, layoutId },
    );
    res.status(201).json({ success: true, seat });
  } catch (error) {
    console.error("Service seat configuration failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to configure service seat." });
  }
});

adminWorkspaceRouter.patch("/customer-service-seats/:seatId/availability", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;

    const status = req.body?.status;
    const reason = stringField(req.body?.reason, 500);
    if (status !== "available" && status !== "reserved" && status !== "unavailable") {
      res.status(400).json({ success: false, message: "Choose a valid service seat status." });
      return;
    }
    if (status === "unavailable" && reason.length < 3) {
      res.status(400).json({ success: false, message: "Provide a reason for marking the seat unavailable." });
      return;
    }

    const { data: currentSeat, error: seatError } = await access.supabase
      .from("customer_service_seats")
      .select("id, label")
      .eq("id", req.params.seatId)
      .maybeSingle();
    if (seatError) throw seatError;
    if (!currentSeat) {
      res.status(404).json({ success: false, message: "Service seat not found." });
      return;
    }

    const { data: reservations, error: reservationError } = await access.supabase
      .from("queue_entry_services")
      .select("status, service_stage, customer_seat_reserved_until, queue_entries!inner(status)")
      .eq("customer_service_seat_id", currentSeat.id)
      .in("status", ["pending", "in_service"])
      .in("queue_entries.status", ["waiting", "in_service"]);
    if (reservationError) throw reservationError;
    const now = Date.now();
    const hasActiveAssignment = (reservations ?? []).some((reservation) =>
      reservation.status === "in_service"
      || reservation.service_stage === "called"
      || reservation.service_stage === "in_service"
      || (reservation.customer_seat_reserved_until !== null
        && new Date(reservation.customer_seat_reserved_until).getTime() > now)
    );
    if (hasActiveAssignment) {
      res.status(409).json({ success: false, message: "Release the active queue assignment before changing this seat." });
      return;
    }

    const { data: seat, error } = await access.supabase
      .from("customer_service_seats")
      .update({ is_active: true, manual_status: status })
      .eq("id", currentSeat.id)
      .select("id, label, is_active, manual_status")
      .single();
    if (error) throw error;
    await writeAuditLog(
      access.supabase,
      access.user.id,
      "service_seat.availability_updated",
      "customer_service_seat",
      seat.id,
      `Set service seat ${seat.label} to ${status}.`,
      { reason: status === "unavailable" ? reason : null },
    );
    res.json({ success: true, seat });
  } catch (error) {
    console.error("Service seat availability update failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to update service seat status." });
  }
});

adminWorkspaceRouter.post("/stations", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const label = stringField(req.body?.label, 80);
    const category = stringField(req.body?.category, 80);
    const homeStaffId = typeof req.body?.homeStaffId === "string" && req.body.homeStaffId.trim()
      ? req.body.homeStaffId.trim()
      : null;
    const rawSeatId = req.body?.defaultCustomerServiceSeatId;
    const defaultSeatId = rawSeatId === undefined || rawSeatId === null || rawSeatId === ""
      ? null
      : typeof rawSeatId === "string" && rawSeatId.trim()
        ? rawSeatId.trim()
        : "";
    if (!label || !category) {
      res.status(400).json({ success: false, message: "Enter a station name and service category." });
      return;
    }
    if (defaultSeatId === "") {
      res.status(400).json({ success: false, message: "Choose a valid fixed service seat." });
      return;
    }
    if (defaultSeatId && !homeStaffId) {
      res.status(400).json({ success: false, message: "Assign a staff member before choosing a fixed service seat." });
      return;
    }
    if (homeStaffId && !defaultSeatId) {
      res.status(400).json({ success: false, message: "Choose a fixed service seat for the assigned staff member." });
      return;
    }
    if (defaultSeatId) {
      const seatValidationError = await validateStationServiceSeat(access.supabase, defaultSeatId, category);
      if (seatValidationError) {
        res.status(400).json({ success: false, message: seatValidationError });
        return;
      }
    }

    if (homeStaffId) {
      const { data: staff, error: staffError } = await access.supabase
        .from("profiles")
        .select("account_role, is_active, staff_role")
        .eq("id", homeStaffId)
        .maybeSingle();
      if (staffError) throw staffError;
      if (!staff?.is_active || staff.account_role !== "staff") {
        res.status(400).json({ success: false, message: "Choose an active staff account." });
        return;
      }
      if (!staffCanCoverStationCategory(staff.staff_role, category)) {
        res.status(400).json({ success: false, message: "Assign a staff member qualified for this station category." });
        return;
      }
      const { data: existingStation, error: assignmentError } = await access.supabase
        .from("stations")
        .select("id")
        .eq("home_staff_id", homeStaffId)
        .eq("is_active", true)
        .limit(1)
        .maybeSingle();
      if (assignmentError) throw assignmentError;
      if (existingStation) {
        res.status(409).json({ success: false, message: "This staff member is already assigned to an active station." });
        return;
      }
    }

    const { data: station, error } = await access.supabase
      .from("stations")
      .insert({
        label,
        category,
        home_staff_id: homeStaffId,
        default_customer_service_seat_id: defaultSeatId,
        is_active: true,
        is_out_of_service: false,
        out_of_service_reason: null,
      })
      .select("id, label, category, home_staff_id, default_customer_service_seat_id, is_active, is_out_of_service, out_of_service_reason")
      .single();
    if (error) throw error;
    await writeAuditLog(
      access.supabase,
      access.user.id,
      "station.created",
      "station",
      station.id,
      `Created station ${station.label}.`,
      { category: station.category, homeStaffId, defaultCustomerServiceSeatId: station.default_customer_service_seat_id },
    );
    res.status(201).json({ success: true, station });
  } catch (error) {
    console.error("Admin station creation failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to create station." });
  }
});

adminWorkspaceRouter.patch("/stations/:stationId", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const updates: Record<string, string | boolean | null> = {};
    if (req.body?.label !== undefined) {
      const label = stringField(req.body.label, 80);
      if (!label) {
        res.status(400).json({ success: false, message: "Enter a station name." });
        return;
      }
      updates.label = label;
    }
    if (req.body?.category !== undefined) {
      const category = stringField(req.body.category, 80);
      if (!category) {
        res.status(400).json({ success: false, message: "Enter a service category." });
        return;
      }
      updates.category = category;
    }
    if (req.body?.homeStaffId !== undefined) {
      if (req.body.homeStaffId !== null && typeof req.body.homeStaffId !== "string") {
        res.status(400).json({ success: false, message: "Choose a valid staff assignment." });
        return;
      }
      updates.home_staff_id = typeof req.body.homeStaffId === "string" && req.body.homeStaffId.trim()
        ? req.body.homeStaffId.trim()
        : null;
    }
    if (Object.hasOwn(req.body ?? {}, "defaultCustomerServiceSeatId")) {
      const rawSeatId = req.body.defaultCustomerServiceSeatId;
      if (rawSeatId !== null && rawSeatId !== "" && typeof rawSeatId !== "string") {
        res.status(400).json({ success: false, message: "Choose a valid fixed service seat." });
        return;
      }
      updates.default_customer_service_seat_id = typeof rawSeatId === "string" && rawSeatId.trim()
        ? rawSeatId.trim()
        : null;
    }
    if (req.body?.isActive !== undefined) {
      if (typeof req.body.isActive !== "boolean") {
        res.status(400).json({ success: false, message: "Station status must be active or inactive." });
        return;
      }
      updates.is_active = req.body.isActive;
    }
    if (Object.keys(updates).length === 0) {
      res.status(400).json({ success: false, message: "Provide station details to update." });
      return;
    }

    const { data: current, error: currentError } = await access.supabase
      .from("stations")
      .select("id, label, category, home_staff_id, default_customer_service_seat_id, is_active")
      .eq("id", req.params.stationId)
      .maybeSingle();
    if (currentError) throw currentError;
    if (!current) {
      res.status(404).json({ success: false, message: "Station not found." });
      return;
    }

    if (updates.is_active === false) {
      updates.default_customer_service_seat_id = null;
    }

    const homeStaffId = "home_staff_id" in updates ? updates.home_staff_id : current.home_staff_id;
    const category = typeof updates.category === "string" ? updates.category : current.category;
    const isActive = typeof updates.is_active === "boolean" ? updates.is_active : current.is_active;
    if (homeStaffId === null && !("default_customer_service_seat_id" in updates)) {
      updates.default_customer_service_seat_id = null;
    }
    const defaultSeatId = "default_customer_service_seat_id" in updates
      ? updates.default_customer_service_seat_id
      : current.default_customer_service_seat_id;
    if (typeof homeStaffId === "string" && homeStaffId && isActive && typeof defaultSeatId !== "string") {
      res.status(400).json({ success: false, message: "Choose a fixed service seat for the assigned staff member." });
      return;
    }
    if (typeof defaultSeatId === "string") {
      if (!homeStaffId) {
        res.status(400).json({ success: false, message: "Assign a staff member before choosing a fixed service seat." });
        return;
      }
      const seatValidationError = await validateStationServiceSeat(
        access.supabase,
        defaultSeatId,
        category,
        req.params.stationId,
      );
      if (seatValidationError) {
        res.status(400).json({ success: false, message: seatValidationError });
        return;
      }
    }
    if (defaultSeatId !== current.default_customer_service_seat_id) {
      const activeItemQueries = [
        access.supabase
        .from("queue_entry_services")
        .select("id, status, service_stage")
        .eq("station_id", req.params.stationId)
        .in("status", ["pending", "in_service"]),
      ];
      if (current.home_staff_id) {
        activeItemQueries.push(
          access.supabase
            .from("queue_entry_services")
            .select("id, status, service_stage")
            .eq("preferred_staff_id", current.home_staff_id)
            .in("status", ["pending", "in_service"]),
        );
      }
      const activeItemResults = await Promise.all(activeItemQueries);
      for (const result of activeItemResults) {
        if (result.error) throw result.error;
      }
      if (activeItemResults.some((result) => (result.data ?? []).some((item) =>
        item.status === "in_service"
        || item.service_stage === "called"
        || item.service_stage === "in_service"
      ))) {
        res.status(409).json({ success: false, message: "Wait until called or in-service queue items at this station are completed before changing its fixed seat." });
        return;
      }
    }
    if (typeof homeStaffId === "string" && homeStaffId && isActive) {
      const { data: staff, error: staffError } = await access.supabase
        .from("profiles")
        .select("account_role, is_active, staff_role")
        .eq("id", homeStaffId)
        .maybeSingle();
      if (staffError) throw staffError;
      if (!staff?.is_active || staff.account_role !== "staff") {
        res.status(400).json({ success: false, message: "Choose an active staff account." });
        return;
      }
      if (!staffCanCoverStationCategory(staff.staff_role, category)) {
        res.status(400).json({ success: false, message: "Assign a staff member qualified for this station category." });
        return;
      }
      const { data: existingStation, error: assignmentError } = await access.supabase
        .from("stations")
        .select("id")
        .eq("home_staff_id", homeStaffId)
        .eq("is_active", true)
        .neq("id", req.params.stationId)
        .limit(1)
        .maybeSingle();
      if (assignmentError) throw assignmentError;
      if (existingStation) {
        res.status(409).json({ success: false, message: "This staff member is already assigned to an active station." });
        return;
      }
    }

    const { data: station, error } = await access.supabase
      .from("stations")
      .update(updates)
      .eq("id", req.params.stationId)
      .select("id, label, category, home_staff_id, default_customer_service_seat_id, is_active, is_out_of_service, out_of_service_reason")
      .maybeSingle();
    if (error) throw error;
    if (!station) {
      res.status(404).json({ success: false, message: "Station not found." });
      return;
    }
    await writeAuditLog(access.supabase, access.user.id, "station.updated", "station", station.id, `Updated station ${station.label}.`, { before: current, after: station });
    res.json({ success: true, station });
  } catch (error) {
    console.error("Admin station update failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to update station." });
  }
});

adminWorkspaceRouter.patch("/stations/:stationId/out-of-service", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const isOutOfService = req.body?.isOutOfService;
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 500) : "";
    if (typeof isOutOfService !== "boolean" || (isOutOfService && reason.length < 3)) {
      res.status(400).json({ success: false, message: "Provide an out-of-service status and reason." });
      return;
    }
    const { data: station, error } = await access.supabase
      .from("stations")
      .update({
        is_out_of_service: isOutOfService,
        out_of_service_reason: isOutOfService ? reason : null,
      })
      .eq("id", req.params.stationId)
      .select("id, label, is_out_of_service, out_of_service_reason")
      .maybeSingle();
    if (error) throw error;
    if (!station) {
      res.status(404).json({ success: false, message: "Station not found." });
      return;
    }
    await writeAuditLog(
      access.supabase,
      access.user.id,
      isOutOfService ? "station.out_of_service" : "station.restored",
      "station",
      station.id,
      `${isOutOfService ? "Marked" : "Restored"} station ${station.label}${isOutOfService ? `: ${reason}` : ""}.`,
      { reason: isOutOfService ? reason : null },
    );
    res.json({ success: true, station });
  } catch (error) {
    console.error("Admin station availability update failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to update station availability." });
  }
});

adminWorkspaceRouter.get("/station-coverage-grants", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { data: grants, error } = await access.supabase
      .from("staff_station_coverage_grants")
      .select("id, station_id, staff_id, reason, expires_at")
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("expires_at", { ascending: true });
    if (error) throw error;

    const stationIds = [...new Set((grants ?? []).map((grant) => grant.station_id))];
    const staffIds = [...new Set((grants ?? []).map((grant) => grant.staff_id))];
    const [{ data: stations, error: stationsError }, { data: staff, error: staffError }] = await Promise.all([
      stationIds.length
        ? access.supabase.from("stations").select("id, label").in("id", stationIds)
        : Promise.resolve({ data: [], error: null }),
      staffIds.length
        ? access.supabase.from("profiles").select("id, full_name, username").in("id", staffIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (stationsError) throw stationsError;
    if (staffError) throw staffError;
    const stationLabels = new Map((stations ?? []).map((station) => [station.id, station.label]));
    const staffNames = new Map((staff ?? []).map((member) => [member.id, member.full_name || member.username]));
    res.json({
      success: true,
      grants: (grants ?? []).map((grant) => ({
        id: grant.id,
        stationId: grant.station_id,
        stationLabel: stationLabels.get(grant.station_id) ?? "Station",
        staffId: grant.staff_id,
        staffName: staffNames.get(grant.staff_id) ?? "Staff",
        reason: grant.reason,
        expiresAt: grant.expires_at,
      })),
    });
  } catch (error) {
    console.error("Station coverage grants load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load temporary station coverage." });
  }
});

adminWorkspaceRouter.post("/station-coverage-grants", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const stationId = stringField(req.body?.stationId, 64);
    const staffId = stringField(req.body?.staffId, 64);
    const reason = stringField(req.body?.reason, 500);
    const durationHours = Number(req.body?.durationHours);
    if (!stationId || !staffId || !reason || ![2, 4, 8].includes(durationHours)) {
      res.status(400).json({ success: false, message: "Choose a station, qualified staff member, duration, and reason." });
      return;
    }

    const [{ data: station, error: stationError }, { data: staff, error: staffError }] = await Promise.all([
      access.supabase.from("stations")
        .select("id, label, category, is_active, is_out_of_service")
        .eq("id", stationId)
        .maybeSingle(),
      access.supabase.from("profiles")
        .select("id, full_name, account_role, staff_role, is_active")
        .eq("id", staffId)
        .maybeSingle(),
    ]);
    if (stationError) throw stationError;
    if (staffError) throw staffError;
    if (!station?.is_active || station.is_out_of_service) {
      res.status(400).json({ success: false, message: "Choose an active station that is in service." });
      return;
    }
    if (!staff?.is_active || staff.account_role !== "staff" || !staffCanCoverStationCategory(staff.staff_role, station.category)) {
      res.status(400).json({ success: false, message: "Choose an active staff member qualified for this station." });
      return;
    }

    const expiresAt = new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString();
    const { data: existingGrant, error: existingError } = await access.supabase
      .from("staff_station_coverage_grants")
      .select("id")
      .eq("station_id", stationId)
      .eq("staff_id", staffId)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .limit(1)
      .maybeSingle();
    if (existingError) throw existingError;
    if (existingGrant) {
      res.status(409).json({ success: false, message: "This staff member already has active coverage for that station." });
      return;
    }

    const { data: grant, error } = await access.supabase
      .from("staff_station_coverage_grants")
      .insert({ station_id: stationId, staff_id: staffId, reason, expires_at: expiresAt })
      .select("id, station_id, staff_id, reason, expires_at")
      .single();
    if (error) throw error;
    await writeAuditLog(
      access.supabase,
      access.user.id,
      "station.coverage_granted",
      "station_coverage_grant",
      grant.id,
      `Authorized ${staff.full_name ?? "staff"} to cover ${station.label} for ${durationHours} hours.`,
      { stationId, staffId, reason, expiresAt },
    );
    res.status(201).json({ success: true, grant });
  } catch (error) {
    console.error("Station coverage authorization failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to authorize temporary station coverage." });
  }
});

adminWorkspaceRouter.patch("/station-coverage-grants/:grantId/revoke", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { data: grant, error } = await access.supabase
      .from("staff_station_coverage_grants")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", req.params.grantId)
      .is("revoked_at", null)
      .select("id, station_id, staff_id")
      .maybeSingle();
    if (error) throw error;
    if (!grant) {
      res.status(404).json({ success: false, message: "Active station coverage grant not found." });
      return;
    }
    await writeAuditLog(access.supabase, access.user.id, "station.coverage_revoked", "station_coverage_grant", grant.id, `Revoked temporary station coverage for ${grant.staff_id}.`, { stationId: grant.station_id, staffId: grant.staff_id });
    res.json({ success: true });
  } catch (error) {
    console.error("Station coverage revocation failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to revoke temporary station coverage." });
  }
});

adminWorkspaceRouter.get("/audit-logs", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { data: logs, error } = await access.supabase
      .from("audit_logs")
      .select("id, actor_id, action, entity_type, entity_id, metadata, created_at")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw error;

    const actorIds = [...new Set(
      (logs ?? [])
        .map((log) => log.actor_id)
        .filter((actorId): actorId is string => typeof actorId === "string" && actorId.length > 0)
    )];
    const [{ data: profiles, error: profilesError }, { data: customers, error: customersError }] = actorIds.length
      ? await Promise.all([
          access.supabase.from("profiles").select("id, full_name, username, account_role").in("id", actorIds),
          access.supabase.from("customer_accounts").select("user_id, display_name").in("user_id", actorIds),
        ])
      : [{ data: [], error: null }, { data: [], error: null }];
    if (profilesError) throw profilesError;
    if (customersError) throw customersError;
    const actorProfiles = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
    const customerNames = new Map((customers ?? []).map((customer) => [customer.user_id, customer.display_name]));
    res.json({
      success: true,
      logs: (logs ?? []).map((log) => ({
        ...log,
        summary: typeof log.metadata?.summary === "string" ? log.metadata.summary : log.action,
        actor_name: actorProfiles.get(log.actor_id)?.full_name
          || actorProfiles.get(log.actor_id)?.username
          || customerNames.get(log.actor_id)
          || (typeof log.metadata?.actorName === "string" ? log.metadata.actorName : "Unknown user"),
        actor_role: actorProfiles.get(log.actor_id)?.account_role
          ?? (typeof log.metadata?.accountRole === "string" ? log.metadata.accountRole : "unknown"),
        status: typeof log.metadata?.status === "string" ? log.metadata.status : "success",
      })),
    });
  } catch (error) {
    console.error("Admin audit log load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load audit logs." });
  }
});

adminWorkspaceRouter.post("/audit-logs/survey-summary", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const contents = req.body?.contents;
    if (typeof contents !== "string" || contents.trim().length === 0) {
      res.status(400).json({ success: false, message: "Choose a non-empty CSV or TSV survey export." });
      return;
    }
    if (Buffer.byteLength(contents, "utf8") > 1_000_000) {
      res.status(413).json({ success: false, message: "Survey export must be 1 MB or smaller." });
      return;
    }

    const surveySummary = buildSurveyAuditSummary(contents);
    await writeAuditLog(
      access.supabase,
      access.user.id,
      "survey.summary_imported",
      "survey_summary",
      null,
      `Imported anonymous post-test survey summary for ${surveySummary.respondentGroup} (${surveySummary.responses} responses).`,
      {
        surveySummary,
        rawResponsesStored: false,
      },
    );
    res.json({ success: true, surveySummary });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Survey file")) {
      res.status(400).json({ success: false, message: error.message });
      return;
    }
    console.error("Survey summary import failed:", error);
    res.status(500).json({ success: false, message: "Unable to import the survey summary." });
  }
});

adminWorkspaceRouter.get("/service-history", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { data: entries, error } = await access.supabase
      .from("queue_entries")
      .select("id, ticket_number, customer_name, contact_number, status, created_at, queue_entry_services ( id, status, service_stage, staff_update, staff_updated_at, started_at, service_started_at, completed_at, services ( name ) )")
      .order("created_at", { ascending: false })
      .limit(1000);
    if (error) throw error;
    res.json({
      success: true,
      sessions: (entries ?? []).map((entry) => ({
        id: entry.id,
        ticket_number: entry.ticket_number,
        customer_name: entry.customer_name,
        contact_number: entry.contact_number,
        status: entry.status,
        created_at: entry.created_at,
        services: (entry.queue_entry_services ?? []).map((item) => {
          const service = Array.isArray(item.services) ? item.services[0] : item.services;
          return {
            id: item.id,
            name: service?.name ?? "Service",
            status: item.status,
            service_stage: item.service_stage,
            staff_update: item.staff_update,
            staff_updated_at: item.staff_updated_at,
            started_at: item.service_started_at ?? item.started_at,
            completed_at: item.completed_at,
          };
        }),
      })),
    });
  } catch (error) {
    console.error("Service history load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load service history." });
  }
});

adminWorkspaceRouter.get("/customer-identity/reviews", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;

    const { data: reviews, error } = await access.supabase
      .from("customer_identity_review_flags")
      .select("id, queue_entry_id, candidate_queue_entry_id, created_at")
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;

    const entryIds = [...new Set((reviews ?? []).flatMap((review) => [
      review.queue_entry_id,
      review.candidate_queue_entry_id,
    ]))];
    const { data: entries, error: entriesError } = entryIds.length > 0
      ? await access.supabase
          .from("queue_entries")
          .select("id, ticket_number, customer_name, contact_number, customer_account_id, created_at, status")
          .in("id", entryIds)
      : { data: [], error: null };
    if (entriesError) throw entriesError;

    const entryById = new Map((entries ?? []).map((entry) => [entry.id, entry]));
    res.json({
      success: true,
      reviews: (reviews ?? []).flatMap((review) => {
        const queueEntry = entryById.get(review.queue_entry_id);
        const candidateEntry = entryById.get(review.candidate_queue_entry_id);
        if (!queueEntry || !candidateEntry) return [];
        return [{
          id: review.id,
          created_at: review.created_at,
          queue_entry: queueEntry,
          candidate_entry: candidateEntry,
        }];
      }),
    });
  } catch (error) {
    console.error("Customer identity review list failed:", error);
    res.status(500).json({ success: false, message: "Unable to load possible customer matches." });
  }
});

adminWorkspaceRouter.post("/customer-identity/reviews/:reviewId", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const action = req.body?.action;
    if (!/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(req.params.reviewId)
      || (action !== "confirm" && action !== "dismiss")) {
      res.status(400).json({ success: false, message: "The review ID or action is invalid." });
      return;
    }

    const { data, error } = await access.supabase.rpc("review_customer_identity_match", {
      p_review_id: req.params.reviewId,
      p_reviewed_by: access.user.id,
      p_action: action,
    });
    if (error) throw error;
    if (data !== true) {
      res.status(409).json({ success: false, message: "That possible match has already been reviewed." });
      return;
    }
    res.json({ success: true });
  } catch (error) {
    console.error("Customer identity review action failed:", error);
    res.status(500).json({ success: false, message: "Unable to save the customer identity review." });
  }
});

adminWorkspaceRouter.get("/customers", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const search = stringField(req.query.search, 100);
    let query = access.supabase
      .from("customer_records")
      .select("id, contact_number, display_name, is_vip, updated_at, customer_tag_assignments ( tag_id, customer_tags ( id, name, color ) )")
      .order("display_name", { ascending: true })
      .limit(500);
    if (search) query = query.or(`display_name.ilike.%${search}%,contact_number.ilike.%${search}%`);
    const [{ data: customers, error }, { data: tags, error: tagsError }] = await Promise.all([
      query,
      access.supabase.from("customer_tags").select("id, name, color").order("name"),
    ]);
    if (error) throw error;
    if (tagsError) throw tagsError;
    const customerRows = customers ?? [];
    const accountPhones = [...new Set(customerRows.flatMap((customer) => {
      const normalizedPhone = normalizePhilippineSmsPhone(customer.contact_number);
      return normalizedPhone ? [`0${normalizedPhone.slice(3)}`] : [];
    }))];
    let activeAccountPhones = new Set<string>();
    if (accountPhones.length > 0) {
      const { data: accounts, error: accountsError } = await access.supabase
        .from("customer_accounts")
        .select("user_id, contact_number")
        .in("contact_number", accountPhones);
      if (accountsError) throw accountsError;
      const accountRows = accounts ?? [];
      const accountUserIds = [...new Set(accountRows.map((account) => account.user_id))];
      const { data: profiles, error: profilesError } = accountUserIds.length > 0
        ? await access.supabase
            .from("profiles")
            .select("id, account_role, is_active")
            .in("id", accountUserIds)
        : { data: [], error: null };
      if (profilesError) throw profilesError;
      const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
      activeAccountPhones = new Set(accountRows.flatMap((account) => {
        const profile = profileById.get(account.user_id);
        if (profile && (profile.account_role !== "customer" || !profile.is_active)) return [];
        const normalizedPhone = normalizePhilippineSmsPhone(account.contact_number);
        return normalizedPhone ? [normalizedPhone] : [];
      }));
    }

    res.json({
      success: true,
      customers: customerRows.map((customer) => {
        const normalizedPhone = normalizePhilippineSmsPhone(customer.contact_number);
        return {
          ...customer,
          has_account: normalizedPhone !== null && activeAccountPhones.has(normalizedPhone),
        };
      }),
      tags,
    });
  } catch (error) {
    console.error("Customer tags load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load customers." });
  }
});

adminWorkspaceRouter.post("/queue/customer-tags", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const rawContactNumbers = req.body?.contactNumbers;
    if (!Array.isArray(rawContactNumbers) || rawContactNumbers.length > 500
      || rawContactNumbers.some((value) => typeof value !== "string" || !value.trim() || value.trim().length > 24)) {
      res.status(400).json({ success: false, message: "Provide up to 500 valid customer contact numbers." });
      return;
    }

    const contactNumbers = [...new Set(rawContactNumbers.map((value: string) => value.trim()))];
    if (contactNumbers.length === 0) {
      res.json({ success: true, customers: [] });
      return;
    }

    const { data, error } = await access.supabase
      .from("customer_records")
      .select("contact_number, is_vip, customer_tag_assignments ( customer_tags ( name, color ) )")
      .in("contact_number", contactNumbers);
    if (error) throw error;

    const customers = (data ?? []).map((customer) => ({
      contact_number: customer.contact_number,
      is_vip: customer.is_vip,
      tags: (customer.customer_tag_assignments ?? []).flatMap((assignment) => {
        const relation = assignment.customer_tags;
        const tag = Array.isArray(relation) ? relation[0] : relation;
        return tag?.name && tag?.color ? [{ name: tag.name, color: tag.color }] : [];
      }),
    }));
    res.json({ success: true, customers });
  } catch (error) {
    console.error("Queue customer tags load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load queue customer tags." });
  }
});

adminWorkspaceRouter.patch("/queue/:entryId/position", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;

    const entryId = req.params.entryId;
    const position = Number(req.body?.position);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entryId)
      || !Number.isInteger(position)
      || position < 1
      || reason.length < 1
      || reason.length > 240) {
      res.status(400).json({ success: false, message: "Provide a valid queue ticket, position, and reason." });
      return;
    }

    const { data: entry, error: entryError } = await access.supabase
      .from("queue_entries")
      .select("id, ticket_number, customer_name, contact_number, status, position")
      .eq("id", entryId)
      .maybeSingle();
    if (entryError) throw entryError;
    if (!entry || entry.status !== "waiting") {
      res.status(409).json({ success: false, message: "Only a waiting queue entry can be reordered." });
      return;
    }
    if (entry.position === position) {
      res.json({ success: true, entry });
      return;
    }

    const { data: waitingEntries, error: waitingError } = await access.supabase
      .from("queue_entries")
      .select("id")
      .eq("status", "waiting")
      .order("position", { ascending: true, nullsFirst: false });
    if (waitingError) throw waitingError;

    const waitingIds = (waitingEntries ?? []).map((row) => row.id);
    if (!waitingIds.includes(entryId) || position > waitingIds.length) {
      res.status(400).json({ success: false, message: "The requested queue position is outside the waiting queue." });
      return;
    }

    const withoutMoved = waitingIds.filter((id) => id !== entryId);
    const targetIndex = Math.min(position - 1, withoutMoved.length);
    const reorderedIds = [
      ...withoutMoved.slice(0, targetIndex),
      entryId,
      ...withoutMoved.slice(targetIndex),
    ];

    for (let index = 0; index < reorderedIds.length; index += 1) {
      const { error } = await access.supabase
        .from("queue_entries")
        .update({ position: index + 1 })
        .eq("id", reorderedIds[index])
        .eq("status", "waiting");
      if (error) throw error;
    }

    await writeAuditLog(
      access.supabase,
      access.user.id,
      "queue.reordered",
      "queue_entry",
      entryId,
      `Moved ticket ${entry.ticket_number} to position ${position}.`,
      { fromPosition: entry.position, toPosition: position, reason },
    );

    if (entry.contact_number) {
      await enqueueQueueSmsOnce({
        entryId,
        phone: entry.contact_number,
        customerName: entry.customer_name,
        milestone: "admin_reordered",
        extra: `Ticket ${entry.ticket_number}. New queue position: ${position}. Reason: ${reason}`,
        eventKey: `admin-reordered:${entryId}:${position}:${Date.now()}`,
        dispatchImmediately: true,
      }).catch((error) => console.error("Admin queue reorder SMS failed:", error));
    }

    res.json({ success: true, entryId, position });
  } catch (error) {
    console.error("Queue reorder failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to reorder the queue." });
  }
});

adminWorkspaceRouter.patch("/queue/:entryId/status", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;

    const entryId = req.params.entryId;
    const status = req.body?.status;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entryId)
      || typeof status !== "string" || !["cancelled", "no_show"].includes(status)) {
      res.status(400).json({ success: false, message: "Provide a valid queue entry and status." });
      return;
    }

    const { data: entry, error } = await access.supabase
      .from("queue_entries")
      .update({ status, position: null })
      .eq("id", entryId)
      .eq("status", "waiting")
      .select("id, status")
      .maybeSingle();
    if (error) throw error;
    if (!entry) {
      res.status(409).json({ success: false, message: "Only a waiting queue entry can be cancelled or marked as no-show." });
      return;
    }

    res.json({ success: true, entry });
  } catch (error) {
    console.error("Admin queue status update failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to update queue status." });
  }
});

adminWorkspaceRouter.post("/customers", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const displayName = stringField(req.body?.displayName, 100);
    const contactNumber = stringField(req.body?.contactNumber, 16);
    if (!displayName || !/^09\d{9}$/.test(contactNumber)) {
      res.status(400).json({ success: false, message: "Enter a customer name and valid Philippine mobile number." });
      return;
    }
    const { data, error } = await access.supabase
      .from("customer_records")
      .insert({ display_name: displayName, contact_number: contactNumber, is_vip: req.body?.isVip === true })
      .select("id, contact_number, display_name, is_vip, updated_at")
      .single();
    if (error?.code === "23505") {
      res.status(409).json({ success: false, message: "A customer with this mobile number already exists." });
      return;
    }
    if (error) throw error;
    await writeAuditLog(access.supabase, access.user.id, "customer.created", "customer", data.id, `Added customer ${data.display_name}.`);
    res.status(201).json({ success: true, customer: data });
  } catch (error) {
    console.error("Customer create failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to add customer." });
  }
});

adminWorkspaceRouter.post("/customers/:customerId/vip", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    if (typeof req.body?.isVip !== "boolean") {
      res.status(400).json({ success: false, message: "Choose whether this customer is VIP." });
      return;
    }
    const { data, error } = await access.supabase
      .from("customer_records")
      .update({ is_vip: req.body.isVip, updated_at: new Date().toISOString() })
      .eq("id", req.params.customerId)
      .select("id, is_vip")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      res.status(404).json({ success: false, message: "Customer not found." });
      return;
    }
    await writeAuditLog(access.supabase, access.user.id, "customer.vip_updated", "customer", data.id, `Updated VIP status for customer ${data.id}.`, { isVip: data.is_vip });
    res.json({ success: true, customer: data });
  } catch (error) {
    console.error("Customer VIP update failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to update VIP status." });
  }
});

adminWorkspaceRouter.post("/tags", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const name = stringField(req.body?.name, 50);
    const color = stringField(req.body?.color, 16) || "sage";
    if (!name || !["sage", "clay", "gold", "info"].includes(color)) {
      res.status(400).json({ success: false, message: "Enter a tag name and choose an available color." });
      return;
    }
    const { data, error } = await access.supabase
      .from("customer_tags")
      .insert({ name, color })
      .select("id, name, color")
      .single();
    if (error?.code === "23505") {
      res.status(409).json({ success: false, message: "A tag with that name already exists." });
      return;
    }
    if (error) throw error;
    await writeAuditLog(access.supabase, access.user.id, "customer_tag.created", "customer_tag", data.id, `Created customer tag ${data.name}.`);
    res.status(201).json({ success: true, tag: data });
  } catch (error) {
    console.error("Customer tag create failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to create tag." });
  }
});

adminWorkspaceRouter.post("/customers/:customerId/tags/:tagId", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { error } = await access.supabase.from("customer_tag_assignments").upsert({
      customer_id: req.params.customerId,
      tag_id: req.params.tagId,
    });
    if (error) throw error;
    await writeAuditLog(access.supabase, access.user.id, "customer_tag.assigned", "customer_tag_assignment", null, `Assigned tag ${req.params.tagId} to customer ${req.params.customerId}.`, { customerId: req.params.customerId, tagId: req.params.tagId });
    res.json({ success: true });
  } catch (error) {
    console.error("Customer tag assignment failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to assign tag." });
  }
});

adminWorkspaceRouter.delete("/customers/:customerId/tags/:tagId", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { error } = await access.supabase
      .from("customer_tag_assignments")
      .delete()
      .eq("customer_id", req.params.customerId)
      .eq("tag_id", req.params.tagId);
    if (error) throw error;
    await writeAuditLog(access.supabase, access.user.id, "customer_tag.removed", "customer_tag_assignment", null, `Removed tag ${req.params.tagId} from customer ${req.params.customerId}.`, { customerId: req.params.customerId, tagId: req.params.tagId });
    res.json({ success: true });
  } catch (error) {
    console.error("Customer tag removal failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to remove tag." });
  }
});

adminWorkspaceRouter.delete("/tags/:tagId", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { error } = await access.supabase.from("customer_tags").delete().eq("id", req.params.tagId);
    if (error) throw error;
    await writeAuditLog(access.supabase, access.user.id, "customer_tag.deleted", "customer_tag", req.params.tagId, `Deleted customer tag ${req.params.tagId}.`);
    res.json({ success: true });
  } catch (error) {
    console.error("Customer tag delete failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to delete tag." });
  }
});

adminWorkspaceRouter.get("/promotions", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { data, error } = await access.supabase
      .from("promotions")
      .select("id, title:name, promo_code, description, discount_type, discount_value, starts_at:start_date, ends_at:end_date, is_active, image_data_url, eligible_service_ids, minimum_spend, maximum_discount, usage_limit, redemption_count, one_per_customer, exclude_packages")
      .eq("is_deleted", false)
      .order("start_date", { ascending: false });
    if (error) throw error;
    res.json({
      success: true,
      promotions: (data ?? []).map((promotion) => ({
        ...promotion,
        eligible_service_ids: Array.isArray(promotion.eligible_service_ids) ? promotion.eligible_service_ids : [],
        discount_type: fromDatabasePromotionDiscountType(promotion.discount_type),
      })),
    });
  } catch (error) {
    console.error("Promotions load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load promotions." });
  }
});

adminWorkspaceRouter.post("/promotions", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const parsed = parsePromotionInput(req.body ?? {});
    if ("error" in parsed) {
      res.status(400).json({ success: false, message: parsed.error });
      return;
    }
    const { data, error } = await access.supabase
      .from("promotions")
      .insert({
        ...parsed.value,
        is_active: true,
        is_deleted: false,
      })
      .select("id, title:name, promo_code, description, discount_type, discount_value, starts_at:start_date, ends_at:end_date, is_active, image_data_url, eligible_service_ids, minimum_spend, maximum_discount, usage_limit, redemption_count, one_per_customer, exclude_packages")
      .single();
    if (error) {
      if (isDuplicatePromotionCodeError(error)) {
        res.status(409).json({ success: false, message: "That promo code is already in use." });
        return;
      }
      throw error;
    }
    await writeAuditLog(access.supabase, access.user.id, "promotion.created", "promotion", data.id, `Created promotion ${data.title}.`, { promoCode: data.promo_code, discountType: data.discount_type, discountValue: data.discount_value });
    res.status(201).json({
      success: true,
      promotion: { ...data, discount_type: fromDatabasePromotionDiscountType(data.discount_type) },
    });
  } catch (error) {
    console.error("Promotion create failed:", error);
    res.status(isDuplicatePromotionCodeError(error) ? 409 : 500).json({
      success: false,
      message: isDuplicatePromotionCodeError(error)
        ? "That promo code is already in use."
        : error instanceof Error ? error.message : "Unable to create promotion.",
    });
  }
});

adminWorkspaceRouter.patch("/promotions/:promotionId", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;

    const hasPromotionFields = ["title", "promoCode", "description", "discountType", "discountValue", "startsAt", "endsAt", "imageDataUrl", "eligibleServiceIds", "minimumSpend", "maximumDiscount", "usageLimit", "onePerCustomer", "excludePackages"]
      .some((field) => Object.hasOwn(req.body ?? {}, field));
    if (!hasPromotionFields && typeof req.body?.isActive !== "boolean") {
      res.status(400).json({ success: false, message: "Promotion details or active status are required." });
      return;
    }

    let update: Record<string, unknown>;
    let action: string;
    let summary: (promotion: { id: string; title: string; is_active: boolean }) => string;
    let metadata: Record<string, unknown>;

    if (!hasPromotionFields) {
      update = { is_active: req.body.isActive };
      action = "promotion.status_updated";
      summary = (promotion) => `${promotion.is_active ? "Activated" : "Deactivated"} promotion ${promotion.title}.`;
      metadata = { isActive: req.body.isActive };
    } else {
      const parsed = parsePromotionInput(req.body ?? {});
      if ("error" in parsed) {
        res.status(400).json({ success: false, message: parsed.error });
        return;
      }
      update = parsed.value;
      action = "promotion.updated";
      summary = (promotion) => `Updated promotion ${promotion.title}.`;
      metadata = { promoCode: parsed.value.promo_code, discountType: parsed.value.discount_type, discountValue: parsed.value.discount_value };
    }

    const { data, error } = await access.supabase
      .from("promotions")
      .update(update)
      .eq("id", req.params.promotionId)
      .eq("is_deleted", false)
      .select("id, title:name, promo_code, description, discount_type, discount_value, starts_at:start_date, ends_at:end_date, is_active, image_data_url, eligible_service_ids, minimum_spend, maximum_discount, usage_limit, redemption_count, one_per_customer, exclude_packages")
      .maybeSingle();
    if (error) {
      if (isDuplicatePromotionCodeError(error)) {
        res.status(409).json({ success: false, message: "That promo code is already in use." });
        return;
      }
      throw error;
    }
    if (!data) {
      res.status(404).json({ success: false, message: "Promotion not found." });
      return;
    }
    await writeAuditLog(access.supabase, access.user.id, action, "promotion", data.id, summary(data), metadata);
    res.json({
      success: true,
      promotion: { ...data, discount_type: fromDatabasePromotionDiscountType(data.discount_type) },
    });
  } catch (error) {
    console.error("Promotion update failed:", error);
    res.status(isDuplicatePromotionCodeError(error) ? 409 : 500).json({
      success: false,
      message: isDuplicatePromotionCodeError(error)
        ? "That promo code is already in use."
        : error instanceof Error ? error.message : "Unable to update promotion.",
    });
  }
});

adminWorkspaceRouter.delete("/promotions/:promotionId", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { data, error } = await access.supabase
      .from("promotions")
      .update({ is_active: false, is_deleted: true })
      .eq("id", req.params.promotionId)
      .eq("is_deleted", false)
      .select("id, title:name")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      res.status(404).json({ success: false, message: "Promotion not found." });
      return;
    }
    await writeAuditLog(access.supabase, access.user.id, "promotion.deleted", "promotion", data.id, `Deleted promotion ${data.title}.`);
    res.json({ success: true });
  } catch (error) {
    console.error("Promotion delete failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to delete promotion." });
  }
});

adminWorkspaceRouter.get("/transactions", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const from = typeof req.query.from === "string" ? new Date(req.query.from) : null;
    const to = typeof req.query.to === "string" ? new Date(req.query.to) : null;
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime())) || (from && to && to < from)) {
      res.status(400).json({ success: false, message: "Choose a valid transaction date range." });
      return;
    }
    let query = access.supabase
      .from("pos_transactions")
      .select("*, pos_transaction_items (*), pos_transaction_adjustments (*)")
      .order("created_at", { ascending: false })
      .limit(1000);
    if (from) query = query.gte("created_at", from.toISOString());
    if (to) query = query.lte("created_at", to.toISOString());
    const { data, error } = await query;
    let rows = data;
    let adjustmentsUnavailable = false;
    if (error) {
      if (!isMissingAdjustmentRelation(error)) throw error;
      adjustmentsUnavailable = true;
      let fallbackQuery = access.supabase
        .from("pos_transactions")
        .select("*, pos_transaction_items (*)")
        .order("created_at", { ascending: false })
        .limit(1000);
      if (from) fallbackQuery = fallbackQuery.gte("created_at", from.toISOString());
      if (to) fallbackQuery = fallbackQuery.lte("created_at", to.toISOString());
      const fallbackResult = await fallbackQuery;
      if (fallbackResult.error) throw fallbackResult.error;
      rows = fallbackResult.data;
    } else {
      const { error: capabilityError } = await access.supabase
        .from("pos_transaction_adjustments")
        .select("reviewed_by")
        .limit(0);
      if (capabilityError) {
        if (!isAdjustmentMigrationPending(capabilityError)) throw capabilityError;
        adjustmentsUnavailable = true;
      }
    }
    res.json({
      success: true,
      adjustmentsUnavailable,
      transactions: (rows ?? []).map((transaction) => {
        const { pos_transaction_adjustments: adjustments, ...details } = transaction;
        const transactionAdjustments: TransactionAdjustmentRecord[] = Array.isArray(adjustments) ? adjustments : [];
        const approvedRefunds = transactionAdjustments
          .filter((adjustment) => adjustment.status === "approved" && adjustment.adjustment_type === "refund")
          .reduce((sum, adjustment) => sum + Number(adjustment.amount), 0);
        const isVoided = transactionAdjustments.some(
          (adjustment) => adjustment.status === "approved" && adjustment.adjustment_type === "void"
        );
        const isFullyRefunded = approvedRefunds >= Number(details.total_amount);
        return {
          ...details,
          status: isVoided ? "voided" : isFullyRefunded ? "refunded" : details.status,
          adjustments: transactionAdjustments,
        };
      }),
    });
  } catch (error) {
    console.error("Transactions load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load transactions." });
  }
});

adminWorkspaceRouter.post("/transactions/:transactionId/adjustments", async (req, res) => {
  try {
    const access = await requirePosAdjustmentRequester(req, res);
    if (!access) return;

    const adjustmentType = req.body?.adjustmentType;
    const amount = Number(req.body?.amount);
    const reason = stringField(req.body?.reason, 500);
    if ((adjustmentType !== "refund" && adjustmentType !== "void")
      || !Number.isFinite(amount)
      || amount <= 0
      || Number(amount.toFixed(2)) !== amount
      || !reason) {
      res.status(400).json({ success: false, message: "Choose a refund or void amount and provide a reason." });
      return;
    }

    const requestPassword = typeof req.body?.password === "string" ? req.body.password : "";
    if (access.isAdmin && !await verifyAccountPassword(access.user.id, access.user.email ?? null, requestPassword)) {
      res.status(401).json({ success: false, message: "Administrator password verification failed." });
      return;
    }

    const { data: adjustment, error } = await access.supabase.rpc("request_lynq_pos_adjustment", {
      p_transaction_id: req.params.transactionId,
      p_adjustment_type: adjustmentType,
      p_amount: amount,
      p_reason: reason,
      p_requested_by: access.user.id,
    });
    if (error) {
      if (error.code === "P0001") {
        res.status(409).json({ success: false, message: error.message });
        return;
      }
      throw error;
    }

    const action = adjustmentType === "refund"
      ? "pos_transaction.refund_requested"
      : "pos_transaction.void_requested";
    await writeAuditLog(
      access.supabase,
      access.user.id,
      action,
      "pos_transaction_adjustment",
      adjustment.id,
      `Requested a ${adjustmentType} for transaction ${req.params.transactionId}.`,
      { transactionId: req.params.transactionId, amount, reason, adjustmentStatus: "pending" },
    );
    res.status(201).json({ success: true, adjustment });
  } catch (error) {
    console.error("POS adjustment request failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to request the refund or void." });
  }
});

adminWorkspaceRouter.patch("/transaction-adjustments/:adjustmentId/:decision", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const decision = req.params.decision;
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (decision !== "approve" && decision !== "reject") {
      res.status(400).json({ success: false, message: "Choose approve or reject for this adjustment." });
      return;
    }
    if (!await verifyAccountPassword(access.user.id, access.user.email ?? null, password)) {
      res.status(401).json({ success: false, message: "Administrator password verification failed." });
      return;
    }

    const { data: adjustment, error } = await access.supabase.rpc("review_lynq_pos_adjustment", {
      p_adjustment_id: req.params.adjustmentId,
      p_decision: decision,
      p_reviewed_by: access.user.id,
    });
    if (error) {
      if (error.code === "P0001") {
        res.status(409).json({ success: false, message: error.message });
        return;
      }
      throw error;
    }

    const adjustmentType = adjustment.adjustment_type;
    await writeAuditLog(
      access.supabase,
      access.user.id,
      `pos_transaction.${adjustmentType}_${decision === "approve" ? "approved" : "rejected"}`,
      "pos_transaction_adjustment",
      adjustment.id,
      `${decision === "approve" ? "Approved" : "Rejected"} a ${adjustmentType} for transaction ${adjustment.transaction_id}.`,
      { transactionId: adjustment.transaction_id, amount: adjustment.amount, adjustmentStatus: adjustment.status },
    );
    res.json({ success: true, adjustment });
  } catch (error) {
    console.error("POS adjustment review failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to review the refund or void." });
  }
});

adminWorkspaceRouter.get("/transactions/:transactionId/messages", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;

    const { data: transaction, error: transactionError } = await access.supabase
      .from("pos_transactions")
      .select("queue_entry_id")
      .eq("id", req.params.transactionId)
      .maybeSingle();
    if (transactionError) throw transactionError;
    if (!transaction) {
      res.status(404).json({ success: false, message: "Transaction not found." });
      return;
    }
    if (!transaction.queue_entry_id) {
      res.json({ success: true, messages: [], waitEvidence: null });
      return;
    }

    const [{ data: messages, error }, { data: entry, error: entryError }] = await Promise.all([
      access.supabase
        .from("queue_sms_outbox")
        .select("id, milestone, status, attempts, created_at, sent_at")
        .eq("queue_entry_id", transaction.queue_entry_id)
        .order("created_at", { ascending: true }),
      access.supabase
        .from("queue_entries")
        .select("status, predicted_wait_min, actual_wait_min")
        .eq("id", transaction.queue_entry_id)
        .maybeSingle(),
    ]);
    if (entryError) throw entryError;
    if (error) console.error("Transaction SMS history lookup failed:", error);

    const outcome = entry ? {
      status: entry.status,
      predictedWaitMinutes: entry.predicted_wait_min === null ? null : Number(entry.predicted_wait_min),
      actualWaitMinutes: entry.actual_wait_min === null ? null : Number(entry.actual_wait_min),
    } : null;
    const [matched] = outcome ? getMatchedQueueWaitOutcomes([outcome]) : [];
    res.json({
      success: true,
      messages: messages ?? [],
      messageLogsUnavailable: Boolean(error),
      waitEvidence: outcome ? {
        predictedMinutes: outcome.predictedWaitMinutes,
        actualMinutes: outcome.actualWaitMinutes,
        absoluteErrorMinutes: matched ? Math.abs(Number(matched.predictedWaitMinutes) - Number(matched.actualWaitMinutes)) : null,
      } : null,
    });
  } catch (error) {
    console.error("Transaction message log load failed:", error);
    res.status(500).json({ success: false, message: "Unable to load this transaction's evidence." });
  }
});

adminWorkspaceRouter.get("/checkout-candidates", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const [{ data: entries, error }, { data: transactions, error: transactionsError }] = await Promise.all([
      access.supabase
        .from("queue_entries")
        .select("id, ticket_number, customer_name, contact_number, queue_entry_services ( id, status, price, services ( name ) )")
        .eq("status", "completed")
        .order("created_at", { ascending: false })
        .limit(500),
      access.supabase.from("pos_transactions").select("queue_entry_id"),
    ]);
    if (error) throw error;
    if (transactionsError) throw transactionsError;
    const checkedOut = new Set((transactions ?? []).map((transaction) => transaction.queue_entry_id));
    const candidates = (entries ?? [])
      .filter((entry) =>
        !checkedOut.has(entry.id)
        && (entry.queue_entry_services ?? []).length > 0
        && entry.queue_entry_services.every((item) => item.status === "completed")
      )
      .map((entry) => ({
        id: entry.id,
        ticketNumber: entry.ticket_number,
        customerName: entry.customer_name,
        contactNumber: entry.contact_number,
        services: (entry.queue_entry_services ?? []).map((item) => {
          const service = Array.isArray(item.services) ? item.services[0] : item.services;
          return { name: service?.name ?? "Service", price: Number(item.price) };
        }),
      }));
    res.json({ success: true, candidates });
  } catch (error) {
    console.error("Checkout ticket load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load completed tickets." });
  }
});

adminWorkspaceRouter.post("/transactions", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const queueEntryId = stringField(req.body?.queueEntryId, 64);
    const paymentMethod = req.body?.paymentMethod;
    const promotionId = typeof req.body?.promotionId === "string" ? req.body.promotionId : null;
    if (!queueEntryId || !PAYMENT_METHODS.includes(paymentMethod)) {
      res.status(400).json({ success: false, message: "Select a completed queue ticket and valid payment method." });
      return;
    }

    const { data: entry, error: entryError } = await access.supabase
      .from("queue_entries")
      .select("id, ticket_number, customer_name, contact_number, status, promo_code, original_price, discount_amount, final_price, queue_entry_services ( id, status, price, original_price, services ( name ) )")
      .eq("id", queueEntryId)
      .maybeSingle();
    if (entryError) throw entryError;
    if (!entry) {
      res.status(404).json({ success: false, message: "Queue ticket not found." });
      return;
    }
    if (entry.status !== "completed"
      || !(entry.queue_entry_services ?? []).length
      || !(entry.queue_entry_services ?? []).every((item) => item.status === "completed")) {
      res.status(409).json({ success: false, message: "Only fully completed queue visits can be checked out." });
      return;
    }
    if (entry.promo_code && promotionId) {
      res.status(409).json({ success: false, message: "This ticket already has a promo code applied. Remove the additional promotion to avoid a second discount." });
      return;
    }

    const existing = await access.supabase.from("pos_transactions").select("id").eq("queue_entry_id", queueEntryId).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) {
      res.status(409).json({ success: false, message: "This ticket has already been checked out." });
      return;
    }

    const discountedSubtotal = (entry.queue_entry_services ?? []).reduce((sum, item) => sum + Number(item.price || 0), 0);
    const subtotal = entry.promo_code
      ? Number(entry.original_price ?? discountedSubtotal)
      : discountedSubtotal;
    let discountAmount = entry.promo_code ? Number(entry.discount_amount ?? 0) : 0;
    if (promotionId) {
      const { data: promotion, error: promotionError } = await access.supabase
        .from("promotions")
        .select("discount_type, discount_value")
        .eq("id", promotionId)
        .eq("is_active", true)
        .lte("start_date", new Date().toISOString())
        .gte("end_date", new Date().toISOString())
        .maybeSingle();
      if (promotionError) throw promotionError;
      if (!promotion) {
        res.status(400).json({ success: false, message: "That promotion is not currently active." });
        return;
      }
      discountAmount = promotion.discount_type === "percentage"
        ? subtotal * Number(promotion.discount_value) / 100
        : Number(promotion.discount_value);
      discountAmount = Math.min(subtotal, Math.round(discountAmount * 100) / 100);
    }

    const transaction = {
      queue_entry_id: entry.id,
      ticket_number: entry.ticket_number,
      customer_name: entry.customer_name,
      contact_number: entry.contact_number,
      subtotal,
      discount_amount: discountAmount,
      total_amount: entry.promo_code
        ? Number(entry.final_price ?? subtotal - discountAmount)
        : subtotal - discountAmount,
      payment_method: paymentMethod,
    };
    const items = (entry.queue_entry_services ?? []).map((item) => {
      const service = Array.isArray(item.services) ? item.services[0] : item.services;
      const price = Number(entry.promo_code ? (item.original_price ?? item.price) : item.price);
      return {
        service_name: service?.name ?? "Service",
        quantity: 1,
        unit_price: price,
        line_total: price,
      };
    });
    const { data: recordedTransaction, error: transactionError } = await access.supabase.rpc(
      "record_lynq_pos_transaction",
      { p_transaction: transaction, p_items: items }
    );
    if (transactionError?.code === "23505") {
      res.status(409).json({ success: false, message: "This ticket has already been checked out." });
      return;
    }
    if (transactionError) throw transactionError;
    await writeAuditLog(access.supabase, access.user.id, "pos_transaction.recorded", "pos_transaction", recordedTransaction.id, `Recorded payment for ticket #${entry.ticket_number}.`, { ticketNumber: entry.ticket_number, totalAmount: transaction.total_amount, paymentMethod });
    res.status(201).json({ success: true, transaction: recordedTransaction });
  } catch (error) {
    console.error("POS checkout failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to complete checkout." });
  }
});

adminWorkspaceRouter.get("/reports", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const reportType = typeof req.query.type === "string" ? req.query.type : "overview";
    if (!isAdminReportType(reportType)) {
      res.status(400).json({ success: false, message: "Choose a supported report type." });
      return;
    }
    const from = typeof req.query.from === "string" ? new Date(req.query.from) : new Date(Date.now() - 30 * 86400000);
    const to = typeof req.query.to === "string" ? new Date(req.query.to) : new Date();
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
      res.status(400).json({ success: false, message: "Choose a valid report date range." });
      return;
    }
    const [{ data: transactions, error: transactionsError }, { data: visits, error: visitsError }] = await Promise.all([
      access.supabase.from("pos_transactions")
        .select("id, queue_entry_id, total_amount, discount_amount, payment_method, created_at")
        .eq("status", "paid")
        .gte("created_at", from.toISOString())
        .lt("created_at", to.toISOString())
        .order("created_at", { ascending: true })
        .limit(10000),
      access.supabase.from("queue_entries")
        .select("id, ticket_number, customer_name, status, arrival_type, created_at, queue_entry_services ( status, started_at, service_started_at, completed_at, services ( name ) )")
        .gte("created_at", from.toISOString())
        .lt("created_at", to.toISOString())
        .limit(10000),
    ]);
    if (transactionsError) throw transactionsError;
    if (visitsError) throw visitsError;
    const transactionRows = transactions ?? [];
    const adjustmentsByTransaction = new Map<string, { adjustment_type: string; amount: number; status: string }[]>();
    if (transactionRows.length > 0) {
      const { data: adjustments, error: adjustmentsError } = await access.supabase
        .from("pos_transaction_adjustments")
        .select("transaction_id, adjustment_type, amount, status")
        .in("transaction_id", transactionRows.map((transaction) => transaction.id));
      if (adjustmentsError && !isMissingAdjustmentRelation(adjustmentsError)) throw adjustmentsError;
      for (const adjustment of adjustments ?? []) {
        const existing = adjustmentsByTransaction.get(adjustment.transaction_id) ?? [];
        existing.push(adjustment);
        adjustmentsByTransaction.set(adjustment.transaction_id, existing);
      }
    }
    const reportTransactions = transactionRows.map((transaction) => ({
      ...transaction,
      adjustments: adjustmentsByTransaction.get(transaction.id) ?? [],
    }));
    const report = buildAdminReport(
      reportType,
      from.toISOString(),
      to.toISOString(),
      visits ?? [],
      reportTransactions,
    );
    res.json({ success: true, report });
  } catch (error) {
    console.error("Admin report load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load report." });
  }
});

adminWorkspaceRouter.post("/backup", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const password = req.body?.password;
    if (typeof password !== "string" || password.length === 0 || password.length > 1024) {
      res.status(400).json({ success: false, message: "Enter your administrator password to create a backup." });
      return;
    }
    if (!await verifyAccountPassword(access.user.id, access.user.email ?? null, password)) {
      res.status(401).json({ success: false, message: "Password verification failed. Check your password and try again." });
      return;
    }
    const tables = [
      "customer_records",
      "customer_tags",
      "customer_tag_assignments",
      "promotions",
      "pos_transactions",
      "pos_transaction_items",
    ] as const;
    const responses = await Promise.all(tables.map((table) =>
      access.supabase.from(table).select("*").range(0, 49999)
    ));
    const failed = responses.find((response) => response.error);
    if (failed?.error) throw failed.error;
    const payload = Object.fromEntries(tables.map((table, index) => [table, responses[index].data ?? []]));
    const recordCounts = Object.fromEntries(tables.map((table) => [table, (payload[table] as unknown[]).length]));
    const { error: auditError } = await access.supabase.from("admin_backup_log").insert({
      action: "export",
      created_by: access.user.id,
      record_counts: recordCounts,
    });
    if (auditError) throw auditError;
    await writeAuditLog(access.supabase, access.user.id, "backup.exported", "admin_backup", null, "Exported an admin data backup.", recordCounts);
    res.json({
      success: true,
      backup: { format: BACKUP_FORMAT, exportedAt: new Date().toISOString(), recordCounts, ...payload },
    });
  } catch (error) {
    console.error("Admin data export failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to export admin data." });
  }
});

adminWorkspaceRouter.get("/backup/status", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    res.json({ success: true, schedule: getScheduledBackupStatus() });
  } catch (error) {
    console.error("Backup schedule status load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load backup schedule status." });
  }
});

adminWorkspaceRouter.get("/backup/files", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    res.json({ success: true, ...(await listScheduledAdminBackups()) });
  } catch (error) {
    console.error("Scheduled backup file list failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to list scheduled backups." });
  }
});

adminWorkspaceRouter.get("/backup/files/:fileName", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const fileName = req.params.fileName;
    const filePath = await getScheduledAdminBackupPath(fileName);
    if (!filePath) {
      res.status(404).json({ success: false, message: "The requested scheduled backup was not found." });
      return;
    }
    res.download(filePath, fileName, (error) => {
      if (!error) return;
      console.error("Scheduled backup download failed:", error);
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: "Unable to download the scheduled backup." });
      }
    });
  } catch (error) {
    console.error("Scheduled backup download failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to download the scheduled backup." });
  }
});

adminWorkspaceRouter.get("/backup/history", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const { data, error } = await access.supabase
      .from("admin_backup_log")
      .select("id, action, record_counts, created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    res.json({ success: true, history: data });
  } catch (error) {
    console.error("Backup history load failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to load backup history." });
  }
});

adminWorkspaceRouter.post("/backup/restore", async (req, res) => {
  try {
    const access = await requireAdmin(req, res);
    if (!access) return;
    const payload = req.body?.backup;
    if (!payload || payload.format !== BACKUP_FORMAT || Buffer.byteLength(JSON.stringify(payload), "utf8") > 20_000_000) {
      res.status(400).json({ success: false, message: "Select a valid LynQ admin-data backup under 20 MB." });
      return;
    }
    const { data, error } = await access.supabase.rpc("restore_lynq_admin_backup", { p_payload: payload });
    if (error) throw error;
    const { error: auditError } = await access.supabase.from("admin_backup_log").insert({
      action: "restore",
      created_by: access.user.id,
      record_counts: data,
    });
    if (auditError) throw auditError;
    await writeAuditLog(access.supabase, access.user.id, "backup.restored", "admin_backup", null, "Restored an admin data backup.", data);
    res.json({ success: true, recordCounts: data });
  } catch (error) {
    console.error("Admin data restore failed:", error);
    res.status(500).json({ success: false, message: error instanceof Error ? error.message : "Unable to restore admin data." });
  }
});
