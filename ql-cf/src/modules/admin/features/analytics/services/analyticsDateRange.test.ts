import assert from "node:assert/strict";
import test from "node:test";
import {
  getAnalyticsPresetRange,
  getInclusiveAnalyticsDayCount,
  getMatchingAnalyticsPreset,
} from "./analyticsDateRange.ts";

const today = "2026-11-23";

test("builds rolling, calendar-month, and year-to-date preset ranges", () => {
  assert.deepEqual(getAnalyticsPresetRange("today", today), { from: today, to: today });
  assert.deepEqual(getAnalyticsPresetRange("yesterday", today), { from: "2026-11-22", to: "2026-11-22" });
  assert.deepEqual(getAnalyticsPresetRange("last-7-days", today), { from: "2026-11-17", to: today });
  assert.deepEqual(getAnalyticsPresetRange("last-30-days", today), { from: "2026-10-25", to: today });
  assert.deepEqual(getAnalyticsPresetRange("last-month", "2026-01-03"), { from: "2025-12-01", to: "2025-12-31" });
  assert.deepEqual(getAnalyticsPresetRange("this-year", today), { from: "2026-01-01", to: today });
});

test("matches presets and counts date ranges inclusively in either direction", () => {
  assert.equal(getMatchingAnalyticsPreset("2026-11-17", today, today), "last-7-days");
  assert.equal(getMatchingAnalyticsPreset("2024-01-01", "2026-01-01", today), "custom");
  assert.equal(getInclusiveAnalyticsDayCount("2024-01-01", "2026-01-01"), 732);
  assert.equal(getInclusiveAnalyticsDayCount("2026-01-01", "2024-01-01"), 732);
});
