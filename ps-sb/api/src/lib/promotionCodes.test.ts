import assert from "node:assert/strict";
import test from "node:test";
import { allocatePriceLines, normalizePromotionCode } from "../services/promotionCodes.js";
import { calculatePromotionDiscount } from "./promotionRules.js";

test("promo codes normalize consistently for case-insensitive lookup", () => {
  assert.equal(normalizePromotionCode("  opening5 "), "OPENING5");
});

test("discount allocation rounds lines while preserving the requested total", () => {
  const lines = allocatePriceLines([
    { serviceId: "a", serviceName: "Cut", originalPrice: 100, discountAmount: 0, finalPrice: 100 },
    { serviceId: "b", serviceName: "Color", originalPrice: 200, discountAmount: 0, finalPrice: 200 },
  ], 10);

  assert.deepEqual(lines.map((line) => line.discountAmount), [3.33, 6.67]);
  assert.equal(lines.reduce((sum, line) => sum + line.discountAmount, 0), 10);
  assert.equal(lines.reduce((sum, line) => sum + line.finalPrice, 0), 290);
});

test("percentage discounts are rounded and capped before being applied", () => {
  assert.equal(calculatePromotionDiscount("percentage", 5, 500, null), 25);
  assert.equal(calculatePromotionDiscount("percentage", 20, 500, 40), 40);
  assert.equal(calculatePromotionDiscount("fixed", 600, 500, null), 500);
});
