import assert from "node:assert/strict";
import test from "node:test";
import {
  blocksLiveStation,
  chooseEligibleServiceSeat,
  canShareHairSeatWithNailService,
  isEligibleServiceAssignee,
  queueRank,
  resolveEffectiveArrival,
  serviceLane,
  serviceSeatMatches,
  shouldAutoCallAtEwt,
  staffCanPerformCategory,
  staffMatchesServicePreference,
} from "./queueRules.js";

test("a waiting station assignment only blocks a station while reserved", () => {
  const now = Date.parse("2026-12-06T04:00:00Z");
  const waiting = { status: "pending", service_stage: "waiting", station_reserved_until: null };
  assert.equal(blocksLiveStation(waiting, now), false);
  assert.equal(blocksLiveStation({ ...waiting, station_reserved_until: "2026-12-06T03:59:00Z" }, now), false);
  assert.equal(blocksLiveStation({ ...waiting, station_reserved_until: "2026-12-06T04:01:00Z" }, now), true);
  assert.equal(blocksLiveStation({ ...waiting, service_stage: "called" }, now), true);
  assert.equal(blocksLiveStation({ ...waiting, status: "in_service" }, now), true);
});

test("FR20/NFR6: queue ranking consistently applies appointment and customer priorities", () => {
  const rank = (arrivalType: "walk_in" | "appointment", priorityType: "regular" | "senior" | "pwd" | "vip", lateAppointment = false) =>
    queueRank({ arrivalType, priorityType, lateAppointment });

  assert.ok(rank("appointment", "regular") < rank("walk_in", "vip"));
  assert.ok(rank("walk_in", "vip") < rank("walk_in", "senior"));
  assert.equal(rank("walk_in", "senior"), rank("walk_in", "pwd"));
  assert.ok(rank("walk_in", "pwd") < rank("walk_in", "regular"));
  assert.equal(rank("appointment", "regular", true), rank("walk_in", "regular"));
});

test("FR20: late appointments use walk-in rules and service lanes match staff roles", () => {
  assert.equal(resolveEffectiveArrival("appointment", true), "walk_in");
  assert.equal(resolveEffectiveArrival("appointment", false), "appointment");
  assert.equal(serviceLane("Hair Styling"), "hair");
  assert.equal(serviceLane("Manicure"), "nails");
  assert.equal(staffCanPerformCategory("hairstylist", "Hair Coloring"), true);
  assert.equal(staffCanPerformCategory("receptionist", "Hair Coloring"), false);
  assert.equal(staffMatchesServicePreference("requested-staff", "requested-staff"), true);
  assert.equal(staffMatchesServicePreference("requested-staff", "other-staff"), false);
  assert.equal(staffMatchesServicePreference("requested-staff", null), false);
  assert.equal(staffMatchesServicePreference(null, "other-staff"), true);
  assert.equal(serviceSeatMatches("Hair Coloring", "Hair", "Chair 1"), true);
  assert.equal(serviceSeatMatches("Manicure", "Nails", "Station 1"), true);
  assert.equal(serviceSeatMatches("Manicure", "Hair", "Chair 1"), false);
  assert.equal(canShareHairSeatWithNailService("Foot Spa", "Hair", "Hair Chair 1", true), true);
  assert.equal(canShareHairSeatWithNailService("Foot Spa", "Hair", "Hair Chair 1", false), false);
  assert.equal(canShareHairSeatWithNailService("Hair Rebond", "Hair", "Hair Chair 1", true), false);
});

test("queue service assignments allow staff and hairstylist administrators only", () => {
  assert.equal(isEligibleServiceAssignee("staff", "nail_technician"), true);
  assert.equal(isEligibleServiceAssignee("admin", "hairstylist"), true);
  assert.equal(isEligibleServiceAssignee("admin", "nail_technician"), false);
  assert.equal(isEligibleServiceAssignee("admin", null), false);
  assert.equal(isEligibleServiceAssignee("customer", "hairstylist"), false);
});

test("fixed staff seats do not fall back when unavailable", () => {
  const seats = [{ id: "seat-1" }, { id: "seat-2" }];
  assert.equal(chooseEligibleServiceSeat(seats, null, "seat-3"), null);
  assert.deepEqual(chooseEligibleServiceSeat(seats, "seat-2", "seat-1"), seats[0]);
  assert.deepEqual(chooseEligibleServiceSeat(seats, null, null), seats[0]);
});

test("automatic calls wait for zero EWT and do not call future appointments early", () => {
  const now = Date.parse("2026-11-18T10:00:00Z");
  assert.equal(shouldAutoCallAtEwt(0, null, now), true);
  assert.equal(shouldAutoCallAtEwt(0.1, null, now), false);
  assert.equal(shouldAutoCallAtEwt(null, null, now), false);
  assert.equal(shouldAutoCallAtEwt(0, "2026-11-18T10:01:00Z", now), false);
  assert.equal(shouldAutoCallAtEwt(0, "2026-11-18T09:59:00Z", now), true);
});
