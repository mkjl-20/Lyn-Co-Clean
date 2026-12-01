import assert from "node:assert/strict";
import test from "node:test";
import {
  findCustomerIdentityCandidateIds,
  hashCustomerDeviceToken,
  normalizeCustomerIdentityName,
} from "./customerIdentity.js";

test("customer device tokens are hashed only when they have the expected random-token format", () => {
  const token = "a".repeat(64);
  assert.equal(hashCustomerDeviceToken(token), hashCustomerDeviceToken(token.toUpperCase()));
  assert.notEqual(hashCustomerDeviceToken(token), token);
  assert.equal(hashCustomerDeviceToken("short"), null);
});

test("customer identity names normalize spacing, case, and accents for cautious matching", () => {
  assert.equal(normalizeCustomerIdentityName("  José   De  la Cruz "), "jose de la cruz");
  assert.notEqual(normalizeCustomerIdentityName("Ana Marie"), normalizeCustomerIdentityName("Ana Maria Cruz"));
});

test("identity review candidates need the same normalized name and a different phone", () => {
  const candidates = [
    { id: "same-person", customer_name: "JOSE DE LA CRUZ", contact_number: "09170000001" },
    { id: "different-name", customer_name: "Jose Cruz", contact_number: "09170000002" },
    { id: "same-phone", customer_name: "José De La Cruz", contact_number: "09170000003" },
  ];

  assert.deepEqual(
    findCustomerIdentityCandidateIds(candidates, {
      customerName: "José  De la Cruz",
      contactNumber: "09170000003",
    }),
    ["same-person"],
  );
});
