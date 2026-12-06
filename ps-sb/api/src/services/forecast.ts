import { getSupabase, getSupabaseAdmin } from "../lib/supabase.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceLane } from "./queueRules.js";
import { loadUnavailableStaffIds } from "./staffAvailability.js";
import { trainDemandForecast, type DemandTrainingSummary } from "./demandForecast.js";
import { isMlrModel, OPERATIONAL_MLR_FEATURES, predictForecastWait, type MlrModel } from "./forecastTraining.js";
import {
  estimateWaitFromWorkload,
  resolveServiceDurationFallback,
} from "./ewt.js";
import { hasStaffRole, staffHasServiceLane } from "./staffRoles.js";

type ForecastSource = "supabase_rpc" | "application_fallback" | "mlr_model";

export interface HourlyForecast {
  hour: number;
  movingAverage: number;
  hybrid: number;
}

export interface HybridForecast {
  method: "hybrid_ma_mlr";
  source: ForecastSource;
  hourly: HourlyForecast[];
  demandModel: DemandTrainingSummary;
  ewtMinutes: number;
  waitingCount: number;
  remainingMinutes: number;
  activeStaff: number;
  crowdAlert: boolean;
}

function round(value: number, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function nonNegativeMinutes(value: unknown): number | null {
  const minutes = typeof value === "number" ? value : Number(value);
  return Number.isFinite(minutes) && minutes >= 0 ? minutes : null;
}

let lastMlrWarning: string | null = null;

function warnMlrFallback(message: string) {
  if (lastMlrWarning === message) return;
  lastMlrWarning = message;
  console.warn(message);
}

async function loadActiveMlrModel(): Promise<{ id: string; model: MlrModel } | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("mlr_models")
    .select("id, model, mae_test, baseline_mae")
    .eq("active", true)
    .maybeSingle();
  if (error) {
    if (error.code === "PGRST205" || error.code === "42P01") {
      warnMlrFallback("MLR wait-time model is unavailable. Apply the forecast training migration to enable it.");
      return null;
    }
    throw new Error(`Unable to load the active MLR wait-time model: ${error.message}`);
  }
  if (!data) return null;
  if (!isMlrModel(data.model) || !data.model.features.every((feature) => OPERATIONAL_MLR_FEATURES.some((supported) => supported === feature))) {
    warnMlrFallback("The active MLR wait-time model has an invalid feature schema; using the existing wait estimate.");
    return null;
  }
  const mae = Number(data.mae_test);
  const baselineMae = Number(data.baseline_mae);
  if (!Number.isFinite(mae) || !Number.isFinite(baselineMae) || mae >= baselineMae) {
    warnMlrFallback("The active MLR model did not beat its holdout baseline; using the existing wait estimate.");
    return null;
  }
  lastMlrWarning = null;
  return { id: data.id, model: data.model };
}

export function movingAverage(values: number[], window: number) {
  const safeWindow = Math.max(1, Math.floor(window));
  return values.map((_, index) => {
    const start = Math.max(0, index - safeWindow + 1);
    const slice = values.slice(start, index + 1);
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  });
}

function emptyHourly(): HourlyForecast[] {
  return Array.from({ length: 11 }, (_, i) => {
    const hour = 9 + i;
    return {
      hour,
      movingAverage: 0,
      hybrid: 0,
    };
  });
}

function summarizeQueueWideWorkload(
  queueRows: { estimated_duration: number | null; status: string }[],
  staffRows: { id: string }[],
  unavailableStaffIds: Set<string>,
  mlrWaitMinutes: number | null = null,
) {
  const remainingMinutes = queueRows.reduce(
    (sum, row) => sum + resolveServiceDurationFallback(row.estimated_duration, null),
    0,
  );
  const waitingCount = queueRows.filter((row) => row.status === "waiting").length;
  const activeStaff = staffRows.filter((staff) => !unavailableStaffIds.has(staff.id)).length;
  return {
    remainingMinutes,
    waitingCount,
    activeStaff,
    ewtMinutes: round(
      estimateWaitFromWorkload(remainingMinutes, activeStaff, mlrWaitMinutes),
      1,
    ),
  };
}

async function loadQueueWideWorkload(supabase: SupabaseClient, unavailableStaffIds: Set<string>) {
  const [queueRes, staffRes] = await Promise.all([
    supabase
      .from("queue_entries")
      .select("estimated_duration, status")
      .in("status", ["waiting", "in_service"]),
    supabase
      .from("profiles")
      .select("id")
      .eq("account_role", "staff")
      .eq("is_active", true),
  ]);
  if (queueRes.error) throw new Error(queueRes.error.message);
  if (staffRes.error) throw new Error(staffRes.error.message);
  return summarizeQueueWideWorkload(queueRes.data ?? [], staffRes.data ?? [], unavailableStaffIds);
}

async function computeLocalForecast(
  crowdThreshold: number,
  supabase: SupabaseClient,
  forecastDate: string,
): Promise<HybridForecast> {
  const forecastDayStart = new Date(`${forecastDate}T00:00:00+08:00`);
  const since = new Date(forecastDayStart.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();

  const [historyRes, waitingRes, staffRes, availability, activeModel] = await Promise.all([
    supabase
      .from("queue_entries")
      .select("created_at, estimated_duration, status")
      .gte("created_at", since),
    supabase
      .from("queue_entries")
      .select("estimated_duration, status")
      .in("status", ["waiting", "in_service"]),
    supabase
      .from("profiles")
      .select("id")
      .eq("account_role", "staff")
      .eq("is_active", true),
    loadUnavailableStaffIds(getSupabaseAdmin()),
    loadActiveMlrModel(),
  ]);

  if (historyRes.error) throw new Error(historyRes.error.message);
  if (waitingRes.error) throw new Error(waitingRes.error.message);
  if (staffRes.error) throw new Error(staffRes.error.message);

  const demandForecast = trainDemandForecast(historyRes.data ?? [], forecastDate);

  const waitingCount = (waitingRes.data ?? []).filter((row) => row.status === "waiting").length;
  const remainingMinutes = (waitingRes.data ?? []).reduce(
    (sum, row) => sum + Number(row.estimated_duration || 0),
    0,
  );
  const mlrWaitMinutes = activeModel
    ? predictForecastWait(activeModel.model, {
      ma5: waitingCount > 0 ? remainingMinutes / waitingCount : 30,
      queue_length: waitingCount,
      arrival_rate: 0,
      hour_of_day: Number(new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Manila",
        hour: "2-digit",
        hourCycle: "h23",
      }).format(new Date())),
      walk_in: 1,
    })
    : null;

  const queueWorkload = summarizeQueueWideWorkload(
    waitingRes.data ?? [],
    staffRes.data ?? [],
    availability.staffIds,
    mlrWaitMinutes,
  );

  return {
    method: "hybrid_ma_mlr",
    source: activeModel ? "mlr_model" : "application_fallback",
    hourly: demandForecast.hourly,
    demandModel: demandForecast.summary,
    ...queueWorkload,
    crowdAlert: queueWorkload.waitingCount >= crowdThreshold,
  };
}

export async function computeHybridForecast(
  crowdThreshold: number,
  supabase: SupabaseClient = getSupabase(),
  forecastDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date()),
): Promise<HybridForecast> {
  // Use the application implementation for the separate demand and wait models,
  // rather than a database RPC formula that may still use simple linear regression.
  return computeLocalForecast(crowdThreshold, supabase, forecastDate);
}

type EntryWaitEstimate = {
  ewtMinutes: number | null;
  source: "application_fallback" | "mlr_model" | "unavailable";
  peopleAhead?: number;
  reason?: "no_eligible_staff";
};

const entryWaitCache = new Map<string, { expiresAt: number; value: EntryWaitEstimate }>();

export async function estimateEntryWait(entryId: string) {
  const cached = entryWaitCache.get(entryId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const value = await estimateEntryWaitUncached(entryId);
  entryWaitCache.set(entryId, { expiresAt: Date.now() + 5_000, value });
  return value;
}

async function estimateEntryWaitUncached(entryId: string) {
  const supabase = getSupabaseAdmin();
  const [activeModel, availability] = await Promise.all([
    loadActiveMlrModel(),
    loadUnavailableStaffIds(getSupabaseAdmin()),
  ]);

  const { data: target, error: targetError } = await supabase
    .from("queue_entries")
    .select("id, status, position, arrival_type, preferred_staff_id")
    .eq("id", entryId)
    .maybeSingle();

  if (targetError) throw new Error(targetError.message);
  if (!target) throw new Error("Queue entry not found.");
  if (target.status !== "waiting") {
    return { ewtMinutes: 0, source: "application_fallback" as const };
  }

  // NOTE: staff_role_catalog is no longer queried here.
  // Staff role tags determine which service lanes contribute capacity.
  const [entriesRes, serviceItemsRes, historyRes, staffRes, stationsRes, arrivalRateRes] = await Promise.all([
    supabase
      .from("queue_entries")
      .select("id, status, position, created_at, arrival_type, preferred_staff_id")
      .in("status", ["waiting", "in_service"]),
    supabase
      .from("queue_entry_services")
      .select("queue_entry_id, service_id, estimated_duration, status, started_at, preferred_staff_id, services ( name, category, duration_minutes )")
      .in("status", ["pending", "in_service"]),
    supabase
      .from("queue_entry_services")
      .select("service_id, started_at, completed_at")
      .eq("status", "completed")
      .not("started_at", "is", null)
      .not("completed_at", "is", null)
      .order("completed_at", { ascending: false })
      .limit(5000),
    supabase
      .from("profiles")
      .select("id, staff_role")
      .eq("account_role", "staff")
      .eq("is_active", true),
    supabase
      .from("stations")
      .select("category")
      .eq("is_active", true)
      .eq("is_out_of_service", false),
    activeModel
      ? supabase
        .from("queue_entries")
        .select("id", { count: "exact", head: true })
        .gte("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString())
        .neq("status", "cancelled")
      : Promise.resolve({ data: null, error: null, count: null }),
  ]);

  for (const result of [entriesRes, serviceItemsRes, historyRes, staffRes, stationsRes, arrivalRateRes]) {
    if (result.error) throw new Error(result.error.message);
  }

  const activeEntries = new Map((entriesRes.data ?? []).map((entry) => [entry.id, entry]));
  const historyByService = new Map<string, number[]>();
  for (const row of historyRes.data ?? []) {
    if (!row.service_id || !row.started_at || !row.completed_at) continue;
    const minutes = (Date.parse(row.completed_at) - Date.parse(row.started_at)) / 60_000;
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 720) continue;
    const values = historyByService.get(row.service_id) ?? [];
    values.push(minutes);
    historyByService.set(row.service_id, values);
  }
  for (const history of historyByService.values()) history.reverse();

  const targetServices: {
    serviceId: string;
    category: string;
    preferredStaffId: string | null;
    fallbackMinutes: number;
  }[] = [];
  const targetLanes = new Map<string, string>();
  for (const item of serviceItemsRes.data ?? []) {
    if (item.queue_entry_id !== target.id) continue;
    const service = Array.isArray(item.services) ? item.services[0] : item.services;
    if (!service?.category || !item.service_id) continue;
    targetLanes.set(serviceLane(service.category), service.category);
    targetServices.push({
      serviceId: item.service_id,
      category: service.category,
      preferredStaffId: item.preferred_staff_id,
      fallbackMinutes: resolveServiceDurationFallback(item.estimated_duration, service.duration_minutes),
    });
  }

  const laneWorkload = new Map<string, number>();
  for (const item of serviceItemsRes.data ?? []) {
    const parent = activeEntries.get(item.queue_entry_id);
    if (!parent) continue;
    const isAhead = item.queue_entry_id !== target.id
      && (parent.status === "in_service"
        || (parent.status === "waiting"
          && (target.position === null
            || (parent.position !== null && parent.position < target.position))));
    if (!isAhead) continue;

    const service = Array.isArray(item.services) ? item.services[0] : item.services;
    const lane = serviceLane(service?.category);
    if (!targetLanes.has(lane)) continue;

    const history = historyByService.get(item.service_id) ?? [];
    const fallbackMinutes = resolveServiceDurationFallback(item.estimated_duration, service?.duration_minutes);
    const serviceMinutes = estimateFromServiceHistory(history, fallbackMinutes);
    const startedAt = item.started_at ? Date.parse(item.started_at) : Number.NaN;
    const elapsedMinutes = item.status === "in_service" && Number.isFinite(startedAt)
      ? Math.max(0, (Date.now() - startedAt) / 60_000)
      : 0;
    laneWorkload.set(lane, (laneWorkload.get(lane) ?? 0) + Math.max(0, serviceMinutes - elapsedMinutes));
  }

  let ewtMinutes = 0;
  for (const [lane, category] of targetLanes) {
    const eligibleLane = serviceLane(category);
    const eligibleStaff = (staffRes.data ?? []).filter(
      (member) => !availability.staffIds.has(member.id)
        && staffHasServiceLane(member.staff_role, eligibleLane)
    ).length;
    const activeStations = (stationsRes.data ?? []).filter((station) => serviceLane(station.category) === lane).length;
    if (eligibleStaff === 0) {
      return { ewtMinutes: null, source: "unavailable" as const, reason: "no_eligible_staff" as const };
    }
    const capacity = Math.max(1, Math.min(
      Math.max(eligibleStaff, 1),
      activeStations > 0 ? activeStations : Math.max(eligibleStaff, 1)
    ));
    ewtMinutes = Math.max(
      ewtMinutes,
      estimateWaitFromWorkload(laneWorkload.get(lane) ?? 0, capacity),
    );
  }

  const peopleAhead = [...activeEntries.values()].filter((entry) =>
    entry.id !== target.id
    && entry.status === "waiting"
    && (target.position === null
      || (entry.position !== null && entry.position < target.position))
  ).length;
  const modelPredictions = activeModel
    ? targetServices.map((service) => {
      const history = historyByService.get(service.serviceId) ?? [];
      const recentDurations = history.slice(-5);
      const ma5 = recentDurations.length
        ? recentDurations.reduce((sum, duration) => sum + duration, 0) / recentDurations.length
        : service.fallbackMinutes;
      return predictForecastWait(activeModel.model, {
        ma5,
        queue_length: peopleAhead,
        arrival_rate: arrivalRateRes.count ?? 0,
        hour_of_day: Number(new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Manila",
          hour: "2-digit",
          hourCycle: "h23",
        }).format(new Date())),
        stylist_request: Number(Boolean(service.preferredStaffId || target.preferred_staff_id)),
        walk_in: Number(target.arrival_type === "walk_in"),
      });
    }).map(nonNegativeMinutes).filter((minutes): minutes is number => minutes !== null)
    : [];
  const mlrWait = modelPredictions.length ? Math.max(...modelPredictions) : null;
  const estimate = estimateWaitFromWorkload(ewtMinutes, 1, mlrWait);
  const ewtMinutesResult = nonNegativeMinutes(estimate);

  return {
    ewtMinutes: ewtMinutesResult === null ? null : round(ewtMinutesResult, 1),
    source: ewtMinutesResult === null
      ? "unavailable" as const
      : mlrWait === null ? "application_fallback" as const : "mlr_model" as const,
    peopleAhead,
  };
}

export class WaitQuoteInputError extends Error {}

export async function estimateQueueWaitQuote(
  requestedServices: { serviceId: string; preferredStaffId: string | null }[],
  arrivalType: "walk_in" | "appointment",
) {
  const supabase = getSupabaseAdmin();
  const [activeModel, availability] = await Promise.all([
    loadActiveMlrModel(),
    loadUnavailableStaffIds(getSupabaseAdmin()),
  ]);
  const serviceIds = [...new Set(requestedServices.map(({ serviceId }) => serviceId))];
  const [
    targetServicesRes,
    entriesRes,
    serviceItemsRes,
    historyRes,
    staffRes,
    stationsRes,
    arrivalRateRes,
  ] = await Promise.all([
    supabase
      .from("services")
      .select("id, category, duration_minutes, is_visible, is_available")
      .in("id", serviceIds),
    supabase
      .from("queue_entries")
      .select("id, status, position, arrival_type, preferred_staff_id")
      .in("status", ["waiting", "in_service"]),
    supabase
      .from("queue_entry_services")
      .select("queue_entry_id, service_id, estimated_duration, status, started_at, preferred_staff_id, assigned_staff_id, services ( name, category, duration_minutes )")
      .in("status", ["pending", "in_service"]),
    supabase
      .from("queue_entry_services")
      .select("service_id, started_at, completed_at")
      .eq("status", "completed")
      .not("started_at", "is", null)
      .not("completed_at", "is", null)
      .order("completed_at", { ascending: false })
      .limit(5000),
    supabase
      .from("profiles")
      .select("id, account_role, staff_role")
      .in("account_role", ["staff", "admin"])
      .eq("is_active", true),
    supabase
      .from("stations")
      .select("category")
      .eq("is_active", true)
      .eq("is_out_of_service", false),
    activeModel
      ? supabase
        .from("queue_entries")
        .select("id", { count: "exact", head: true })
        .gte("created_at", new Date(Date.now() - 60 * 60 * 1000).toISOString())
        .neq("status", "cancelled")
      : Promise.resolve({ data: null, error: null, count: null }),
  ]);

  for (const result of [targetServicesRes, entriesRes, serviceItemsRes, historyRes, staffRes, stationsRes, arrivalRateRes]) {
    if (result.error) throw new Error(result.error.message);
  }

  const servicesById = new Map((targetServicesRes.data ?? []).map((service) => [service.id, service]));
  const targetServices = requestedServices.map((requested) => {
    const service = servicesById.get(requested.serviceId);
    if (!service || !service.is_visible || !service.is_available) {
      throw new WaitQuoteInputError("One or more selected services are no longer available.");
    }
    return {
      serviceId: service.id,
      category: service.category ?? "",
      preferredStaffId: requested.preferredStaffId,
      fallbackMinutes: nonNegativeMinutes(service.duration_minutes) ?? 0,
    };
  });
  const targetLanes = new Map(targetServices.map((service) => [
    serviceLane(service.category),
    service.category,
  ]));
  const activeEntries = new Map((entriesRes.data ?? []).map((entry) => [entry.id, entry]));
  const historyByService = new Map<string, number[]>();
  for (const row of historyRes.data ?? []) {
    if (!row.service_id || !row.started_at || !row.completed_at) continue;
    const minutes = (Date.parse(row.completed_at) - Date.parse(row.started_at)) / 60_000;
    if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 720) continue;
    const values = historyByService.get(row.service_id) ?? [];
    values.push(minutes);
    historyByService.set(row.service_id, values);
  }
  for (const history of historyByService.values()) history.reverse();

  const laneWorkload = new Map<string, number>();
  const unassignedLaneWorkload = new Map<string, number>();
  const laneStaffWorkload = new Map<string, number>();
  for (const item of serviceItemsRes.data ?? []) {
    const parent = activeEntries.get(item.queue_entry_id);
    if (!parent || !["waiting", "in_service"].includes(parent.status)) continue;

    const service = Array.isArray(item.services) ? item.services[0] : item.services;
    const lane = serviceLane(service?.category);
    if (!targetLanes.has(lane)) continue;

    const history = historyByService.get(item.service_id) ?? [];
    const fallbackMinutes = resolveServiceDurationFallback(item.estimated_duration, service?.duration_minutes);
    const serviceMinutes = estimateFromServiceHistory(history, fallbackMinutes);
    const startedAt = item.started_at ? Date.parse(item.started_at) : Number.NaN;
    const elapsedMinutes = item.status === "in_service" && Number.isFinite(startedAt)
      ? Math.max(0, (Date.now() - startedAt) / 60_000)
      : 0;
    const remainingMinutes = Math.max(0, serviceMinutes - elapsedMinutes);
    laneWorkload.set(lane, (laneWorkload.get(lane) ?? 0) + remainingMinutes);
    const responsibleStaffId = item.assigned_staff_id ?? item.preferred_staff_id;
    if (responsibleStaffId) {
      const key = `${lane}:${responsibleStaffId}`;
      laneStaffWorkload.set(key, (laneStaffWorkload.get(key) ?? 0) + remainingMinutes);
    } else {
      unassignedLaneWorkload.set(lane, (unassignedLaneWorkload.get(lane) ?? 0) + remainingMinutes);
    }
  }

  let ewtMinutes = 0;
  const staffById = new Map((staffRes.data ?? []).map((staff) => [staff.id, staff]));
  for (const service of targetServices) {
    const lane = serviceLane(service.category);
    const category = service.category;
    const eligibleLane = serviceLane(category);
    const eligibleStaff = (staffRes.data ?? []).filter(
      (member) => !availability.staffIds.has(member.id)
        && (member.account_role === "staff" || hasStaffRole(member.staff_role, "hairstylist"))
        && staffHasServiceLane(member.staff_role, eligibleLane)
    ).length;
    const activeStations = (stationsRes.data ?? []).filter((station) => serviceLane(station.category) === lane).length;
    if (eligibleStaff === 0) {
      return { ewtMinutes: null, source: "unavailable" as const, reason: "no_eligible_staff" as const };
    }
    const capacity = Math.max(1, Math.min(
      Math.max(eligibleStaff, 1),
      activeStations > 0 ? activeStations : Math.max(eligibleStaff, 1)
    ));
    let serviceWait = estimateWaitFromWorkload(laneWorkload.get(lane) ?? 0, capacity);
    if (service.preferredStaffId) {
      const preferredStaff = staffById.get(service.preferredStaffId);
      if (!preferredStaff
        || availability.staffIds.has(preferredStaff.id)
        || !staffHasServiceLane(preferredStaff.staff_role, eligibleLane)) {
        throw new WaitQuoteInputError("The selected staff member is no longer available for that service.");
      }
      const preferredStaffLoad = laneStaffWorkload.get(`${lane}:${service.preferredStaffId}`) ?? 0;
      const sharedLaneLoad = unassignedLaneWorkload.get(lane) ?? 0;
      serviceWait = estimateWaitFromWorkload(preferredStaffLoad, 1)
        + estimateWaitFromWorkload(sharedLaneLoad, capacity);
    }
    ewtMinutes = Math.max(ewtMinutes, serviceWait);
  }

  const peopleAhead = (entriesRes.data ?? []).filter((entry) => entry.status === "waiting").length;
  const modelPredictions = activeModel
    ? targetServices.map((service) => {
      const history = historyByService.get(service.serviceId) ?? [];
      const recentDurations = history.slice(-5);
      const ma5 = recentDurations.length
        ? recentDurations.reduce((sum, duration) => sum + duration, 0) / recentDurations.length
        : service.fallbackMinutes;
      return predictForecastWait(activeModel.model, {
        ma5,
        queue_length: peopleAhead,
        arrival_rate: arrivalRateRes.count ?? 0,
        hour_of_day: Number(new Intl.DateTimeFormat("en-US", {
          timeZone: "Asia/Manila",
          hour: "2-digit",
          hourCycle: "h23",
        }).format(new Date())),
        stylist_request: Number(Boolean(service.preferredStaffId)),
        walk_in: Number(arrivalType === "walk_in"),
      });
    }).map(nonNegativeMinutes).filter((minutes): minutes is number => minutes !== null)
    : [];
  const mlrWait = modelPredictions.length ? Math.max(...modelPredictions) : null;
  const estimate = estimateWaitFromWorkload(ewtMinutes, 1, mlrWait);
  const ewtMinutesResult = nonNegativeMinutes(estimate);

  return {
    ewtMinutes: ewtMinutesResult === null ? null : round(ewtMinutesResult, 1),
    workloadWaitMinutes: round(ewtMinutes, 1),
    modelId: mlrWait === null ? null : activeModel?.id ?? null,
    source: ewtMinutesResult === null
      ? "unavailable" as const
      : mlrWait === null ? "application_fallback" as const : "mlr_model" as const,
  };
}

function estimateFromServiceHistory(history: number[], fallbackMinutes: number) {
  if (history.length === 0) return Math.max(fallbackMinutes, 0);

  const candidates = [3, 5, 10, 20, 50];
  let selectedWindow = history.length;
  let bestMae = Number.POSITIVE_INFINITY;

  for (const window of candidates) {
    const errors: number[] = [];
    for (let index = 3; index < history.length; index += 1) {
      const previous = history.slice(Math.max(0, index - window), index);
      if (previous.length === 0) continue;
      const predicted = previous.reduce((sum, value) => sum + value, 0) / previous.length;
      errors.push(Math.abs(history[index] - predicted));
    }

    const mae = errors.length >= 5
      ? errors.reduce((sum, error) => sum + error, 0) / errors.length
      : Number.POSITIVE_INFINITY;
    if (mae < bestMae) {
      bestMae = mae;
      selectedWindow = window;
    }
  }

  const selectedHistory = history.slice(-selectedWindow);
  return selectedHistory.reduce((sum, value) => sum + value, 0) / selectedHistory.length;
}

export async function persistForecastLog(forecast: HybridForecast) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("forecast_logs").insert({
    method: forecast.method,
    source: forecast.source,
    ewt_minutes: forecast.ewtMinutes,
    waiting_count: forecast.waitingCount,
    payload: forecast,
  });
  if (error) {
    console.warn("forecast_logs insert skipped:", error.message);
  }
}
