import assert from "node:assert/strict";
import test from "node:test";
import { normalizeStaffContactPhone } from "./staffContact.js";

test("normalizes Philippine staff contact numbers without using them for authentication", () => {
  assert.equal(normalizeStaffContactPhone("09171234567"), "+639171234567");
  assert.equal(normalizeStaffContactPhone("+63 917 123 4567"), "+639171234567");
  assert.equal(normalizeStaffContactPhone("  "), null);
  assert.equal(normalizeStaffContactPhone("0917123"), undefined);
  assert.equal(normalizeStaffContactPhone(9171234567), undefined);
});
