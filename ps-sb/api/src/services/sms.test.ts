import assert from "node:assert/strict";
import test from "node:test";
import { config } from "../config.js";
import { sendSmsMessage } from "./sms.js";

test("sends an SMS using the configured gateway payload", async () => {
  const previousUrl = config.smsGatewayUrl;
  const previousKey = config.smsApiKey;
  const previousFetch = globalThis.fetch;
  config.smsGatewayUrl = "https://sms.example.test/send";
  config.smsApiKey = "test-api-key";
  let requestUrl = "";
  let requestBody = "";
  globalThis.fetch = async (input, init) => {
    requestUrl = String(input);
    requestBody = String(init?.body);
    return new Response(JSON.stringify({ status: 200 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    assert.deepEqual(await sendSmsMessage("09171234567", "Your service has started."), { sent: true });
    assert.equal(requestUrl, config.smsGatewayUrl);
    assert.deepEqual(JSON.parse(requestBody), {
      api_token: "test-api-key",
      phone_number: "09171234567",
      message: "Your service has started.",
    });
  } finally {
    config.smsGatewayUrl = previousUrl;
    config.smsApiKey = previousKey;
    globalThis.fetch = previousFetch;
  }
});

test("surfaces non-success SMS gateway responses", async () => {
  const previousUrl = config.smsGatewayUrl;
  const previousKey = config.smsApiKey;
  const previousFetch = globalThis.fetch;
  config.smsGatewayUrl = "https://sms.example.test/send";
  config.smsApiKey = "test-api-key";
  globalThis.fetch = async () => new Response("temporarily unavailable", { status: 503 });

  try {
    await assert.rejects(sendSmsMessage("09171234567", "Test message"), /SMS gateway error \(503\)/);
  } finally {
    config.smsGatewayUrl = previousUrl;
    config.smsApiKey = previousKey;
    globalThis.fetch = previousFetch;
  }
});

test("rejects SMS delivery when the gateway is not configured", async () => {
  const previousUrl = config.smsGatewayUrl;
  const previousKey = config.smsApiKey;
  config.smsGatewayUrl = "";
  config.smsApiKey = "";

  try {
    await assert.rejects(sendSmsMessage("09171234567", "Test message"), /SMS gateway is not configured/);
  } finally {
    config.smsGatewayUrl = previousUrl;
    config.smsApiKey = previousKey;
  }
});
