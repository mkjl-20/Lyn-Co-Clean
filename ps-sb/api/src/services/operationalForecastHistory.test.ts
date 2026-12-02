import assert from "node:assert/strict";
import test from "node:test";
import {
  OPERATIONAL_MLR_FEATURES,
  trainForecastModel,
} from "./forecastTraining.js";
import {
  buildOperationalForecastRows,
  type OperationalQueueEntry,
} from "./operationalForecastHistory.js";

function makeEntries(count: number): OperationalQueueEntry[] {
  return Array.from({ length: count }, (_, index) => {
    const arrival = Date.UTC(2026, 0, 1, 1, index);
    const started = arrival + 15 * 60_000;
    const ended = started + (30 + index % 3) * 60_000;
    return {
      id: `entry-${index}`,
      status: "completed",
      created_at: new Date(arrival).toISOString(),
      actual_wait_min: 12 + index % 7,
      arrival_type: index % 2 === 0 ? "walk_in" : "appointment",
      preferred_staff_id: index % 4 === 0 ? "staff-1" : null,
      queue_entry_services: [{
        status: "completed",
        service_started_at: new Date(started).toISOString(),
        completed_at: new Date(ended).toISOString(),
        services: { name: "Haircut" },
      }],
    };
  });
}

test("builds live training features from completed first services and queue arrivals", () => {
  const rows = buildOperationalForecastRows(makeEntries(6));

  assert.equal(rows.length, 6);
  assert.equal(rows[5].queue_length, 5);
  assert.equal(rows[5].arrival_rate_per_hr, 6);
  assert.equal(rows[0].customer_type, "walk-in");
  assert.equal(rows[1].customer_type, "appointment");
  assert.equal(rows[0].stylist_request, true);
});

test("trains a model using only features available from system queue history", () => {
  const rows = buildOperationalForecastRows(makeEntries(40));
  const result = trainForecastModel(rows, OPERATIONAL_MLR_FEATURES);

  assert.equal(result.nTrain + result.nTest, 35);
  assert.deepEqual(result.model.features, OPERATIONAL_MLR_FEATURES);
});

test("ignores visits without a completed, timestamped service", () => {
  const entries = makeEntries(1);
  entries[0].status = "waiting";

  assert.deepEqual(buildOperationalForecastRows(entries), []);
});
