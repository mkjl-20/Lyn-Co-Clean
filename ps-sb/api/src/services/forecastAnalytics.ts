export interface ServiceDurationObservation {
  serviceId: string;
  serviceName: string;
  estimatedMinutes: number;
  actualMinutes: number;
}

export interface ServiceDurationSummary {
  serviceId: string;
  serviceName: string;
  sampleCount: number;
  averageEstimatedMinutes: number;
  averageActualMinutes: number;
  averageDifferenceMinutes: number;
  meanAbsoluteErrorMinutes: number;
}

export interface QueueWaitOutcome {
  status: string;
  predictedWaitMinutes: number | null;
  actualWaitMinutes: number | null;
  workloadWaitMinutes?: number | null;
  modelId?: string | null;
}

export type AnalyticsPeriod = "day" | "week" | "month" | "year";

export function resolveAnalyticsDateRange(
  period: AnalyticsPeriod,
  date: string,
  customFrom?: string,
  customTo?: string,
) {
  const isValidDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  if (!isValidDate(date)) return null;

  let from = date;
  let toExclusive: Date;
  let reportPeriod: AnalyticsPeriod | "custom" = period;
  if (customFrom !== undefined || customTo !== undefined) {
    if (!customFrom || !customTo || !isValidDate(customFrom) || !isValidDate(customTo) || customFrom > customTo) {
      return null;
    }
    from = customFrom;
    toExclusive = new Date(`${customTo}T00:00:00Z`);
    toExclusive.setUTCDate(toExclusive.getUTCDate() + 1);
    reportPeriod = "custom";
  } else {
    const start = new Date(`${date}T00:00:00Z`);
    const dayOfWeek = (start.getUTCDay() + 6) % 7;
    if (period === "week") start.setUTCDate(start.getUTCDate() - dayOfWeek);
    if (period === "month") start.setUTCDate(1);
    if (period === "year") start.setUTCMonth(0, 1);

    toExclusive = new Date(start);
    if (period === "day") toExclusive.setUTCDate(toExclusive.getUTCDate() + 1);
    if (period === "week") toExclusive.setUTCDate(toExclusive.getUTCDate() + 7);
    if (period === "month") toExclusive.setUTCMonth(toExclusive.getUTCMonth() + 1);
    if (period === "year") toExclusive.setUTCFullYear(toExclusive.getUTCFullYear() + 1);
    from = start.toISOString().slice(0, 10);
  }

  const toDate = new Date(toExclusive);
  toDate.setUTCDate(toDate.getUTCDate() - 1);
  const to = toDate.toISOString().slice(0, 10);
  const toExclusiveDate = toExclusive.toISOString().slice(0, 10);
  return {
    period: reportPeriod,
    from,
    to,
    startIso: new Date(`${from}T00:00:00+08:00`).toISOString(),
    endExclusiveIso: new Date(`${toExclusiveDate}T00:00:00+08:00`).toISOString(),
  };
}

export function getMatchedQueueWaitOutcomes<T extends QueueWaitOutcome>(outcomes: T[]) {
  return outcomes.filter((outcome) =>
    outcome.status === "completed"
    && Number.isFinite(outcome.predictedWaitMinutes)
    && Number.isFinite(outcome.actualWaitMinutes)
    && Number(outcome.predictedWaitMinutes) >= 0
    && Number(outcome.actualWaitMinutes) >= 0
    && Number(outcome.actualWaitMinutes) <= 720
  );
}

export function summarizeQueueWaitAccuracy(outcomes: QueueWaitOutcome[]) {
  const completed = outcomes.filter((outcome) => outcome.status === "completed");
  const noShowCount = outcomes.filter((outcome) => outcome.status === "no_show").length;
  const matched = getMatchedQueueWaitOutcomes(completed);
  const actualWaitMinutes = matched.map((outcome) => Number(outcome.actualWaitMinutes));
  const predictedWaitMinutes = matched.map((outcome) => Number(outcome.predictedWaitMinutes));
  const errors = matched.map((outcome) => Number(outcome.predictedWaitMinutes) - Number(outcome.actualWaitMinutes));
  const hybridPairs = matched.filter((outcome) =>
    Boolean(outcome.modelId) && Number.isFinite(outcome.workloadWaitMinutes) && Number(outcome.workloadWaitMinutes) >= 0
  );
  const hybridErrors = hybridPairs.map((outcome) => Number(outcome.predictedWaitMinutes) - Number(outcome.actualWaitMinutes));
  const workloadErrors = hybridPairs.map((outcome) => Number(outcome.workloadWaitMinutes) - Number(outcome.actualWaitMinutes));
  const errorMetrics = (differences: number[]) => ({
    mae: differences.length ? round(differences.reduce((sum, error) => sum + Math.abs(error), 0) / differences.length, 2) : null,
    rmse: differences.length ? round(Math.sqrt(differences.reduce((sum, error) => sum + error ** 2, 0) / differences.length), 2) : null,
  });
  const accuracy = errorMetrics(errors);

  return {
    sampleCount: matched.length,
    linkedOutcomeCount: outcomes.filter((outcome) => Number.isFinite(outcome.predictedWaitMinutes)).length,
    waitMeanAbsoluteErrorMinutes: accuracy.mae,
    waitRootMeanSquaredErrorMinutes: accuracy.rmse,
    workloadComparison: {
      sampleCount: hybridPairs.length,
      hybrid: errorMetrics(hybridErrors),
      workload: errorMetrics(workloadErrors),
    },
    averageActualWaitMinutes: actualWaitMinutes.length
      ? round(actualWaitMinutes.reduce((sum, value) => sum + value, 0) / actualWaitMinutes.length)
      : null,
    averagePredictedWaitMinutes: predictedWaitMinutes.length
      ? round(predictedWaitMinutes.reduce((sum, value) => sum + value, 0) / predictedWaitMinutes.length)
      : null,
    noShowCount,
    completedCount: completed.length,
  };
}

export function summarizeServiceDurations(
  observations: ServiceDurationObservation[],
): ServiceDurationSummary[] {
  const grouped = new Map<string, ServiceDurationObservation[]>();
  for (const observation of observations) {
    if (!observation.serviceId
      || !Number.isFinite(observation.estimatedMinutes)
      || observation.estimatedMinutes <= 0
      || !Number.isFinite(observation.actualMinutes)
      || observation.actualMinutes <= 0
      || observation.actualMinutes > 720) {
      continue;
    }
    const values = grouped.get(observation.serviceId) ?? [];
    values.push(observation);
    grouped.set(observation.serviceId, values);
  }

  return [...grouped.entries()]
    .map(([serviceId, samples]) => {
      const count = samples.length;
      const averageEstimated = samples.reduce((sum, item) => sum + item.estimatedMinutes, 0) / count;
      const averageActual = samples.reduce((sum, item) => sum + item.actualMinutes, 0) / count;
      const averageDifference = samples.reduce((sum, item) => sum + item.actualMinutes - item.estimatedMinutes, 0) / count;
      const meanAbsoluteError = samples.reduce(
        (sum, item) => sum + Math.abs(item.actualMinutes - item.estimatedMinutes),
        0,
      ) / count;
      return {
        serviceId,
        serviceName: samples[0].serviceName || "Service",
        sampleCount: count,
        averageEstimatedMinutes: round(averageEstimated),
        averageActualMinutes: round(averageActual),
        averageDifferenceMinutes: round(averageDifference),
        meanAbsoluteErrorMinutes: round(meanAbsoluteError),
      };
    })
    .sort((left, right) => left.serviceName.localeCompare(right.serviceName));
}

export interface HourlyDemandPoint {
  hour: number;
  movingAverage: number;
  average: number;
}

export function aggregateHourlyDemand(
  rows: { created_at: string }[],
  currentDate: Date,
  historyDays = 90,
  windowSize = 7,
): HourlyDemandPoint[] {
  if (!Number.isFinite(currentDate.getTime())) throw new Error("Current forecast date must be valid.");
  const dayCount = Math.max(1, Math.floor(historyDays));
  const safeWindow = Math.max(1, Math.floor(windowSize));
  const manilaFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  });
  const dateParts = manilaFormatter.formatToParts(currentDate);
  const datePart = (type: string) => dateParts.find((part) => part.type === type)?.value;
  const currentDay = `${datePart("year")}-${datePart("month")}-${datePart("day")}`;
  const currentUtcDate = new Date(`${currentDay}T00:00:00Z`);
  const dates = Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(currentUtcDate.getTime() - (dayCount - index - 1) * 24 * 60 * 60 * 1000);
    return date.toISOString().slice(0, 10);
  });
  const dateSet = new Set(dates);
  const buckets = new Map<string, number>();

  for (const row of rows) {
    const createdAt = new Date(row.created_at);
    if (!Number.isFinite(createdAt.getTime())) continue;
    const parts = manilaFormatter.formatToParts(createdAt);
    const value = (type: string) => parts.find((part) => part.type === type)?.value;
    const day = `${value("year")}-${value("month")}-${value("day")}`;
    if (!dateSet.has(day)) continue;
    const hour = Number(value("hour"));
    const key = `${day}-${hour}`;
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }

  return Array.from({ length: 24 }, (_, hour) => {
    const series = dates.map((day) => buckets.get(`${day}-${hour}`) ?? 0);
    const recent = series.slice(-safeWindow);
    return {
      hour,
      movingAverage: recent.reduce((sum, count) => sum + count, 0) / recent.length,
      average: series.reduce((sum, count) => sum + count, 0) / series.length,
    };
  });
}

function round(value: number, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
