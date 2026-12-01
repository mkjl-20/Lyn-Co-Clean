import assert from "node:assert/strict";
import test from "node:test";
import { trainDemandForecast } from "./demandForecast.js";

function createArrivalRows(dayCount: number) {
  const rows: { created_at: string }[] = [];
  const start = new Date("2026-01-01T00:00:00Z");
  for (let day = 0; day < dayCount; day += 1) {
    const date = new Date(start);
    date.setUTCDate(start.getUTCDate() + day);
    const weekday = date.getUTCDay();
    for (let hour = 9; hour <= 19; hour += 1) {
      const hourAngle = (2 * Math.PI * hour) / 24;
      const arrivals = 5
        + Math.round(2 * Math.sin((2 * Math.PI * weekday) / 7))
        + Math.round(2 * Math.cos(hourAngle));
      for (let index = 0; index < arrivals; index += 1) {
        rows.push({
          created_at: new Date(Date.UTC(
            date.getUTCFullYear(),
            date.getUTCMonth(),
            date.getUTCDate(),
            hour - 8,
            index,
          )).toISOString(),
        });
      }
    }
  }
  return rows;
}

test("demand MLR trains on historical arrivals and returns hourly predictions", () => {
  const result = trainDemandForecast(createArrivalRows(60), "2026-03-02", 60);

  assert.equal(result.hourly.length, 11);
  assert.equal(result.summary.trainingDays, 60);
  assert.equal(result.summary.active, true);
  assert.ok(result.summary.nTrain > result.summary.nTest);
  assert.ok(result.summary.maeTest !== null);
  assert.ok(result.summary.baselineMae !== null);
  assert.ok(result.hourly.every((point) => point.hybrid >= 0));
  assert.ok(result.predictForDate("2026-03-03") !== null);
});

test("demand forecast falls back to the seven-day moving average without enough history", () => {
  const rows = createArrivalRows(5);
  const result = trainDemandForecast(rows, "2026-01-06", 5);

  assert.equal(result.summary.active, false);
  assert.equal(result.summary.maeTest, null);
  assert.ok(result.hourly.every((point) => point.hybrid === point.movingAverage));
});

test("demand model is not used when it fails to beat the holdout baseline", () => {
  const rows: { created_at: string }[] = [];
  for (let day = 0; day < 30; day += 1) {
    for (let hour = 9; hour <= 19; hour += 1) {
      rows.push({
        created_at: new Date(Date.UTC(2026, 0, day + 1, hour - 8)).toISOString(),
      });
    }
  }
  const result = trainDemandForecast(rows, "2026-01-31", 30);

  assert.equal(result.summary.active, false);
  assert.ok(result.summary.maeTest !== null);
  assert.ok(result.hourly.every((point) => point.hybrid === point.movingAverage));
});

test("demand forecast rejects invalid forecast dates", () => {
  assert.throws(() => trainDemandForecast([], "2026-02-30"), /valid YYYY-MM-DD/);
});
