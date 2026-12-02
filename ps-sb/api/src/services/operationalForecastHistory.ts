import type { ForecastTrainingRow } from "./forecastTraining.js";

interface OperationalServiceItem {
  status: string;
  service_started_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  preferred_staff_id?: string | null;
  services?: { name?: string | null } | { name?: string | null }[] | null;
}

export interface OperationalQueueEntry {
  id: string;
  status: string;
  created_at: string;
  actual_wait_min: number | null;
  arrival_type: string | null;
  preferred_staff_id: string | null;
  queue_entry_services: OperationalServiceItem[] | null;
}

function upperBound(sortedValues: number[], value: number) {
  let low = 0;
  let high = sortedValues.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sortedValues[middle] <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

function serviceName(item: OperationalServiceItem) {
  const service = Array.isArray(item.services) ? item.services[0] : item.services;
  return typeof service?.name === "string" ? service.name.trim() : "";
}

function manilaHour(value: number) {
  return Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date(value)));
}

export function buildOperationalForecastRows(
  entries: OperationalQueueEntry[],
): ForecastTrainingRow[] {
  const arrivals = entries
    .filter((entry) => entry.status !== "cancelled")
    .map((entry) => Date.parse(entry.created_at))
    .filter(Number.isFinite)
    .sort((left, right) => left - right);

  const completedVisits = entries.flatMap((entry) => {
    if (entry.status !== "completed") return [];
    const createdAt = Date.parse(entry.created_at);
    if (!Number.isFinite(createdAt)) return [];

    const firstCompletedService = (entry.queue_entry_services ?? [])
      .filter((item) => item.status === "completed")
      .map((item) => ({
        item,
        startedAt: Date.parse(item.service_started_at ?? item.started_at ?? ""),
        endedAt: Date.parse(item.completed_at ?? ""),
        name: serviceName(item),
      }))
      .filter((service) => service.name
        && Number.isFinite(service.startedAt)
        && Number.isFinite(service.endedAt)
        && service.endedAt > service.startedAt)
      .sort((left, right) => left.startedAt - right.startedAt)[0];

    return firstCompletedService ? [{
      entry,
      createdAt,
      service: firstCompletedService,
    }] : [];
  });

  const completedArrivals = completedVisits
    .map((visit) => visit.createdAt)
    .sort((left, right) => left - right);
  const firstServiceStarts = completedVisits
    .map((visit) => visit.service.startedAt)
    .sort((left, right) => left - right);

  return completedVisits.flatMap(({ entry, createdAt, service }) => {
    const durationMinutes = (service.endedAt - service.startedAt) / 60_000;
    const measuredWait = entry.actual_wait_min === null ? Number.NaN : Number(entry.actual_wait_min);
    const waitMinutes = Number.isFinite(measuredWait)
      ? measuredWait
      : (service.startedAt - createdAt) / 60_000;
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0 || durationMinutes > 720
      || !Number.isFinite(waitMinutes) || waitMinutes < 0) return [];

    const queueLength = Math.max(
      0,
      upperBound(completedArrivals, createdAt)
        - upperBound(firstServiceStarts, createdAt)
        - 1,
    );
    const arrivalRate = upperBound(arrivals, createdAt)
      - upperBound(arrivals, createdAt - 60 * 60 * 1000);

    return [{
      service: service.name,
      started_at: new Date(service.startedAt).toISOString(),
      duration_min: durationMinutes,
      waiting_min: waitMinutes,
      queue_length: queueLength,
      arrival_rate_per_hr: arrivalRate,
      hour_of_day: manilaHour(createdAt),
      stylist_request: Boolean(service.item.preferred_staff_id || entry.preferred_staff_id),
      customer_type: entry.arrival_type === "walk_in" ? "walk-in" : "appointment",
    }];
  });
}
