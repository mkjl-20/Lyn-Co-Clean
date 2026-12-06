import { fitStandardizedLinearModel, predictStandardizedLinearModel } from "./linearRegression.js";

export const MLR_FEATURES = [
  "ma5",
  "queue_length",
  "arrival_rate",
  "hour_of_day",
  "station_prep_min",
  "stylist_request",
  "add_on",
  "staff_experience",
  "walk_in",
  "holiday",
  "payday",
] as const;

export const OPERATIONAL_MLR_FEATURES = [
  "ma5",
  "queue_length",
  "arrival_rate",
  "hour_of_day",
  "stylist_request",
  "walk_in",
] as const satisfies readonly (typeof MLR_FEATURES[number])[];

export interface ForecastTrainingRow {
  service: string;
  started_at: string;
  duration_min: number;
  waiting_min: number;
  queue_length?: number;
  arrival_rate_per_hr?: number;
  hour_of_day?: number;
  station_prep_min?: number;
  stylist_request?: boolean;
  add_on?: boolean;
  staff_experience?: number;
  customer_type?: string | null;
  holiday?: boolean;
  payday?: boolean;
}

export interface MlrModel {
  features: typeof MLR_FEATURES[number][];
  mean: number[];
  std: number[];
  coef: number[];
}

export interface TrainResult {
  nTrain: number;
  nTest: number;
  r2Test: number;
  maeTest: number;
  rmseTest: number;
  baselineMae: number;
  baselineRmse: number;
  model: MlrModel;
}

export type MlrFeatureValues = Partial<Record<typeof MLR_FEATURES[number], number>>;

export function isMlrModel(value: unknown): value is MlrModel {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const model = value as Record<string, unknown>;
  if (!Array.isArray(model.features) || model.features.length === 0
    || !model.features.every((feature) => MLR_FEATURES.includes(feature as typeof MLR_FEATURES[number]))
    || new Set(model.features).size !== model.features.length
    || !Array.isArray(model.mean) || !Array.isArray(model.std) || !Array.isArray(model.coef)) return false;

  const featureCount = model.features.length;
  return model.mean.length === featureCount
    && model.std.length === featureCount
    && model.coef.length === featureCount + 1
    && [...model.mean, ...model.std, ...model.coef].every(
      (number) => typeof number === "number" && Number.isFinite(number),
    )
    && model.std.every((deviation) => deviation > 0);
}

export function predictForecastWait(model: MlrModel, features: MlrFeatureValues) {
  if (!isMlrModel(model)) throw new Error("The active forecasting model has an invalid feature schema.");
  const row = model.features.map((feature, index) => {
    const value = features[feature];
    if (value === undefined) return model.mean[index];
    if (!Number.isFinite(value)) throw new Error(`Forecast feature "${feature}" must be finite.`);
    return value;
  });
  return predictStandardizedLinearModel(model, row);
}

function fitModel(features: number[][], targets: number[], ridge = 1e-3) {
  return fitStandardizedLinearModel(features, targets, ridge);
}

function featureRows(
  rows: ForecastTrainingRow[],
  features: readonly (typeof MLR_FEATURES[number])[],
) {
  const historyByService = new Map<string, number[]>();
  const samples: { features: number[]; target: number }[] = [];

  for (const row of rows) {
    const previousDurations = historyByService.get(row.service) ?? [];
    if (previousDurations.length >= 5) {
      const ma5 = previousDurations.slice(-5).reduce((sum, value) => sum + value, 0) / 5;
      const featureValues: Record<typeof MLR_FEATURES[number], number | undefined> = {
        ma5,
        queue_length: row.queue_length,
        arrival_rate: row.arrival_rate_per_hr,
        hour_of_day: row.hour_of_day,
        station_prep_min: row.station_prep_min,
        stylist_request: row.stylist_request === undefined ? undefined : Number(row.stylist_request),
        add_on: row.add_on === undefined ? undefined : Number(row.add_on),
        staff_experience: row.staff_experience,
        walk_in: row.customer_type === undefined
          ? undefined
          : Number(row.customer_type?.toLowerCase() === "walk-in"),
        holiday: row.holiday === undefined ? undefined : Number(row.holiday),
        payday: row.payday === undefined ? undefined : Number(row.payday),
      };
      const values: number[] = [];
      for (const feature of features) {
        const value = featureValues[feature];
        if (value === undefined || !Number.isFinite(value)) {
          throw new Error("Training rows are missing values required by the selected forecasting features.");
        }
        values.push(value);
      }
      samples.push({
        features: values,
        target: row.waiting_min,
      });
    }
    historyByService.set(row.service, [...previousDurations, row.duration_min]);
  }

  return samples;
}

export function trainForecastModel(
  rows: ForecastTrainingRow[],
  features: readonly (typeof MLR_FEATURES[number])[] = MLR_FEATURES,
): TrainResult {
  if (features.length === 0 || features.some((feature) => !MLR_FEATURES.includes(feature))) {
    throw new Error("Choose valid forecasting model features.");
  }
  const orderedRows = [...rows].sort(
    (left, right) => Date.parse(left.started_at) - Date.parse(right.started_at),
  );
  const samples = featureRows(orderedRows, features);
  if (samples.length < 30) {
    throw new Error(`Need at least 30 usable records after the five-row moving-average warm-up; found ${samples.length}.`);
  }

  const splitIndex = Math.floor(samples.length * 0.8);
  const train = samples.slice(0, splitIndex);
  const test = samples.slice(splitIndex);
  const trainingModel = fitModel(train.map((sample) => sample.features), train.map((sample) => sample.target));
  const predictions = test.map((sample) => Math.max(0, trainingModel.coef[0] + sample.features.reduce(
    (sum, value, index) => sum + trainingModel.coef[index + 1]
      * ((value - trainingModel.mean[index]) / trainingModel.std[index]),
    0,
  )));
  const testTargets = test.map((sample) => sample.target);
  const testMean = testTargets.reduce((sum, value) => sum + value, 0) / testTargets.length;
  const trainingMean = train.reduce((sum, sample) => sum + sample.target, 0) / train.length;
  const squaredError = testTargets.reduce((sum, target, index) => sum + (target - predictions[index]) ** 2, 0);
  const totalSquaredDeviation = testTargets.reduce((sum, target) => sum + (target - testMean) ** 2, 0);
  const maeTest = testTargets.reduce((sum, target, index) => sum + Math.abs(target - predictions[index]), 0) / test.length;
  const baselineMae = testTargets.reduce((sum, target) => sum + Math.abs(target - trainingMean), 0) / test.length;
  const baselineSquaredError = testTargets.reduce((sum, target) => sum + (target - trainingMean) ** 2, 0);
  const finalModel = fitModel(samples.map((sample) => sample.features), samples.map((sample) => sample.target));

  return {
    nTrain: train.length,
    nTest: test.length,
    r2Test: totalSquaredDeviation === 0 ? 0 : 1 - squaredError / totalSquaredDeviation,
    maeTest,
    rmseTest: Math.sqrt(squaredError / test.length),
    baselineMae,
    baselineRmse: Math.sqrt(baselineSquaredError / test.length),
    model: { features: [...features], ...finalModel },
  };
}
