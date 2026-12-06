import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateHourlyDemand,
  resolveAnalyticsDateRange,
  summarizeQueueWaitAccuracy,
  summarizeServiceDurations,
} from "./forecastAnalytics.js";

test("custom analytics ranges include both selected dates in Manila time", () => {
  const range = resolveAnalyticsDateRange("day", "2024-01-01", "2024-01-01", "2026-01-01");

  assert.deepEqual(range, {
    period: "custom",
    from: "2024-01-01",
    to: "2026-01-01",
    startIso: "2023-12-31T16:00:00.000Z",
    endExclusiveIso: "2026-01-01T16:00:00.000Z",
  });
});

test("analytics date ranges reject invalid and reversed dates", () => {
  assert.equal(resolveAnalyticsDateRange("day", "2024-02-30"), null);
  assert.equal(resolveAnalyticsDateRange("day", "2024-01-01", "2024-01-02", "2024-01-01"), null);
});

test("FR45/NFR7: wait accuracy uses valid completed visits and counts no-shows separately", () => {
  const summary = summarizeQueueWaitAccuracy([
    { status: "completed", predictedWaitMinutes: 10, actualWaitMinutes: 14 },
    { status: "completed", predictedWaitMinutes: 8, actualWaitMinutes: 8 },
    { status: "completed", predictedWaitMinutes: 2, actualWaitMinutes: 721 },
    { status: "cancelled", predictedWaitMinutes: 6, actualWaitMinutes: 4 },
    { status: "no_show", predictedWaitMinutes: null, actualWaitMinutes: null },
  ]);

  assert.equal(summary.sampleCount, 2);
  assert.equal(summary.waitMeanAbsoluteErrorMinutes, 2);
  assert.equal(summary.averageActualWaitMinutes, 11);
  assert.equal(summary.averagePredictedWaitMinutes, 9);
  assert.equal(summary.noShowCount, 1);
  assert.equal(summary.completedCount, 3);
});

test("FR34: service duration accuracy excludes invalid observations", () => {
  const summaries = summarizeServiceDurations([
    { serviceId: "cut", serviceName: "Haircut", estimatedMinutes: 30, actualMinutes: 40 },
    { serviceId: "cut", serviceName: "Haircut", estimatedMinutes: 40, actualMinutes: 30 },
    { serviceId: "cut", serviceName: "Haircut", estimatedMinutes: 0, actualMinutes: 30 },
    { serviceId: "cut", serviceName: "Haircut", estimatedMinutes: 30, actualMinutes: 721 },
  ]);

  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].sampleCount, 2);
  assert.equal(summaries[0].averageDifferenceMinutes, 0);
  assert.equal(summaries[0].meanAbsoluteErrorMinutes, 10);
});

test("wait RMSE and workload comparison use matched completed visits", () => {
  const result = summarizeQueueWaitAccuracy([
    { status: "completed", predictedWaitMinutes: 6, actualWaitMinutes: 10, workloadWaitMinutes: 3, modelId: "model-1" },
    { status: "completed", predictedWaitMinutes: 10, actualWaitMinutes: 10, workloadWaitMinutes: 10, modelId: null },
    { status: "completed", predictedWaitMinutes: 12, actualWaitMinutes: 10, workloadWaitMinutes: null, modelId: "legacy" },
    { status: "cancelled", predictedWaitMinutes: 1, actualWaitMinutes: 20, workloadWaitMinutes: 1, modelId: "model-1" },
  ]);
  assert.equal(result.sampleCount, 3);
  assert.equal(result.waitMeanAbsoluteErrorMinutes, 2);
  assert.equal(result.waitRootMeanSquaredErrorMinutes, 2.58);
  assert.deepEqual(result.workloadComparison, {
    sampleCount: 1,
    hybrid: { mae: 4, rmse: 4 },
    workload: { mae: 7, rmse: 7 },
  });
});

test("FR42: hourly demand buckets use the salon's Manila calendar day", () => {
  const points = aggregateHourlyDemand([
    { created_at: "2026-11-16T16:30:00.000Z" },
    { created_at: "2026-11-17T15:00:00.000Z" },
    { created_at: "invalid" },
  ], new Date("2026-11-17T00:00:00.000Z"), 1, 1);

  assert.equal(points.length, 24);
  assert.equal(points[0].movingAverage, 1);
  assert.equal(points[23].movingAverage, 1);
  assert.equal(points[1].movingAverage, 0);
});
