import { fitStandardizedLinearModel, predictStandardizedLinearModel } from "./linearRegression.js";

const BUSINESS_HOURS = Array.from({ length: 11 }, (_, index) => index + 9);
const MANILA_DATE_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

export interface DemandTrainingSummary {
  active: boolean;
  trainingDays: number;
  nTrain: number;
  nTest: number;
  maeTest: number | null;
  baselineMae: number | null;
  r2Test: number | null;
}

export interface DemandForecastPoint {
  hour: number;
  movingAverage: number;
  hybrid: number;
}

function getManilaParts(value: Date) {
  const parts = MANILA_DATE_FORMATTER.formatToParts(value);
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")),
  };
}

function parseDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

function demandFeatures(date: string, hour: number) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const weekdayAngle = (2 * Math.PI * weekday) / 7;
  const hourAngle = (2 * Math.PI * hour) / 24;
  return [
    Math.sin(weekdayAngle),
    Math.cos(weekdayAngle),
    Math.sin(hourAngle),
    Math.cos(hourAngle),
    Math.sin(2 * hourAngle),
    Math.cos(2 * hourAngle),
  ];
}

function shiftDate(value: Date, days: number) {
  const shifted = new Date(value);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

function round(value: number, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function buildImportedDemandScenario(
  rows: { arrived_at: string; duration_min: number }[],
  activeStaff: number,
) {
  if (rows.length === 0) return null;
  const lastArrival = new Date(rows[rows.length - 1].arrived_at);
  const lastDate = getManilaParts(lastArrival).date;
  const date = shiftDate(new Date(`${lastDate}T00:00:00Z`), 1);
  const demand = trainDemandForecast(rows.map(({ arrived_at }) => ({ created_at: arrived_at })), date);
  const averageServiceMinutes = rows.reduce((sum, row) => sum + row.duration_min, 0) / rows.length;
  return {
    date,
    importedRecords: rows.length,
    averageServiceMinutes: round(averageServiceMinutes),
    model: demand.summary,
    hourly: demand.hourly.map(({ hour, hybrid }) => {
      const recommendedStaff = Math.ceil(hybrid * averageServiceMinutes / 60);
      return { hour, forecastCustomers: hybrid, recommendedStaff, activeStaff, staffingGap: recommendedStaff - activeStaff };
    }),
  };
}

export function trainDemandForecast(
  rows: { created_at: string }[],
  targetDate: string,
  historyDays = 90,
) {
  const target = parseDate(targetDate);
  if (!target) throw new Error("Demand forecast date must be a valid YYYY-MM-DD date.");
  if (!Number.isInteger(historyDays) || historyDays < 1) {
    throw new Error("Demand forecast history must contain at least one day.");
  }

  const dates = Array.from({ length: historyDays }, (_, index) =>
    shiftDate(target, index - historyDays),
  );
  const dateSet = new Set(dates);
  const counts = new Map<string, number>();
  const activeDates = new Set<string>();

  for (const row of rows) {
    const createdAt = new Date(row.created_at);
    if (!Number.isFinite(createdAt.getTime())) continue;
    const parts = getManilaParts(createdAt);
    if (!dateSet.has(parts.date) || !BUSINESS_HOURS.includes(parts.hour)) continue;
    const key = `${parts.date}-${parts.hour}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    activeDates.add(parts.date);
  }

  const samples = dates.flatMap((date) => BUSINESS_HOURS.map((hour) => ({
    date,
    hour,
    features: demandFeatures(date, hour),
    target: counts.get(`${date}-${hour}`) ?? 0,
  })));
  const splitIndex = Math.floor(samples.length * 0.8);
  const train = samples.slice(0, splitIndex);
  const test = samples.slice(splitIndex);
  const noModel: DemandTrainingSummary = {
    active: false,
    trainingDays: activeDates.size,
    nTrain: train.length,
    nTest: test.length,
    maeTest: null,
    baselineMae: null,
    r2Test: null,
  };

  let summary = noModel;
  let model: ReturnType<typeof fitStandardizedLinearModel> | null = null;
  if (activeDates.size >= 14 && train.length > 0 && test.length > 0) {
    const trainFeatures = train.map((sample) => sample.features);
    const trainTargets = train.map((sample) => sample.target);
    const evaluationModel = fitStandardizedLinearModel(trainFeatures, trainTargets, 1e-2);
    const predictions = test.map((sample) =>
      predictStandardizedLinearModel(evaluationModel, sample.features),
    );
    const targets = test.map((sample) => sample.target);
    const mean = targets.reduce((sum, value) => sum + value, 0) / targets.length;
    const trainingMean = trainTargets.reduce((sum, value) => sum + value, 0) / trainTargets.length;
    const absoluteError = targets.reduce(
      (sum, value, index) => sum + Math.abs(value - predictions[index]),
      0,
    );
    const baselineAbsoluteError = targets.reduce(
      (sum, value) => sum + Math.abs(value - trainingMean),
      0,
    );
    const squaredError = targets.reduce(
      (sum, value, index) => sum + (value - predictions[index]) ** 2,
      0,
    );
    const totalSquaredDeviation = targets.reduce((sum, value) => sum + (value - mean) ** 2, 0);
    const maeTest = absoluteError / targets.length;
    const baselineMae = baselineAbsoluteError / targets.length;
    const active = maeTest < baselineMae;
    summary = {
      active,
      trainingDays: activeDates.size,
      nTrain: train.length,
      nTest: test.length,
      maeTest: round(maeTest),
      baselineMae: round(baselineMae),
      r2Test: round(totalSquaredDeviation === 0 ? 0 : 1 - squaredError / totalSquaredDeviation, 3),
    };
    if (active) {
      model = fitStandardizedLinearModel(
        samples.map((sample) => sample.features),
        samples.map((sample) => sample.target),
        1e-2,
      );
    }
  }

  function predictForDate(date: string) {
    const parsedDate = parseDate(date);
    if (!parsedDate) throw new Error("Demand forecast date must be a valid YYYY-MM-DD date.");
    const activeModel = model;
    if (!activeModel) return null;
    return BUSINESS_HOURS.reduce((sum, hour) =>
      sum + predictStandardizedLinearModel(activeModel, demandFeatures(date, hour)),
    0);
  }

  const hourly: DemandForecastPoint[] = BUSINESS_HOURS.map((hour) => {
    const movingAverage = dates.slice(-7).reduce(
      (sum, date) => sum + (counts.get(`${date}-${hour}`) ?? 0),
      0,
    ) / Math.min(7, dates.length);
    const modelPrediction = model
      ? predictStandardizedLinearModel(model, demandFeatures(targetDate, hour))
      : null;
    return {
      hour,
      movingAverage: round(movingAverage),
      hybrid: round(modelPrediction ?? movingAverage),
    };
  });

  return { hourly, summary, predictForDate };
}
