import assert from "node:assert/strict";
import test from "node:test";
import { getUserFacingApiErrorMessage, getUserFacingErrorMessage } from "./userFacingError.ts";

test("keeps actionable server messages while replacing technical errors", () => {
  assert.equal(getUserFacingApiErrorMessage(400, "The phone number is invalid."), "The phone number is invalid.");
  assert.equal(getUserFacingApiErrorMessage(500, "relation customer_profiles does not exist"), "Something went wrong on our end. Please try again later.");
});

test("uses a friendly fallback for technical login errors", () => {
  assert.equal(
    getUserFacingErrorMessage(new Error("Invalid API key"), "Unable to sign in. Please try again."),
    "Unable to sign in. Please try again.",
  );
  assert.equal(
    getUserFacingErrorMessage(new Error("Invalid login credentials"), "Unable to sign in. Please try again."),
    "Invalid login credentials",
  );
});
