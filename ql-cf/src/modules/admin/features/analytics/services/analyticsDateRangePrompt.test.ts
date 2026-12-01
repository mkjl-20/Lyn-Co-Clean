import assert from "node:assert/strict";
import test from "node:test";
import { parseAnalyticsDateRangePrompt } from "./analyticsDateRangePrompt";

const today = "2026-11-22";

test("parses single days, named dates, and ISO dates", () => {
  assert.deepEqual(parseAnalyticsDateRangePrompt("today", today), { from: today, to: today });
  assert.deepEqual(parseAnalyticsDateRangePrompt("yesterday", today), { from: "2026-11-21", to: "2026-11-21" });
  assert.deepEqual(parseAnalyticsDateRangePrompt("nov 5", today), { from: "2026-11-05", to: "2026-11-05" });
  assert.deepEqual(parseAnalyticsDateRangePrompt("2026-11-05", today), { from: "2026-11-05", to: "2026-11-05" });
});

test("parses rolling periods and calendar spans", () => {
  assert.deepEqual(parseAnalyticsDateRangePrompt("last 7 days", today), { from: "2026-11-16", to: today });
  assert.deepEqual(parseAnalyticsDateRangePrompt("last 3 months", today), { from: "2026-08-22", to: today });
  assert.deepEqual(parseAnalyticsDateRangePrompt("last 5 years", today), { from: "2021-11-22", to: today });
  assert.deepEqual(parseAnalyticsDateRangePrompt("last week", today), { from: "2026-11-09", to: "2026-11-15" });
  assert.deepEqual(parseAnalyticsDateRangePrompt("last month", today), { from: "2026-10-01", to: "2026-10-31" });
  assert.deepEqual(parseAnalyticsDateRangePrompt("last year", today), { from: "2025-01-01", to: "2025-12-31" });
  assert.deepEqual(parseAnalyticsDateRangePrompt("this month", today), { from: "2026-11-01", to: today });
  assert.deepEqual(parseAnalyticsDateRangePrompt("this year", today), { from: "2026-01-01", to: today });
});

test("parses whole years and date-to-date ranges without an explicit year", () => {
  assert.deepEqual(parseAnalyticsDateRangePrompt("2024", today), { from: "2024-01-01", to: "2024-12-31" });
  assert.deepEqual(parseAnalyticsDateRangePrompt("2022 to 2026", today), { from: "2022-01-01", to: "2026-12-31" });
  assert.deepEqual(parseAnalyticsDateRangePrompt("nov 1 - nov 22", today), { from: "2026-11-01", to: today });
  assert.deepEqual(parseAnalyticsDateRangePrompt("oct 5 to nov 20", today), { from: "2026-10-05", to: "2026-11-20" });
  assert.deepEqual(parseAnalyticsDateRangePrompt("2026-01-01 to 2026-11-22", today), { from: "2026-01-01", to: today });
  assert.deepEqual(parseAnalyticsDateRangePrompt("dec 30 to jan 2", today), { from: "2026-12-30", to: "2027-01-02" });
});

test("rejects unknown, invalid, and reversed commands", () => {
  assert.equal(parseAnalyticsDateRangePrompt("sometime last week", today), null);
  assert.equal(parseAnalyticsDateRangePrompt("feb 30", today), null);
  assert.equal(parseAnalyticsDateRangePrompt("2026-11-20 to 2026-10-05", today), null);
  assert.equal(parseAnalyticsDateRangePrompt("last 0 days", today), null);
});
