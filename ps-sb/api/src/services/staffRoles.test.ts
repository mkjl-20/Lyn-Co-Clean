import assert from "node:assert/strict";
import test from "node:test";
import { parseStaffRoles } from "./staffRoles.js";

test("legacy manicure and pedicure roles normalize to nail technician", () => {
  assert.deepEqual(
    parseStaffRoles(["manicurist", "pedicurist"]),
    ["nail_technician"],
  );
});

test("staff role tags preserve unique combinations", () => {
  assert.deepEqual(
    parseStaffRoles(["pedicurist", "receptionist", "nail_technician"]),
    ["nail_technician", "receptionist"],
  );
});
