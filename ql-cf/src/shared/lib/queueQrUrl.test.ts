import assert from "node:assert/strict";
import test from "node:test";
import { buildCustomerQueueUrl } from "./queueQr.ts";

test("queue QR opens the customer join form directly", () => {
  assert.equal(
    buildCustomerQueueUrl("https://lyn-co.example/"),
    "https://lyn-co.example/join-queue?source=qr_mobile",
  );
});
