import assert from "node:assert/strict";
import test from "node:test";
import { getTopPickedServiceIds } from "./servicePopularity.js";

test("top picked services count a service once per queue visit and retain catalog order for ties", () => {
  const picks = [
    { serviceId: "cut", queueEntryId: "visit-1" },
    { serviceId: "cut", queueEntryId: "visit-1" },
    { serviceId: "color", queueEntryId: "visit-2" },
    { serviceId: "color", queueEntryId: "visit-3" },
    { serviceId: "nails", queueEntryId: "visit-4" },
    { serviceId: "hidden", queueEntryId: "visit-5" },
    { serviceId: null, queueEntryId: "visit-6" },
  ];

  assert.deepEqual(
    getTopPickedServiceIds(picks, ["color", "cut", "nails"]),
    ["color", "cut", "nails"],
  );
});
