import assert from "node:assert/strict";
import test from "node:test";
import {
  combineMovingAverageAndMlr,
  DEFAULT_SERVICE_DURATION_MINUTES,
  estimateWaitFromWorkload,
  resolveServiceDurationFallback,
} from "./ewt.js";

test("queue workload wait uses the shared capacity calculation", () => {
  assert.equal(estimateWaitFromWorkload(90, 3), 30);
  assert.equal(estimateWaitFromWorkload(40, 0), 40);
});

test("a trained-model estimate is blended with the workload estimate", () => {
  assert.equal(estimateWaitFromWorkload(60, 2, 40), 34);
});

test("summary EWT uses 60 percent MA and 40 percent MLR", () => {
  assert.equal(combineMovingAverageAndMlr(20, 30), 24);
  assert.equal(combineMovingAverageAndMlr(20, null), 20);
});

test("invalid workload inputs are rejected", () => {
  assert.throws(() => estimateWaitFromWorkload(Number.NaN, 1), /must be finite/);
  assert.throws(() => estimateWaitFromWorkload(10, -1), /capacity cannot be negative/);
});

test("queue service duration falls back to the catalog when the saved estimate is missing or zero", () => {
  assert.equal(resolveServiceDurationFallback(0, 45), 45);
  assert.equal(resolveServiceDurationFallback(null, 30), 30);
  assert.equal(resolveServiceDurationFallback(20, 45), 20);
  assert.equal(resolveServiceDurationFallback(0, null), DEFAULT_SERVICE_DURATION_MINUTES);
  assert.equal(resolveServiceDurationFallback(null, Number.NaN), DEFAULT_SERVICE_DURATION_MINUTES);
});

test("empty queue workload still returns an available estimate instead of unavailable", () => {
  assert.equal(estimateWaitFromWorkload(0, 1), 0);
  assert.equal(combineMovingAverageAndMlr(0, null), 0);
});
