export interface MovingAverageOptions {
  windowSize?: number;
}

export interface HybridForecastOptions extends MovingAverageOptions {
  minimumDataPoints?: number;
}

export function movingAverage(series: number[], windowSize = 3): number[] {
  if (series.length === 0) return [];

  const safeWindowSize = Math.max(1, Math.min(windowSize, series.length));
  const averages: number[] = [];

  for (let index = 0; index < series.length; index += 1) {
    const start = Math.max(0, index - safeWindowSize + 1);
    const window = series.slice(start, index + 1);
    averages.push(window.reduce((sum, value) => sum + value, 0) / window.length);
  }

  return averages;
}

export function calculateHybridForecast(
  series: number[],
  options: HybridForecastOptions = {},
): {
  series: { value: number; movingAverage: number; hybrid: number }[];
  confidence: "cold-start" | "sufficient";
  method: string;
  forecastValue: number;
} {
  const windowSize = Math.max(1, options.windowSize ?? 3);
  const minimumDataPoints = Math.max(2, options.minimumDataPoints ?? 4);
  if (series.length === 0) {
    return {
      series: [],
      confidence: "cold-start",
      method: "insufficient-data",
      forecastValue: 0,
    };
  }

  const movingAverageValues = movingAverage(series, windowSize);
  const confidence = series.length >= minimumDataPoints ? "sufficient" : "cold-start";
  const points = series.map((value, index) => {
    const ma = movingAverageValues[index] ?? value;
    return { value, movingAverage: ma, hybrid: ma };
  });

  return {
    series: points,
    confidence,
    method: confidence === "sufficient" ? "moving-average" : "insufficient-data",
    forecastValue: movingAverageValues.at(-1) ?? series.at(-1) ?? 0,
  };
}

export function calculateMeanAbsoluteError(actual: number[], predicted: number[]): number {
  if (actual.length === 0) return 0;
  if (actual.length !== predicted.length) {
    throw new Error("Actual and predicted arrays must have the same length.");
  }
  return actual.reduce(
    (sum, current, index) => sum + Math.abs(current - (predicted[index] ?? 0)),
    0,
  ) / actual.length;
}
